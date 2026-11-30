//! Reading the journal of the labels (`assist_label_runs`), and the thread ids in a server's label
//! log.

use super::*;
use crate::model::{FolderRole, MessageFlags};
use crate::store::FolderInfo;

/// A pass over `message_id` in the test's mailbox, with no label.
fn pass(id: &str, message_id: &str, created_at: i64, outcome: &str) -> LabelRunRecord {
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
        skipped: None,
        error: None,
        labels: Vec::new(),
    }
}

/// An entry of the label log about `message_id`: a rule's label.
fn log_entry(id: &str, message_id: &str, created_at: i64) -> LabelLogRecord {
    LabelLogRecord {
        id: id.into(),
        account_id: "acc".into(),
        message_id: message_id.into(),
        label_id: "g1".into(),
        name: "Verein".into(),
        keyword: "verein".into(),
        reason: "Begruendung-Kiwi".into(),
        source: "rule".into(),
        code: "rule".into(),
        params: "{}".into(),
        provider_name: None,
        model: None,
        created_at,
        undone: false,
    }
}

fn write_pass(engine: &Engine, run: &LabelRunRecord) {
    engine.inner.store.insert_label_run(run).unwrap();
}

fn write_log(engine: &Engine, entry: &LabelLogRecord) {
    engine.inner.store.insert_label_log(entry).unwrap();
}

fn page(engine: &Engine, limit: Option<u32>, before: Option<&str>, failed_only: bool) -> Value {
    engine.assist_label_runs(limit, before, failed_only).unwrap()
}

fn ids(page: &Value) -> Vec<String> {
    page["entries"].as_array().unwrap().iter().map(|entry| entry["id"].as_str().unwrap().to_string()).collect()
}

/// Every page after the other: the ids of each.
fn pages(engine: &Engine, limit: u32, failed_only: bool) -> Vec<Vec<String>> {
    let mut all = Vec::new();
    let mut before: Option<String> = None;
    loop {
        let answer = page(engine, Some(limit), before.as_deref(), failed_only);
        all.push(ids(&answer));
        before = answer["next"].as_str().map(String::from);
        if before.is_none() {
            return all;
        }
        assert!(all.len() < 100, "the pages never end");
    }
}

#[tokio::test]
async fn the_journal_lists_passes_and_the_log_entries_no_pass_names_newest_first() {
    let (_dir, engine, mail) = engine_with_mail();
    let thread = engine.inner.store.messages_by_ids(std::slice::from_ref(&mail)).unwrap().remove(0).thread_id;
    assert_eq!(page(&engine, None, None, false), json!({ "entries": [], "next": null }));

    // Set before the journal began.
    write_log(&engine, &log_entry("l-old", &mail, 100));
    // The mail of this pass is gone.
    let gone = LabelRunRecord { error: Some("providerFailed".into()), ..pass("r-gone", "gone", 200, "failed") };
    write_pass(&engine, &gone);
    // A pass and the entry of the label log it names.
    let named = LabelLogRecord {
        name: "Rechnungen".into(),
        source: "ai".into(),
        provider_name: Some("Mistral".into()),
        model: Some("mistral-small-latest".into()),
        ..log_entry("l-new", &mail, 300)
    };
    write_log(&engine, &named);
    let labelled = LabelRunRecord {
        via: Some("device".into()),
        provider_name: Some("Mistral".into()),
        model: Some("mistral-small-latest".into()),
        labels: vec![
            LabelRunLabel {
                log_id: Some("l-new".into()),
                id: "g1".into(),
                name: Some("Rechnungen".into()),
                source: Some("ai".into()),
            },
            // Its entry of the label log is gone: nothing to undo it by.
            LabelRunLabel { log_id: Some("l-lost".into()), id: "g2".into(), name: None, source: None },
        ],
        ..pass("r-new", &mail, 300, "labelled")
    };
    write_pass(&engine, &labelled);

    let answer = page(&engine, None, None, false);
    assert_eq!(ids(&answer), ["r-new", "r-gone", "l-old"], "an entry a pass names is not listed again");
    assert_eq!(answer["next"], Value::Null);
    let from = json!({ "name": "Mia", "email": "mia@example.com" });
    assert_eq!(
        answer["entries"][0],
        json!({
            "id": "r-new", "accountId": "acc", "messageId": mail, "threadId": thread, "subject": "Sommerfest",
            "from": from, "createdAt": crate::mime::iso8601(300), "trigger": "new", "outcome": "labelled",
            "via": "device", "providerName": "Mistral", "model": "mistral-small-latest", "skipped": null,
            "error": null,
            "labels": [
                { "logId": "l-new", "id": "g1", "name": "Rechnungen", "source": "ai", "undone": false },
                { "logId": null, "id": "g2", "name": null, "source": null, "undone": false },
            ],
        })
    );
    let removed = &answer["entries"][1];
    assert_eq!((&removed["messageId"], &removed["error"]), (&json!("gone"), &json!("providerFailed")));
    assert_eq!(
        (&removed["threadId"], &removed["subject"], &removed["from"]),
        (&Value::Null, &Value::Null, &Value::Null)
    );
    assert_eq!(
        answer["entries"][2],
        json!({
            "id": "l-old", "accountId": "acc", "messageId": mail, "threadId": thread, "subject": "Sommerfest",
            "from": from, "createdAt": crate::mime::iso8601(100), "trigger": null, "outcome": "labelled",
            "via": null, "providerName": null, "model": null, "skipped": null, "error": null,
            "labels": [{ "logId": "l-old", "id": "g1", "name": "Verein", "source": "rule", "undone": false }],
        })
    );
    assert!(!answer.to_string().contains("Begruendung-Kiwi"), "no reason of a label");
}

