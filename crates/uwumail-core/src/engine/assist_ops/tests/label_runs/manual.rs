//! The journal of the passes the person starts: "label recent mail" (`now`) and "Label again"
//! (`again`).

use super::*;
use crate::model::{FolderRole, MessageFlags};
use crate::store::FolderInfo;

/// A provider on this computer that gives `replies` one after the other; the requests it got.
async fn test_provider(engine: &Engine, replies: Vec<(u16, Value)>) -> Arc<Mutex<Vec<String>>> {
    let (base, seen) = fake_provider(replies).await;
    engine
        .device()
        .create_provider(&json!({ "kind": "openaiCompatible", "name": "Testmodell", "baseUrl": base,
                                  "model": "test-1", "apiKey": "sk-geheim-manual" })) // gitleaks:allow
        .unwrap();
    seen
}

/// A provider's refusal in words that must not reach the journal.
fn refusal() -> (u16, Value) {
    (404, json!({ "error": { "message": "Fehlertext-Mango: Zugspitze team@park.example" } }))
}

async fn party_label(engine: &Engine) {
    engine
        .assist_create_label(DEVICE_SCOPE, json!({ "name": "Feiern", "description": "Feste und Partys" }), None)
        .await
        .unwrap();
}

fn arrive(engine: &Engine, uid: u32, subject: &str) -> String {
    let text = "Kennwort-Brezel: wir treffen uns am Samstag.";
    add_mail(engine, uid, "Park-Team <team@park.example>", subject, text, &[], None)
}

fn own_mail(engine: &Engine, uid: u32) -> String {
    add_mail(engine, uid, "Mini <mini@example.org>", "Kassenbericht an mich", "x", &[], None)
}

/// Nothing of the mails, the models' reasons and errors or the keys is in the journal.
fn assert_nothing_of_the_mail(engine: &Engine) {
    let kept = format!("{:?}", journal(engine));
    for secret in [
        "Zugspitze",
        "Samstag",
        "Sommerfest",
        "Kennwort-Brezel",
        "Kassenbericht",
        "Park-Team",
        "park.example",
        "example.org",
        "example.com",
        "uwu.test",
        "Begruendung-Kiwi",
        "Ein Fest",
        "Fehlertext-Mango",
        "geheim",
    ] {
        assert!(!kept.contains(secret), "{secret}: {kept}");
    }
}

#[tokio::test]
async fn labelling_now_notes_each_mail_it_reaches_and_how_it_ended() {
    let (_dir, engine, first) = engine_with_mail();
    engine.inner.store.unlink_for_tests(&first);
    let yes = json!({ "labels": [{ "name": "Feiern", "reason": "Begruendung-Kiwi", "fits": "yes" }] });
    let seen = test_provider(&engine, vec![(200, completion(yes)), refusal(), refusal()]).await;
    party_label(&engine).await;
    rule_label(&engine).await;
    let party = arrive(&engine, 2, "Zugspitze am Samstag");
    let own = own_mail(&engine, 3);
    let both = arrive(&engine, 4, "Kassenbericht Zugspitze");
    let failed = arrive(&engine, 5, "Zugspitze am Sonntag");
    let unreached = arrive(&engine, 6, "Zugspitze am Montag");

    let ids = [party.clone(), own, both.clone(), failed.clone(), unreached];
    let error = engine.assist_apply_labels(&ids).await.unwrap_err();

    assert_eq!(error.assist_kind(), Some("providerFailed"), "the same error as before");
    assert_eq!(seen.lock().unwrap().len(), 3);
    assert_eq!(journal(&engine).len(), 3, "neither the own mail nor one after the error");
    let logged = |id: &String| engine.inner.store.label_log(Some(std::slice::from_ref(id)), 10).unwrap().remove(0);

    let run = run_of(&engine, &party);
    assert_eq!((run.account_id.as_str(), run.trigger.as_str(), run.outcome.as_str()), ("acc", "now", "labelled"));
    assert_eq!(
        (run.via.as_deref(), run.provider_name.as_deref(), run.model.as_deref()),
        (Some("device"), Some("Testmodell"), Some("test-1"))
    );
    assert_eq!((run.skipped, run.error), (None, None));
    let entry = logged(&party);
    let label = LabelRunLabel {
        log_id: Some(entry.id),
        id: entry.label_id,
        name: Some("Feiern".into()),
        source: Some("ai".into()),
    };
    assert_eq!(run.labels, [label]);

    // The model failed, the rule was sure: labelled, and the error is not swallowed.
    let run = run_of(&engine, &both);
    assert_eq!((run.trigger.as_str(), run.outcome.as_str()), ("now", "labelled"));
    assert_eq!((run.error.as_deref(), run.via.as_deref()), (Some("providerFailed"), Some("device")));
    assert_eq!(run.labels.len(), 1);
    assert_eq!(run.labels[0].log_id, Some(logged(&both).id));

    let run = run_of(&engine, &failed);
    assert_eq!((run.trigger.as_str(), run.outcome.as_str()), ("now", "failed"));
    assert_eq!((run.error.as_deref(), run.via.as_deref()), (Some("providerFailed"), Some("device")));
    assert!(run.labels.is_empty() && run.skipped.is_none());
    assert_nothing_of_the_mail(&engine);
}

