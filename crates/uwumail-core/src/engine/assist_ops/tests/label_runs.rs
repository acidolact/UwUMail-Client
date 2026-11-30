//! The journal of the labels' passes over new mail, written by real passes with a made-up model.

use super::*;
use crate::secrets::Secret;

mod manual;

/// Like `fake_model`, with the HTTP status of each answer and its whole body; keeps the requests.
async fn fake_provider(replies: Vec<(u16, Value)>) -> (String, Arc<Mutex<Vec<String>>>) {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    let seen = Arc::new(Mutex::new(Vec::new()));
    let log = seen.clone();
    tokio::spawn(async move {
        for (status, reply) in replies {
            let Ok((mut socket, _)) = listener.accept().await else { return };
            let mut buffer = Vec::new();
            let mut chunk = [0u8; 8192];
            loop {
                if let Some(end) = buffer.windows(4).position(|w| w == b"\r\n\r\n") {
                    let head = String::from_utf8_lossy(&buffer[..end]).to_ascii_lowercase();
                    let length: usize = head
                        .lines()
                        .find_map(|line| line.strip_prefix("content-length:"))
                        .and_then(|value| value.trim().parse().ok())
                        .unwrap_or(0);
                    if buffer.len() >= end + 4 + length {
                        break;
                    }
                }
                match socket.read(&mut chunk).await {
                    Ok(0) | Err(_) => return,
                    Ok(read) => buffer.extend_from_slice(&chunk[..read]),
                }
            }
            log.lock().unwrap().push(String::from_utf8_lossy(&buffer).into_owned());
            let reply = reply.to_string();
            let head = format!(
                "HTTP/1.1 {status} Answer\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n",
                reply.len()
            );
            let _ = socket.write_all(head.as_bytes()).await;
            let _ = socket.write_all(reply.as_bytes()).await;
            let _ = socket.shutdown().await;
        }
    });
    (base, seen)
}

/// A chat completion whose text is `answer`.
fn completion(answer: Value) -> Value {
    json!({
        "choices": [{ "message": { "role": "assistant", "content": answer.to_string() }, "finish_reason": "stop" }],
        "usage": { "prompt_tokens": 500, "completion_tokens": 60 }
    })
}

/// A label put on by its rule: subjects with "kassenbericht".
async fn rule_label(engine: &Engine) {
    let rules = json!({ "match": "any", "conditions": [{ "field": "subject", "value": "kassenbericht" }] });
    engine.assist_create_label(DEVICE_SCOPE, json!({ "name": "Verein", "rules": rules }), None).await.unwrap();
}

async fn auto_labels_on(engine: &Engine) {
    engine.assist_update_settings(DEVICE_SCOPE, json!({ "autoLabels": true })).await.unwrap();
}

fn journal(engine: &Engine) -> Vec<LabelRunRecord> {
    engine.inner.store.label_runs(500).unwrap()
}

fn run_of(engine: &Engine, id: &str) -> LabelRunRecord {
    journal(engine).into_iter().find(|run| run.message_id == id).unwrap()
}

#[test]
fn the_journal_names_errors_by_known_codes_only() {
    assert_eq!(run_error(&Error::assist("overQuota", "x")), "overQuota");
    assert_eq!(run_error(&Error::assist("consentRequired", "x")), "consentRequired");
    assert_eq!(run_error(&Error::assist("Zugspitze", "x")), "other");
    assert_eq!(run_error(&Error::not_supported("x")), "not_supported");
    assert_eq!(run_error(&Error::internal("x")), "internal");
}