#[tokio::test]
async fn the_journal_is_read_page_by_page_with_nothing_lost_or_twice() {
    let (_dir, engine, mail) = engine_with_mail();
    write_log(&engine, &log_entry("l0", &mail, 400));
    for n in 1..=3 {
        // All of the same second.
        write_pass(&engine, &pass(&format!("p{n}"), &mail, 500, "none"));
        write_log(&engine, &log_entry(&format!("l{n}"), &mail, 500));
    }
    write_pass(&engine, &pass("p0", &mail, 600, "none"));
    let all = ["p0", "p3", "p2", "p1", "l3", "l2", "l1", "l0"];
    assert_eq!(ids(&page(&engine, None, None, false)), all);
    for limit in 1..=9 {
        let read = pages(&engine, limit, false);
        assert_eq!(read.concat(), all, "limit {limit}");
        assert_eq!(read.len(), all.len().div_ceil(limit as usize), "no empty last page, limit {limit}");
    }
    assert_eq!(ids(&page(&engine, Some(0), None, false)), ["p0"], "at least one");

    // A pass written in between moves nothing on the pages that follow.
    let first = page(&engine, Some(2), None, false);
    write_pass(&engine, &pass("p-late", &mail, 700, "none"));
    let second = page(&engine, Some(2), first["next"].as_str(), false);
    assert_eq!(ids(&second), ["p2", "p1"]);

    for bad in ["", "x", "1.2", "1.2.3.4", "1.2.x", "1..3"] {
        let error = engine.assist_label_runs(None, Some(bad), false).unwrap_err();
        assert_eq!(error.code, ErrorCode::InvalidInput, "{bad}");
    }
}

#[tokio::test]
async fn a_page_of_the_journal_has_100_entries_unless_asked_and_500_at_most() {
    let (_dir, engine, mail) = engine_with_mail();
    for n in 0..501 {
        write_pass(&engine, &pass(&format!("p{n}"), &mail, 1000 + n, "none"));
    }
    assert_eq!(ids(&page(&engine, None, None, false)).len(), 100);
    let most = page(&engine, Some(5000), None, false);
    assert_eq!(ids(&most).len(), 500);
    assert_eq!(ids(&page(&engine, Some(5000), most["next"].as_str(), false)), ["p0"]);
}