#[tokio::test]
async fn label_again_notes_that_the_model_judged_or_why_it_failed() {
    let (_dir, engine, _) = engine_with_mail();
    let mail = arrive(&engine, 2, "Zugspitze am Samstag");
    let verdicts = json!({ "labels": [{ "name": "Feiern", "reason": "Begruendung-Kiwi", "fits": "yes" }],
                           "newLabels": [] });
    let seen = test_provider(&engine, vec![(200, completion(verdicts)), refusal()]).await;

    // No label to judge and none to propose: no model asked, no pass.
    engine.assist_suggest_labels(&mail, None, Some(false)).await.unwrap();
    assert!(journal(&engine).is_empty());

    party_label(&engine).await;
    let answer = engine.assist_suggest_labels(&mail, None, None).await.unwrap();
    assert_eq!(answer["emailId"], mail.as_str());
    assert_eq!(answer["verdicts"][0]["reason"], "Begruendung-Kiwi", "the answer to the page is unchanged");
    assert_eq!(journal(&engine).len(), 1);
    let run = run_of(&engine, &mail);
    assert_eq!((run.account_id.as_str(), run.trigger.as_str(), run.outcome.as_str()), ("acc", "again", "checked"));
    assert_eq!(
        (run.via.as_deref(), run.provider_name.as_deref(), run.model.as_deref()),
        (Some("device"), Some("Testmodell"), Some("test-1"))
    );
    assert!(run.labels.is_empty() && run.skipped.is_none() && run.error.is_none());
    assert!(keywords(&engine, &mail).is_empty(), "suggestions change nothing");

    let other = arrive(&engine, 3, "Zugspitze am Sonntag");
    let error = engine.assist_suggest_labels(&other, None, None).await.unwrap_err();
    assert_eq!(error.assist_kind(), Some("providerFailed"));
    let run = run_of(&engine, &other);
    assert_eq!((run.trigger.as_str(), run.outcome.as_str()), ("again", "failed"));
    assert_eq!((run.error.as_deref(), run.via.as_deref()), (Some("providerFailed"), Some("device")));
    assert!(run.labels.is_empty());
    assert_eq!(seen.lock().unwrap().len(), 2);

    // A mail that isn't there has no entry.
    engine.assist_suggest_labels("gone", None, None).await.unwrap_err();
    assert_eq!(journal(&engine).len(), 2);
    assert_nothing_of_the_mail(&engine);
}

#[tokio::test]
async fn a_refusal_for_lack_of_consent_is_no_pass() {
    let (_dir, engine, id) = engine_with_mail();
    engine
        .device()
        .create_provider(&json!({ "kind": "mistral", "name": "Mistral", "apiKey": "sk-test-4" })) // gitleaks:allow
        .unwrap();
    rule_label(&engine).await;
    let refused = engine.assist_apply_labels(std::slice::from_ref(&id)).await.unwrap_err();
    assert_eq!(refused.code, ErrorCode::ConsentRequired);
    let refused = engine.assist_suggest_labels(&id, None, None).await.unwrap_err();
    assert_eq!(refused.code, ErrorCode::ConsentRequired);
    assert!(journal(&engine).is_empty());
}