/// The journal's promise, on real passes: whatever the mail, the model and its errors say, nothing
/// of the mail, no reason, no key and no message of an error gets in.
#[tokio::test]
async fn new_mail_is_noted_in_the_journal_with_nothing_of_the_mail() {
    let (_dir, engine, first) = engine_with_mail();
    engine.inner.store.unlink_for_tests(&first);
    let yes = json!({ "labels": [{ "name": "Feiern", "reason": "Begruendung-Kiwi", "fits": "yes" }] });
    let refusal = json!({ "error": { "message": "Fehlertext-Mango: Zugspitze team@park.example" } });
    let (base, seen) = fake_provider(vec![(200, completion(yes)), (404, refusal.clone()), (404, refusal)]).await;
    engine
        .device()
        .create_provider(&json!({ "kind": "openaiCompatible", "name": "Testmodell", "baseUrl": base,
                                  "model": "test-1", "apiKey": "sk-geheim-journal" })) // gitleaks:allow
        .unwrap();
    engine
        .assist_create_label(DEVICE_SCOPE, json!({ "name": "Feiern", "description": "Feste und Partys" }), None)
        .await
        .unwrap();
    rule_label(&engine).await;
    auto_labels_on(&engine).await;
    let mail = |uid: u32, subject: &str| {
        let text = "Kennwort-Brezel: wir treffen uns am Samstag.";
        add_mail(&engine, uid, "Park-Team <team@park.example>", subject, text, &[], None)
    };
    let party = mail(2, "Zugspitze am Samstag");
    let failed = mail(3, "Zugspitze am Sonntag");
    let both = mail(4, "Kassenbericht Zugspitze");

    engine.auto_label("acc", vec![party.clone(), failed.clone(), both.clone()]).await;

    assert_eq!(keywords(&engine, &party), ["feiern"]);
    assert!(keywords(&engine, &failed).is_empty());
    assert_eq!(keywords(&engine, &both), ["verein"]);
    assert_eq!(seen.lock().unwrap().len(), 3);
    assert!(seen.lock().unwrap()[0].contains("sk-geheim-journal"), "the key went to the provider"); // gitleaks:allow
    assert_eq!(journal(&engine).len(), 3, "one entry per mail");
    let logged = |id: &String| engine.inner.store.label_log(Some(std::slice::from_ref(id)), 10).unwrap().remove(0);

    let entry = logged(&party);
    assert_eq!(entry.reason, "Begruendung-Kiwi", "the label log keeps the reason");
    let run = run_of(&engine, &party);
    assert_eq!((run.account_id.as_str(), run.trigger.as_str(), run.outcome.as_str()), ("acc", "new", "labelled"));
    assert_eq!(
        (run.via.as_deref(), run.provider_name.as_deref(), run.model.as_deref()),
        (Some("device"), Some("Testmodell"), Some("test-1"))
    );
    assert_eq!((run.skipped, run.error), (None, None));
    let label = LabelRunLabel {
        log_id: Some(entry.id),
        id: entry.label_id,
        name: Some("Feiern".into()),
        source: Some("ai".into()),
    };
    assert_eq!(run.labels, [label]);

    let run = run_of(&engine, &failed);
    assert_eq!((run.outcome.as_str(), run.error.as_deref()), ("failed", Some("providerFailed")));
    assert_eq!(
        (run.via.as_deref(), run.provider_name.as_deref(), run.model.as_deref()),
        (Some("device"), Some("Testmodell"), Some("test-1"))
    );
    assert_eq!((run.skipped, run.labels.len()), (None, 0));

    // The model failed, the rule was sure: labelled, and the error is not swallowed.
    let run = run_of(&engine, &both);
    assert_eq!((run.outcome.as_str(), run.error.as_deref()), ("labelled", Some("providerFailed")));
    assert_eq!((run.via.as_deref(), run.skipped), (Some("device"), None));
    assert_eq!(run.labels.len(), 1);
    assert_eq!(run.labels[0].source.as_deref(), Some("rule"));
    assert_eq!(run.labels[0].log_id, Some(logged(&both).id));

    let kept = format!("{:?}", journal(&engine));
    for secret in [
        "Zugspitze",
        "Samstag",
        "Kennwort-Brezel",
        "Kassenbericht",
        "Park-Team",
        "park.example",
        "example.org",
        "Begruendung-Kiwi",
        "Fehlertext-Mango",
        "sk-geheim", // gitleaks:allow
    ] {
        assert!(!kept.contains(secret), "{secret}: {kept}");
    }
}

