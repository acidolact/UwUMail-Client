//! What auto-labels are doing and have lately done (`assist_label_activity`): the pending mail kept
//! in memory, the event that tells of it and the passes of the journal it lists.

use tokio::sync::{broadcast, mpsc, oneshot};

use super::*;
use crate::model::{FolderRole, MessageFlags};
use crate::secrets::Secret;
use crate::store::{AccountRecord, FolderInfo};

/// The pending mail as `assist_label_activity` names it: state by message id.
fn states(engine: &Engine) -> HashMap<String, String> {
    let activity = engine.assist_label_activity().unwrap();
    let pending = activity["pending"].as_array().unwrap();
    pending
        .iter()
        .map(|mail| (mail["messageId"].as_str().unwrap().into(), mail["state"].as_str().unwrap().into()))
        .collect()
}

fn expected(pairs: &[(&String, &str)]) -> HashMap<String, String> {
    pairs.iter().map(|(id, state)| ((*id).clone(), (*state).to_string())).collect()
}

/// The ids of the passes in `list` (`failed` or `labelled`), as listed.
fn listed(engine: &Engine, list: &str) -> Vec<String> {
    let activity = engine.assist_label_activity().unwrap();
    activity[list].as_array().unwrap().iter().map(|pass| pass["id"].as_str().unwrap().into()).collect()
}

/// The mails of the passes in `list`, as listed.
fn listed_mails(engine: &Engine, list: &str) -> Vec<String> {
    let activity = engine.assist_label_activity().unwrap();
    activity[list].as_array().unwrap().iter().map(|pass| pass["messageId"].as_str().unwrap().into()).collect()
}

/// How many `labeling:changed` events came since the last look.
fn told(events: &mut broadcast::Receiver<EngineEvent>) -> usize {
    let mut count = 0;
    while let Ok(event) = events.try_recv() {
        count += usize::from(event.name() == "labeling:changed");
    }
    count
}

/// A mail in a new folder of `account_id` with this role, kept on this device only.
fn mail_in(engine: &Engine, account_id: &str, role: FolderRole, uid: u32) -> String {
    let store = &engine.inner.store;
    let path = format!("{role:?}");
    let folder = store
        .upsert_folder(
            account_id,
            &FolderInfo {
                path: &path,
                name: &path,
                role: Some(role),
                delimiter: Some("/"),
                selectable: true,
                parent_ref: None,
            },
        )
        .unwrap();
    let raw = format!(
        "From: Leni <leni@example.com>\r\nSubject: Hallo\r\nMessage-ID: <{account_id}-{uid}@example.com>\r\n\r\nx\r\n"
    );
    let parsed = crate::mime::parse(raw.as_bytes());
    let id =
        store.insert_message(account_id, &folder, uid, MessageFlags::default(), 10, None, &parsed).unwrap().unwrap();
    store.unlink_for_tests(&id);
    id
}

fn arrive(engine: &Engine, uid: u32) -> String {
    add_mail(engine, uid, "Leni <leni@example.com>", "Hallo", "Wir feiern am Samstag.", &[], None)
}

/// A server on this computer that answers `get` to a `GET` and `post` to anything else, each
/// answer only when the test says so: for every request it hands out the way to release it.
async fn held_server(get: Value, post: Value) -> (String, mpsc::UnboundedReceiver<oneshot::Sender<()>>) {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    let (asked, requests) = mpsc::unbounded_channel();
    tokio::spawn(async move {
        while let Ok((mut socket, _)) = listener.accept().await {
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
            let reply = if buffer.starts_with(b"GET ") { get.to_string() } else { post.to_string() };
            let (release, released) = oneshot::channel();
            if asked.send(release).is_err() || released.await.is_err() {
                return;
            }
            let head = format!(
                "HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n",
                reply.len()
            );
            let _ = socket.write_all(head.as_bytes()).await;
            let _ = socket.write_all(reply.as_bytes()).await;
            let _ = socket.shutdown().await;
        }
    });
    (base, requests)
}

async fn next_request(requests: &mut mpsc::UnboundedReceiver<oneshot::Sender<()>>) -> oneshot::Sender<()> {
    tokio::time::timeout(Duration::from_secs(10), requests.recv()).await.expect("no request came").unwrap()
}

/// A made-up model on this computer that says "Feiern" fits, with auto-labels switched on.
async fn held_model(engine: &Engine) -> mpsc::UnboundedReceiver<oneshot::Sender<()>> {
    let answer = json!({ "labels": [{ "name": "Feiern", "reason": "Ein Fest.", "fits": "yes" }] });
    let completion = json!({
        "choices": [{ "message": { "role": "assistant", "content": answer.to_string() }, "finish_reason": "stop" }],
        "usage": { "prompt_tokens": 500, "completion_tokens": 60 }
    });
    let (base, requests) = held_server(json!({}), completion).await;
    engine
        .device()
        .create_provider(&json!({ "kind": "ollama", "name": "Ollama", "baseUrl": base, "model": "llama3" }))
        .unwrap();
    engine.assist_create_label(DEVICE_SCOPE, json!({ "name": "Feiern" }), None).await.unwrap();
    engine.assist_update_settings(DEVICE_SCOPE, json!({ "autoLabels": true })).await.unwrap();
    requests
}