#[tokio::test]
async fn with_nobody_to_ask_every_mail_but_the_own_is_noted_as_failed() {
    let (_dir, engine, first) = engine_with_mail();
    engine.inner.store.set_assist_setting("serverAssist", Some("removed")).unwrap();
    let other = arrive(&engine, 2, "Zugspitze am Samstag");
    let own = own_mail(&engine, 3);

    let error = engine.assist_apply_labels(&[first.clone(), own, other.clone()]).await.unwrap_err();

    assert_eq!(error.assist_kind(), Some("assistUnavailable"));
    assert_eq!(journal(&engine).len(), 2);
    for id in [&first, &other] {
        let run = run_of(&engine, id);
        assert_eq!((run.trigger.as_str(), run.outcome.as_str()), ("now", "failed"));
        assert_eq!((run.error.as_deref(), run.via, run.skipped), (Some("assistUnavailable"), None, None));
    }

    let third = arrive(&engine, 4, "Zugspitze am Sonntag");
    engine.assist_suggest_labels(&third, None, None).await.unwrap_err();
    let run = run_of(&engine, &third);
    assert_eq!((run.trigger.as_str(), run.outcome.as_str()), ("again", "failed"));
    assert_eq!((run.error.as_deref(), run.via), (Some("assistUnavailable"), None));
    assert_eq!(journal(&engine).len(), 3);
    assert_nothing_of_the_mail(&engine);
}

#[tokio::test]
async fn a_chosen_server_is_noted_with_short_names_and_error_codes() {
    let (_dir, engine, id) = engine_asking_the_server(server_with_odd_names).await;
    engine.assist_suggest_labels(&id, None, None).await.unwrap();
    let run = run_of(&engine, &id);
    assert_eq!((run.trigger.as_str(), run.outcome.as_str(), run.via.as_deref()), ("again", "checked", Some("server")));
    assert_eq!((run.provider_name, run.model, run.error), (Some("x".repeat(60)), None, None));
    assert_nothing_of_the_mail(&engine);

    let (_dir, engine, id) = engine_asking_the_server(server_refusing_in_its_own_words).await;
    engine.assist_suggest_labels(&id, None, None).await.unwrap_err();
    let run = run_of(&engine, &id);
    assert_eq!((run.trigger.as_str(), run.outcome.as_str(), run.via.as_deref()), ("again", "failed", Some("server")));
    assert_eq!((run.error.as_deref(), run.provider_name, run.model), (Some("other"), None, None));
    engine.assist_apply_labels(std::slice::from_ref(&id)).await.unwrap_err();
    assert_eq!(journal(&engine).len(), 2);
    assert!(journal(&engine).iter().any(|run| run.trigger == "now"
        && run.outcome == "failed"
        && run.via.as_deref() == Some("server")
        && run.error.as_deref() == Some("other")));
    assert_nothing_of_the_mail(&engine);
}

/// A server asked to label its own mail: ids for the first (one of them no id at all), none for
/// the second, nothing about any other.
fn server_applying(method: &str, arguments: &Value) -> Value {
    if method != "AssistLabel/apply" {
        return server_answers(method, arguments);
    }
    json!({ "labeled": { "r1": ["g1", "Zugspitze mia@example.com", "g-2_b"], "r2": [] } })
}

/// A server whose day's limit is used up.
fn server_over_quota(method: &str, arguments: &Value) -> Value {
    if method != "AssistLabel/apply" && method != "AssistLabel/suggest" {
        return server_answers(method, arguments);
    }
    json!({ "methodError": { "type": "overQuota", "description": "Fehlertext-Mango Zugspitze" } })
}