#[tokio::test]
async fn the_journal_says_why_no_model_was_asked() {
    let (_dir, engine, _) = engine_with_mail();
    rule_label(&engine).await;
    let arrive = |uid: u32, subject: &str| add_mail(&engine, uid, "Leni <leni@example.com>", subject, "x", &[], None);

    // Auto-labels off: no model was meant to be asked.
    let mail = arrive(2, "Kassenbericht");
    engine.auto_label("acc", vec![mail.clone()]).await;
    let run = run_of(&engine, &mail);
    assert_eq!((run.outcome.as_str(), run.via, run.skipped), ("labelled", None, None));

    auto_labels_on(&engine).await;
    let mail = arrive(3, "Hallo");
    engine.auto_label("acc", vec![mail.clone()]).await;
    let run = run_of(&engine, &mail);
    assert_eq!((run.outcome.as_str(), run.skipped.as_deref()), ("none", Some("noProvider")));
    assert_eq!((run.via, run.provider_name, run.model, run.error), (None, None, None, None));

    engine.inner.store.set_assist_setting("serverAssist", Some("removed")).unwrap();
    let mail = arrive(4, "Kassenbericht");
    engine.auto_label("acc", vec![mail.clone()]).await;
    let run = run_of(&engine, &mail);
    assert_eq!((run.outcome.as_str(), run.skipped.as_deref()), ("labelled", Some("serverDown")));
    engine.inner.store.set_assist_setting("serverAssist", None).unwrap();

    // A provider elsewhere the person hasn't agreed to.
    let elsewhere = engine
        .device()
        .create_provider(&json!({ "kind": "mistral", "name": "Mistral", "apiKey": "sk-test-2" })) // gitleaks:allow
        .unwrap();
    let mail = arrive(5, "Hallo");
    engine.auto_label("acc", vec![mail.clone()]).await;
    let run = run_of(&engine, &mail);
    assert_eq!((run.skipped.as_deref(), run.via, run.provider_name), (Some("consent"), None, None));
    engine.assist_delete_provider(DEVICE_SCOPE, elsewhere["id"].as_str().unwrap()).await.unwrap();

    // The day's limit.
    engine
        .device()
        .create_provider(
            &json!({ "kind": "ollama", "name": "Ollama", "baseUrl": "http://127.0.0.1:9", "model": "llama3" }),
        )
        .unwrap();
    let effective = engine.device().effective(Feature::AutoLabels).unwrap().unwrap();
    for _ in 0..local::AUTO_LABELS_PER_DAY {
        engine.device().record_usage(&effective, Feature::AutoLabels, None, None).unwrap();
    }
    let mail = arrive(6, "Hallo");
    engine.auto_label("acc", vec![mail.clone()]).await;
    let run = run_of(&engine, &mail);
    assert_eq!((run.skipped.as_deref(), run.via, run.provider_name), (Some("limit"), None, None));

    // Without labels without a model nothing goes on, and every mail still gets its entry; the
    // mailbox's own mail gets none.
    engine.assist_update_settings(DEVICE_SCOPE, json!({ "nonAiLabels": false })).await.unwrap();
    let before = journal(&engine).len();
    let own = add_mail(&engine, 7, "Mini <mini@example.org>", "An mich", "x", &[], None);
    let (one, two) = (arrive(8, "Kassenbericht"), arrive(9, "Hallo"));
    engine.auto_label("acc", vec![one.clone(), own, two.clone()]).await;
    assert_eq!(journal(&engine).len(), before + 2);
    for id in [&one, &two] {
        let run = run_of(&engine, id);
        assert_eq!((run.outcome.as_str(), run.skipped.as_deref()), ("none", Some("limit")));
        assert!(keywords(&engine, id).is_empty());
    }

    // Both switches off: no pass at all.
    engine.assist_update_settings(DEVICE_SCOPE, json!({ "autoLabels": false })).await.unwrap();
    engine.auto_label("acc", vec![arrive(10, "Kassenbericht")]).await;
    assert_eq!(journal(&engine).len(), before + 2);
}