/// `auto_label` apart from the test, as the engine runs it.
fn start_job(engine: &Engine, account_id: &'static str, ids: Vec<String>) -> tokio::task::JoinHandle<()> {
    let engine = engine.clone();
    tokio::spawn(async move { engine.auto_label(account_id, ids).await })
}

#[tokio::test]
async fn queued_mail_of_a_mailbox_without_jmap_waits_until_its_job_ends() {
    let (_dir, engine, first) = engine_with_mail();
    engine.inner.store.unlink_for_tests(&first);
    let mut events = engine.subscribe();
    assert_eq!(engine.assist_label_activity().unwrap(), json!({ "pending": [], "failed": [], "labelled": [] }));

    // Both switches off: nothing is going to look at the mail.
    engine.assist_update_settings(DEVICE_SCOPE, json!({ "nonAiLabels": false })).await.unwrap();
    engine.inner.queue_auto_labels("acc", std::slice::from_ref(&first));
    assert_eq!(states(&engine), expected(&[]));
    assert_eq!(told(&mut events), 0);

    // Either switch is enough.
    engine.assist_update_settings(DEVICE_SCOPE, json!({ "autoLabels": true })).await.unwrap();
    engine.inner.queue_auto_labels("acc", std::slice::from_ref(&first));
    assert_eq!(told(&mut events), 1);
    let thread = engine.inner.store.messages_by_ids(std::slice::from_ref(&first)).unwrap().remove(0).thread_id;
    assert_eq!(
        engine.assist_label_activity().unwrap()["pending"],
        json!([{ "messageId": first, "threadId": thread, "accountId": "acc", "state": "waiting" }])
    );

    // Only inbox mail the mailbox didn't send itself, of the first 20 of the batch.
    let own = add_mail(&engine, 2, "Mini <MINI@example.org>", "An mich", "x", &[], None);
    let filed = mail_in(&engine, "acc", FolderRole::Archive, 3);
    let mut batch = vec![own.clone(), filed.clone()];
    batch.extend((10..29).map(|uid| arrive(&engine, uid)));
    engine.inner.queue_auto_labels("acc", &batch);
    let pending = states(&engine);
    assert_eq!(pending.len(), 19, "the first and 18 of the batch");
    for id in [&own, &filed, &batch[20]] {
        assert!(!pending.contains_key(id));
    }
    assert!(pending.values().all(|state| state == "waiting"));
    assert_eq!(told(&mut events), 1, "one event for the batch");

    // The job ends before it reaches any mail: none of its mails stays pending.
    engine.assist_update_settings(DEVICE_SCOPE, json!({ "autoLabels": false })).await.unwrap();
    engine.auto_label("acc", batch).await;
    assert_eq!(states(&engine), expected(&[(&first, "waiting")]));
    assert_eq!(told(&mut events), 1);
    engine.auto_label("acc", vec![first]).await;
    assert_eq!(states(&engine), expected(&[]));

    // A model switched on but none there, nothing without it: each mail leaves as it is noted.
    engine.assist_update_settings(DEVICE_SCOPE, json!({ "autoLabels": true })).await.unwrap();
    let batch = vec![arrive(&engine, 40), arrive(&engine, 41)];
    told(&mut events);
    engine.inner.queue_auto_labels("acc", &batch);
    engine.auto_label("acc", batch).await;
    assert_eq!(states(&engine), expected(&[]));
    assert_eq!(told(&mut events), 3, "waiting, then one per mail");
}

#[tokio::test]
async fn a_mail_works_while_it_is_labelled_and_leaves_once_its_pass_is_written() {
    let (_dir, engine, first) = engine_with_mail();
    engine.inner.store.unlink_for_tests(&first);
    let mut model = held_model(&engine).await;
    let (one, two) = (arrive(&engine, 2), arrive(&engine, 3));
    let own = add_mail(&engine, 4, "Mini <mini@example.org>", "An mich", "x", &[], None);
    let batch = vec![one.clone(), own, two.clone()];
    engine.inner.queue_auto_labels("acc", &batch);
    assert_eq!(states(&engine), expected(&[(&one, "waiting"), (&two, "waiting")]));
    let mut events = engine.subscribe();

    let job = start_job(&engine, "acc", batch);

    let release = next_request(&mut model).await;
    assert_eq!(states(&engine), expected(&[(&one, "working"), (&two, "waiting")]));
    assert!(listed(&engine, "labelled").is_empty());
    assert_eq!(told(&mut events), 1);
    release.send(()).unwrap();

    let release = next_request(&mut model).await;
    assert_eq!(states(&engine), expected(&[(&two, "working")]));
    assert_eq!(listed_mails(&engine, "labelled"), std::slice::from_ref(&one));
    assert_eq!(told(&mut events), 2, "one left, the next started");
    release.send(()).unwrap();

    job.await.unwrap();
    assert_eq!(states(&engine), expected(&[]));
    assert_eq!(listed_mails(&engine, "labelled"), [two, one], "of the same second the later one first");
    assert_eq!(told(&mut events), 1);
}