#[tokio::test]
async fn only_the_failed_passes_when_asked_for() {
    let (_dir, engine, mail) = engine_with_mail();
    write_log(&engine, &log_entry("l1", &mail, 50));
    write_pass(&engine, &pass("failed-1", &mail, 100, "failed"));
    write_pass(&engine, &pass("none", &mail, 200, "none"));
    // The model failed but a rule was sure: that mail got its label.
    let partly = LabelRunRecord { error: Some("providerFailed".into()), ..pass("partly", &mail, 300, "labelled") };
    write_pass(&engine, &partly);
    write_pass(&engine, &pass("failed-2", &mail, 400, "failed"));
    write_pass(&engine, &pass("checked", &mail, 500, "checked"));
    assert_eq!(ids(&page(&engine, None, None, true)), ["failed-2", "failed-1"]);
    assert_eq!(pages(&engine, 1, true), [["failed-2"], ["failed-1"]]);
    assert_eq!(ids(&page(&engine, None, None, false)).len(), 6);
}

#[tokio::test]
async fn the_journal_shows_a_label_undone_or_deleted_as_such() {
    let (_dir, engine, first) = engine_with_mail();
    engine.inner.store.unlink_for_tests(&first);
    let rules = json!({ "match": "any", "conditions": [{ "field": "subject", "value": "kassenbericht" }] });
    let label =
        engine.assist_create_label(DEVICE_SCOPE, json!({ "name": "Verein", "rules": rules }), None).await.unwrap();
    let mail = add_mail(&engine, 2, "Leni <leni@example.com>", "Kassenbericht", "x", &[], None);
    engine.auto_label("acc", vec![mail.clone()]).await;
    let log_id = engine.inner.store.label_log(Some(std::slice::from_ref(&mail)), 10).unwrap().remove(0).id;
    let entry = || {
        let answer = page(&engine, None, None, false);
        assert_eq!(ids(&answer).len(), 1, "{answer}");
        answer["entries"][0].clone()
    };

    let set = entry();
    assert_eq!(
        (&set["trigger"], &set["outcome"], &set["subject"]),
        (&json!("new"), &json!("labelled"), &json!("Kassenbericht"))
    );
    assert_eq!((&set["labels"][0]["logId"], &set["labels"][0]["undone"]), (&json!(log_id), &json!(false)));

    engine.assist_undo_labels(DEVICE_SCOPE, std::slice::from_ref(&log_id)).await.unwrap();
    let undone = entry();
    assert_eq!((&undone["labels"][0]["logId"], &undone["labels"][0]["undone"]), (&json!(log_id), &json!(true)));

    // A deleted label takes its log along: its name stays, undoing it is gone.
    engine.assist_delete_label(DEVICE_SCOPE, label["id"].as_str().unwrap()).await.unwrap();
    let deleted = entry();
    assert_eq!(
        deleted["labels"],
        json!([{ "logId": null, "id": label["id"], "name": "Verein", "source": "rule", "undone": false }])
    );

    engine.inner.store.delete_messages(std::slice::from_ref(&mail)).unwrap();
    let removed = entry();
    assert_eq!((&removed["subject"], &removed["threadId"]), (&Value::Null, &Value::Null));
}

/// A server whose label log names a mail this app has, and one it doesn't.
fn server_with_a_label_log(method: &str, _arguments: &Value) -> Value {
    if method != "AssistLabel/log" {
        return json!({});
    }
    json!({ "list": [
        { "id": "s1", "emailId": "remote-1", "threadId": "the-servers-thread", "name": "Verein" },
        { "id": "s2", "emailId": "remote-unknown", "name": "Verein" },
    ] })
}

#[tokio::test]
async fn a_servers_label_log_names_the_apps_thread_of_each_mail() {
    let (_dir, engine, _, _) = engine_with_uwumail(true, server_with_a_label_log).await;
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
    let raw = "From: Mia <mia@example.com>\r\nSubject: Verein\r\nMessage-ID: <v@example.com>\r\n\r\nx\r\n";
    let parsed = crate::mime::parse(raw.as_bytes());
    let id = store
        .insert_jmap_message("uwu", &inbox, "remote-1", "blob-1", MessageFlags::default(), 1, None, &parsed)
        .unwrap()
        .unwrap();
    let thread = store.messages_by_ids(std::slice::from_ref(&id)).unwrap().remove(0).thread_id;

    let log = engine.assist_label_log("uwu", None, None).await.unwrap();

    assert_eq!(log, json!([{ "id": "s1", "emailId": id, "threadId": thread, "name": "Verein" }]));
}