#[tokio::test]
async fn after_an_error_the_journal_says_why_the_rest_of_the_batch_had_no_model() {
    let (_dir, engine, _) = engine_with_mail();
    rule_label(&engine).await;
    let provider = engine
        .device()
        .create_provider(&json!({ "kind": "openaiCompatible", "name": "Testmodell",
                                  "baseUrl": "http://127.0.0.1:9", "model": "test-1", "apiKey": "sk-test-3" })) // gitleaks:allow
        .unwrap();
    // A key that can't be sent: an error that is not `providerFailed`, before anything leaves.
    let key = Secret::ApiKey { api_key: "sk-kaputt\u{1}x".into() }; // gitleaks:allow
    engine.inner.secrets.set(&local::secret_id(provider["id"].as_str().unwrap()), &key).unwrap();
    auto_labels_on(&engine).await;
    let arrive = |uid: u32, subject: &str| add_mail(&engine, uid, "Leni <leni@example.com>", subject, "x", &[], None);

    let (failed, next) = (arrive(2, "Hallo"), arrive(3, "Kassenbericht"));
    engine.auto_label("acc", vec![failed.clone(), next.clone()]).await;
    let run = run_of(&engine, &failed);
    assert_eq!((run.outcome.as_str(), run.error.as_deref()), ("failed", Some("invalidArguments")));
    assert_eq!((run.via.as_deref(), run.skipped), (Some("device"), None));
    let run = run_of(&engine, &next);
    assert_eq!((run.outcome.as_str(), run.skipped.as_deref()), ("labelled", Some("afterError")));
    assert_eq!((run.via, run.error), (None, None));

    engine.assist_update_settings(DEVICE_SCOPE, json!({ "nonAiLabels": false })).await.unwrap();
    let (failed, next) = (arrive(4, "Hallo"), arrive(5, "Kassenbericht"));
    engine.auto_label("acc", vec![failed.clone(), next.clone()]).await;
    assert_eq!(run_of(&engine, &failed).outcome, "failed");
    let run = run_of(&engine, &next);
    assert_eq!((run.outcome.as_str(), run.skipped.as_deref()), ("none", Some("afterError")));
    assert!(keywords(&engine, &next).is_empty());
}

#[tokio::test]
async fn a_pass_that_cannot_set_its_labels_keeps_what_it_learned_on_the_way() {
    use crate::model::{FolderRole, MessageFlags, Security, ServerSettings};
    use crate::store::{AccountRecord, FolderInfo};
    let (_dir, engine, _) = engine_with_mail();
    // A mailbox whose server nobody answers: setting the keyword fails after the model's yes.
    let nobody = ServerSettings { host: "127.0.0.1".into(), port: 1, security: Security::Tls };
    let far = AccountRecord {
        id: "far".into(),
        email: "mini@far.example".into(),
        imap: nobody,
        ..engine.inner.store.account("acc").unwrap()
    };
    engine.inner.store.insert_account(&far).unwrap();
    engine.inner.secrets.set("far", &Secret::Password { password: "geheim".into() }).unwrap(); // gitleaks:allow
    let inbox = engine
        .inner
        .store
        .upsert_folder(
            "far",
            &FolderInfo {
                path: "INBOX",
                name: "INBOX",
                role: Some(FolderRole::Inbox),
                delimiter: Some("/"),
                selectable: true,
                parent_ref: None,
            },
        )
        .unwrap();
    let raw = "From: Leni <leni@example.com>\r\nTo: mini@far.example\r\nSubject: Feier\r\n\
Message-ID: <far@example.com>\r\nContent-Type: text/plain\r\n\r\nWir feiern am Samstag.\r\n";
    let id = engine
        .inner
        .store
        .insert_message("far", &inbox, 1, MessageFlags::default(), 10, None, &crate::mime::parse(raw.as_bytes()))
        .unwrap()
        .unwrap();
    let yes = json!({ "labels": [{ "name": "Feiern", "reason": "Ein Fest.", "fits": "yes" }] });
    let (base, _) = fake_provider(vec![(200, completion(yes))]).await;
    engine
        .device()
        .create_provider(&json!({ "kind": "ollama", "name": "Ollama", "baseUrl": base, "model": "llama3" }))
        .unwrap();
    engine.assist_create_label(DEVICE_SCOPE, json!({ "name": "Feiern" }), None).await.unwrap();
    auto_labels_on(&engine).await;

    engine.auto_label("far", vec![id.clone()]).await;

    assert!(keywords(&engine, &id).is_empty());
    let run = run_of(&engine, &id);
    assert_eq!((run.outcome.as_str(), run.error.as_deref()), ("failed", Some("connection_failed")));
    assert_eq!(
        (run.via.as_deref(), run.provider_name.as_deref(), run.model.as_deref()),
        (Some("device"), Some("Ollama"), Some("llama3"))
    );
    assert!(run.labels.is_empty());
}