#[tokio::test]
async fn a_jmap_mailbox_waits_only_once_this_device_labels_it() {
    // Its server has an assistant of its own: never pending here.
    let (_dir, engine, _, _) = engine_with_uwumail(true, server_answers).await;
    let mail = mail_in(&engine, "uwu", FolderRole::Inbox, 1);
    let mut events = engine.subscribe();
    engine.inner.queue_auto_labels("uwu", std::slice::from_ref(&mail));
    assert_eq!(states(&engine), expected(&[]));
    engine.auto_label("uwu", vec![mail]).await;
    assert_eq!(told(&mut events), 0);

    // Without one this device labels it, which only the job finds out.
    let session = json!({
        "capabilities": { crate::jmap::CORE: {}, crate::jmap::MAIL: {} },
        "accounts": { "a1": { "name": "mini@plain.example", "accountCapabilities": {} } },
        "primaryAccounts": { crate::jmap::MAIL: "a1" },
        "username": "mini@plain.example",
        "apiUrl": "/api",
        "downloadUrl": "/download/{accountId}/{blobId}/{name}?type={type}",
        "uploadUrl": "/upload/{accountId}/",
        "state": "s1"
    });
    let echo = json!({ "methodResponses": [["Core/echo", { "ping": true }, "0"]], "sessionState": "s1" });
    let (url, mut server) = held_server(session, echo).await;
    let plain = AccountRecord {
        id: "plain".into(),
        email: "mini@plain.example".into(),
        protocol: Protocol::Jmap,
        jmap_url: Some(url),
        ..engine.inner.store.account("acc").unwrap()
    };
    engine.inner.store.insert_account(&plain).unwrap();
    engine.inner.secrets.set("plain", &Secret::Password { password: "geheim".into() }).unwrap(); // gitleaks:allow
    let mut model = held_model(&engine).await;
    let one = mail_in(&engine, "plain", FolderRole::Inbox, 2);
    let two = mail_in(&engine, "plain", FolderRole::Inbox, 3);
    let batch = vec![one.clone(), two.clone()];
    engine.inner.queue_auto_labels("plain", &batch);
    assert_eq!(states(&engine), expected(&[]), "not before the server was asked");

    let job = start_job(&engine, "plain", batch);

    // The session, then the echo of the sign-in.
    for _ in 0..2 {
        let release = next_request(&mut server).await;
        assert_eq!(states(&engine), expected(&[]));
        release.send(()).unwrap();
    }
    let release = next_request(&mut model).await;
    assert_eq!(states(&engine), expected(&[(&one, "working"), (&two, "waiting")]));
    release.send(()).unwrap();
    next_request(&mut model).await.send(()).unwrap();
    job.await.unwrap();
    assert_eq!(states(&engine), expected(&[]));
}

/// A pass over `message_id` at `created_at`.
fn pass(id: &str, message_id: &str, created_at: i64, outcome: &str, skipped: Option<&str>) -> LabelRunRecord {
    LabelRunRecord {
        id: id.into(),
        account_id: "acc".into(),
        message_id: message_id.into(),
        created_at,
        trigger: "new".into(),
        outcome: outcome.into(),
        via: None,
        provider_name: None,
        model: None,
        skipped: skipped.map(String::from),
        error: (outcome == "failed").then(|| "providerFailed".into()),
        labels: Vec::new(),
    }
}