/// Three mails the server of the UwUMail mailbox `uwu` knows (`r1` to `r3`) and one it doesn't
/// know yet; their ids in that order.
async fn engine_with_server_mail(answer: fn(&str, &Value) -> Value) -> (tempfile::TempDir, Engine, Vec<String>) {
    let (dir, engine, _, _) = engine_with_uwumail(false, answer).await;
    let store = &engine.inner.store;
    let inbox = store
        .upsert_folder(
            "uwu",
            &FolderInfo {
                path: "Inbox",
                name: "Inbox",
                role: Some(FolderRole::Inbox),
                delimiter: Some("/"),
                selectable: true,
                parent_ref: None,
            },
        )
        .unwrap();
    let parsed = |name: &str| {
        let raw = format!(
            "From: Mia <mia@example.com>\r\nTo: mini@uwu.test\r\nSubject: Zugspitze\r\n\
             Message-ID: <{name}@example.com>\r\nContent-Type: text/plain\r\n\r\nSommerfest.\r\n"
        );
        crate::mime::parse(raw.as_bytes())
    };
    let mut ids: Vec<String> = ["r1", "r2", "r3"]
        .iter()
        .map(|remote| {
            let flags = MessageFlags::default();
            store.insert_jmap_message("uwu", &inbox, remote, "blob", flags, 10, None, &parsed(remote)).unwrap().unwrap()
        })
        .collect();
    let local = store.insert_message("uwu", &inbox, 1, MessageFlags::default(), 10, None, &parsed("r4"));
    ids.push(local.unwrap().unwrap());
    (dir, engine, ids)
}

async fn agree_to_the_server(engine: &Engine) {
    let destination = engine.assist_destination("uwu", "autoLabels").await.unwrap();
    engine.assist_grant_consent("server:uwu", destination["host"].as_str().unwrap()).await.unwrap();
}

#[tokio::test]
async fn a_servers_mailbox_is_noted_with_the_label_ids_its_server_answers() {
    let (_dir, engine, ids) = engine_with_server_mail(server_applying).await;
    let refused = engine.assist_apply_labels(&ids).await.unwrap_err();
    assert_eq!(refused.code, ErrorCode::ConsentRequired);
    assert!(journal(&engine).is_empty());
    agree_to_the_server(&engine).await;

    let answer = engine.assist_apply_labels(&ids).await.unwrap();

    let all = json!(["g1", "Zugspitze mia@example.com", "g-2_b"]);
    assert_eq!(answer, json!({ ids[0].as_str(): all, ids[1].as_str(): [] }), "the answer to the page is unchanged");
    assert_eq!(journal(&engine).len(), 3, "the mail the server doesn't know has no entry");
    let run = run_of(&engine, &ids[0]);
    assert_eq!((run.account_id.as_str(), run.trigger.as_str(), run.outcome.as_str()), ("uwu", "now", "labelled"));
    assert_eq!((run.via.as_deref(), run.provider_name, run.model), (Some("server"), None, None));
    assert_eq!((run.skipped, run.error), (None, None));
    let only_id = |id: &str| LabelRunLabel { log_id: None, id: id.into(), name: None, source: None };
    assert_eq!(run.labels, [only_id("g1"), only_id("g-2_b")]);
    for id in &ids[1..3] {
        let run = run_of(&engine, id);
        assert_eq!((run.outcome.as_str(), run.via.as_deref()), ("none", Some("server")));
        assert!(run.labels.is_empty() && run.error.is_none());
    }

    engine.assist_suggest_labels(&ids[2], None, None).await.unwrap();
    let run = run_of(&engine, &ids[2]);
    assert_eq!((run.trigger.as_str(), run.outcome.as_str(), run.via.as_deref()), ("again", "checked", Some("server")));
    assert_eq!((run.provider_name.as_deref(), run.model.as_deref()), (Some("Mistral"), Some("mistral-small-latest")));
    assert_nothing_of_the_mail(&engine);
}

#[tokio::test]
async fn a_servers_refusal_is_noted_for_each_of_its_mails() {
    let (_dir, engine, ids) = engine_with_server_mail(server_over_quota).await;
    agree_to_the_server(&engine).await;

    let error = engine.assist_apply_labels(&ids).await.unwrap_err();

    assert_eq!(error.assist_kind(), Some("overQuota"));
    assert_eq!(journal(&engine).len(), 3);
    for id in &ids[..3] {
        let run = run_of(&engine, id);
        assert_eq!((run.trigger.as_str(), run.outcome.as_str()), ("now", "failed"));
        assert_eq!((run.error.as_deref(), run.via.as_deref()), (Some("overQuota"), Some("server")));
    }

    engine.assist_suggest_labels(&ids[0], None, None).await.unwrap_err();
    assert_eq!(journal(&engine).len(), 4);
    assert!(
        journal(&engine)
            .iter()
            .any(|run| run.trigger == "again" && run.outcome == "failed" && run.error.as_deref() == Some("overQuota"))
    );
    assert_nothing_of_the_mail(&engine);
}