/// A server whose provider has an endless name and whose model has none.
fn server_with_odd_names(method: &str, arguments: &Value) -> Value {
    let mut answer = server_answers(method, arguments);
    answer["providerName"] = json!("x".repeat(500));
    answer["model"] = json!(" \n ");
    answer
}

/// A server that refuses to judge labels, with an error type and words of its own.
fn server_refusing_in_its_own_words(method: &str, arguments: &Value) -> Value {
    if method != "AssistLabel/suggest" {
        return server_answers(method, arguments);
    }
    json!({ "methodError": { "type": "Zugspitze mia@example.com", "description": "Fehlertext-Mango Sommerfest" } })
}

/// A server that has switched judging labels off.
fn server_without_the_function(method: &str, arguments: &Value) -> Value {
    if method != "AssistLabel/suggest" {
        return server_answers(method, arguments);
    }
    json!({ "methodError": { "type": "assistUnavailable", "description": "Fehlertext-Mango" } })
}

/// An engine whose other mailbox's labels the fake server's model judges, as agreed to; the id of
/// the mail of that mailbox.
async fn engine_asking_the_server(answer: fn(&str, &Value) -> Value) -> (tempfile::TempDir, Engine, String) {
    let (dir, engine, id, _) = engine_with_uwumail(true, answer).await;
    engine.assist_create_label(DEVICE_SCOPE, json!({ "name": "Feiern" }), None).await.unwrap();
    engine.assist_update_settings(DEVICE_SCOPE, json!({ "serverAssist": "uwu", "autoLabels": true })).await.unwrap();
    let destination = engine.assist_destination(DEVICE_SCOPE, "autoLabels").await.unwrap();
    engine.assist_grant_consent("server:uwu", destination["host"].as_str().unwrap()).await.unwrap();
    (dir, engine, id)
}

#[tokio::test]
async fn the_journal_keeps_a_chosen_servers_names_short_and_its_errors_as_codes() {
    let (_dir, engine, id) = engine_asking_the_server(server_with_odd_names).await;
    engine.auto_label("acc", vec![id.clone()]).await;
    let run = run_of(&engine, &id);
    assert_eq!((run.outcome.as_str(), run.via.as_deref()), ("labelled", Some("server")));
    assert_eq!((run.provider_name, run.model), (Some("x".repeat(60)), None));

    let (_dir, engine, id) = engine_asking_the_server(server_refusing_in_its_own_words).await;
    let next = add_mail(&engine, 2, "Mia <mia@example.com>", "Feier", "x", &[], None);
    engine.auto_label("acc", vec![id.clone(), next.clone()]).await;
    let run = run_of(&engine, &id);
    assert_eq!((run.outcome.as_str(), run.error.as_deref()), ("failed", Some("other")));
    assert_eq!((run.via.as_deref(), run.provider_name, run.model), (Some("server"), None, None));
    assert_eq!(run_of(&engine, &next).skipped.as_deref(), Some("afterError"));
    let kept = format!("{:?}", journal(&engine));
    for secret in ["Zugspitze", "Fehlertext-Mango", "mia@example.com", "Sommerfest", "geheim"] {
        assert!(!kept.contains(secret), "{secret}: {kept}");
    }

    // `assistUnavailable` ends the batch, as before: only the mail at hand is noted.
    let (_dir, engine, id) = engine_asking_the_server(server_without_the_function).await;
    let next = add_mail(&engine, 2, "Mia <mia@example.com>", "Feier", "x", &[], None);
    engine.auto_label("acc", vec![id.clone(), next]).await;
    assert_eq!(journal(&engine).len(), 1);
    let run = run_of(&engine, &id);
    assert_eq!((run.outcome.as_str(), run.error.as_deref()), ("failed", Some("assistUnavailable")));
}