#[tokio::test]
async fn the_activity_lists_the_failures_that_still_stand_and_the_passes_with_labels() {
    let (_dir, engine, mail) = engine_with_mail();
    let now = now_secs();
    let week = 7 * 86_400;
    let write = |run: LabelRunRecord| engine.inner.store.insert_label_run(&run).unwrap();

    write(pass("too-old", "m-old", now - week - 60, "failed", None));
    write(pass("this-week", "m-week", now - week + 60, "failed", None));
    // A later pass that settled the mail takes the failure away.
    write(pass("f1", "m-labelled", now - 900, "failed", None));
    write(pass("labelled-after", "m-labelled", now - 800, "labelled", None));
    write(pass("f2", "m-checked", now - 700, "failed", None));
    write(pass("c", "m-checked", now - 690, "checked", None));
    write(pass("f3", "m-none", now - 680, "failed", None));
    write(pass("n", "m-none", now - 670, "none", None));
    // One that set nothing because no model was asked does not.
    write(pass("still-skipped", "m-skipped", now - 600, "failed", None));
    write(pass("s", "m-skipped", now - 590, "none", Some("afterError")));
    // Only the latest failure of a mail.
    write(pass("first-try", "m-twice", now - 500, "failed", None));
    write(pass("second-try", "m-twice", now - 490, "failed", None));
    // In the same second the pass written later counts.
    write(pass("f4", "m-fixed", now - 400, "failed", None));
    write(pass("fixed", "m-fixed", now - 400, "labelled", None));
    write(pass("worked", "m-broke", now - 300, "labelled", None));
    write(pass("broke", "m-broke", now - 300, "failed", None));
    // An earlier success does not.
    write(pass("early", &mail, now - 1000, "labelled", None));
    write(pass("late", &mail, now - 200, "failed", None));

    assert_eq!(listed(&engine, "failed"), ["late", "broke", "second-try", "still-skipped", "this-week"]);
    assert_eq!(listed(&engine, "labelled"), ["worked", "fixed", "labelled-after", "early"]);

    // Both in the shape of the journal, with the labels' log read now.
    let entry = LabelLogRecord {
        id: "l1".into(),
        account_id: "acc".into(),
        message_id: mail.clone(),
        label_id: "g1".into(),
        name: "Verein".into(),
        keyword: "verein".into(),
        reason: "Begruendung-Kiwi".into(),
        source: "rule".into(),
        code: "rule".into(),
        params: "{}".into(),
        provider_name: None,
        model: None,
        created_at: now - 100,
        undone: true,
    };
    engine.inner.store.insert_label_log(&entry).unwrap();
    assert_eq!(listed(&engine, "labelled").len(), 4, "an entry of the label log alone is no pass");
    let label = LabelRunLabel {
        log_id: Some("l1".into()),
        id: "g1".into(),
        name: Some("Verein".into()),
        source: Some("rule".into()),
    };
    write(LabelRunRecord { labels: vec![label], ..pass("named", &mail, now - 100, "labelled", None) });
    let activity = engine.assist_label_activity().unwrap();
    assert_eq!(activity["labelled"][0]["labels"][0]["undone"], true);
    assert_eq!(activity["labelled"][0]["subject"], "Sommerfest");
    assert!(!activity.to_string().contains("Begruendung-Kiwi"), "no reason of a label");
    let journal = engine.assist_label_runs(None, None, false).unwrap();
    for list in ["failed", "labelled"] {
        for shown in activity[list].as_array().unwrap() {
            assert!(journal["entries"].as_array().unwrap().contains(shown), "{shown}");
        }
    }
}

#[tokio::test]
async fn the_activity_names_200_passes_of_each_kind_at_most() {
    let (_dir, engine, _) = engine_with_mail();
    let now = now_secs();
    for n in 0..201 {
        for outcome in ["failed", "labelled"] {
            let id = format!("{outcome}-{n}");
            let run = pass(&id, &id, now - 1000 + n, outcome, None);
            engine.inner.store.insert_label_run(&run).unwrap();
        }
    }
    for list in ["failed", "labelled"] {
        let ids = listed(&engine, list);
        assert_eq!(ids.len(), 200);
        assert_eq!((ids[0].as_str(), ids[199].as_str()), (&*format!("{list}-200"), &*format!("{list}-1")));
    }
}

#[tokio::test]
async fn a_pass_asked_for_by_hand_tells_the_page_and_is_never_pending() {
    let (_dir, engine, first) = engine_with_mail();
    engine.inner.store.unlink_for_tests(&first);
    let rules = json!({ "match": "any", "conditions": [{ "field": "subject", "value": "sommerfest" }] });
    engine.assist_create_label(DEVICE_SCOPE, json!({ "name": "Feiern", "rules": rules }), None).await.unwrap();
    let mut events = engine.subscribe();

    engine.assist_apply_labels(std::slice::from_ref(&first)).await.unwrap();

    assert_eq!(told(&mut events), 1);
    assert_eq!(states(&engine), expected(&[]));
    assert_eq!(listed_mails(&engine, "labelled"), [first]);
}

#[test]
fn the_event_of_the_labelling_has_its_own_name() {
    let event = EngineEvent::LabelingChanged {};
    assert_eq!(event.name(), "labeling:changed");
    assert_eq!(serde_json::to_string(&event).unwrap(), r#"{"type":"labeling:changed"}"#);
}
