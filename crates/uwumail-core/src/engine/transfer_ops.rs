//! Collecting what a QR transfer takes from this device and sealing it (see `crate::transfer`).
//!
//! Not collected: mail, AI keys, Microsoft and Google sign-ins, shared mailboxes and aliases the
//! mail server manages. What doesn't pass the checks of the format stays behind and is named,
//! instead of failing the whole transfer. Nothing here is logged.

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use super::*;
use crate::transfer::{self, Password, SealedTransfer, TransferAccount, TransferAlias, TransferError, TransferPayload};

/// What the person chose to take along; mailboxes and settings always go.
#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TransferChoice {
    pub passwords: bool,
    /// Off when everything together is too much for QR codes.
    pub signatures: bool,
}

/// What a [`TransferNote`] is about.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum TransferItem {
    Account,
    Password,
    Alias,
    Signature,
}

/// Something that stays on this device, to be named to the person.
#[derive(Clone, PartialEq, Eq, Serialize)]
pub struct TransferNote {
    pub item: TransferItem,
    /// The mailbox's address (for it and its password), the alias or the signature's name.
    pub name: String,
    /// `shared`, `duplicate`, `limit`, `unencrypted` (the password of a mailbox with an
    /// unencrypted server), `unavailable` (the password couldn't be read), or what the format
    /// doesn't accept: `email`, `name`, `username`, `alias`, `password`, `server`, `jmapUrl`,
    /// `auth`, `signature`.
    pub reason: &'static str,
}

/// Without the name: nothing that is transferred belongs in a log.
impl std::fmt::Debug for TransferNote {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("TransferNote").field("item", &self.item).field("reason", &self.reason).finish_non_exhaustive()
    }
}

/// The QR codes to show, and what isn't in them.
#[derive(Debug)]
pub struct TransferExport {
    pub sealed: SealedTransfer,
    pub notes: Vec<TransferNote>,
}

/// Why a transfer failed. It reaches the app as the [`TransferError`] with its `kind`, to be
/// translated, or as any other engine error with its `code`.
#[derive(Debug, Clone, Serialize, thiserror::Error)]
#[serde(untagged)]
pub enum TransferFailure {
    #[error(transparent)]
    Transfer(#[from] TransferError),
    #[error(transparent)]
    Engine(#[from] Error),
}

fn note(item: TransferItem, name: &str, reason: &'static str) -> TransferNote {
    TransferNote { item, name: name.to_string(), reason }
}

impl Engine {
    /// Collects the mailboxes, signatures and settings of this device and seals them under a new
    /// one-time code. `settings` are the app's settings as it keeps them; which of them travel is
    /// decided by [`transfer::TRANSFERABLE_SETTINGS`].
    pub async fn export_transfer(
        &self,
        choice: TransferChoice,
        settings: Map<String, Value>,
    ) -> Result<TransferExport, TransferFailure> {
        let engine = self.clone();
        // The keychain and the key derivation both block.
        tokio::task::spawn_blocking(move || -> Result<TransferExport, TransferFailure> {
            let (payload, notes) = engine.transfer_contents(choice, settings)?;
            Ok(TransferExport { sealed: transfer::seal(&payload)?, notes })
        })
        .await
        .map_err(|_| Error::internal("The transfer couldn't be prepared."))?
    }

    /// What would travel, and what stays behind.
    fn transfer_contents(
        &self,
        choice: TransferChoice,
        settings: Map<String, Value>,
    ) -> Result<(TransferPayload, Vec<TransferNote>)> {
        let records = self.inner.store.accounts()?;
        let links = self.inner.store.account_links()?;
        let identities = self.inner.store.identities()?;
        // The app names business mailboxes by their local id; each carries that itself.
        let business: HashSet<String> = settings
            .get("businessAccounts")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
            .map(String::from)
            .collect();

        let mut notes = Vec::new();
        let mut accounts: Vec<TransferAccount> = Vec::new();
        let mut addresses = HashSet::new();
        for record in records {
            // A shared mailbox comes with its account's sign-in or from the mail server.
            let shared = links.get(&record.id).is_some_and(|link| {
                link.jmap_account_id.is_some()
                    || link.parent_id.as_ref().is_some_and(|parent| links.contains_key(parent))
            });
            if shared {
                notes.push(note(TransferItem::Account, &record.email, "shared"));
                continue;
            }
            if accounts.len() == transfer::MAX_ACCOUNTS {
                notes.push(note(TransferItem::Account, &record.email, "limit"));
                continue;
            }
            match self.transfer_account(&record, &identities, choice.passwords) {
                Ok((mut account, left_out)) => {
                    // The format compares addresses this way and refuses everything otherwise.
                    if !addresses.insert(account.email.to_lowercase()) {
                        notes.push(note(TransferItem::Account, &record.email, "duplicate"));
                        continue;
                    }
                    account.business = business.contains(&record.id);
                    notes.extend(left_out);
                    accounts.push(account);
                }
                Err(reason) => notes.push(note(TransferItem::Account, &record.email, reason)),
            }
        }

        let mut signatures = Vec::new();
        if choice.signatures {
            for mut signature in self.inner.store.signatures()? {
                signature.name = transfer::tidy_name(&signature.name);
                if !transfer::check_signature(&signature) {
                    notes.push(note(TransferItem::Signature, &signature.name, "signature"));
                } else if signatures.len() == transfer::MAX_SIGNATURES {
                    notes.push(note(TransferItem::Signature, &signature.name, "limit"));
                } else {
                    signatures.push(signature);
                }
            }
        }
        // Sealing drops the settings that don't travel.
        Ok((TransferPayload { accounts, signatures, settings }, notes))
    }

    /// One mailbox as it travels, with what of it stays behind; or why all of it stays.
    fn transfer_account(
        &self,
        record: &AccountRecord,
        identities: &[Identity],
        with_password: bool,
    ) -> Result<(TransferAccount, Vec<TransferNote>), &'static str> {
        let mut notes = Vec::new();
        let mut aliases = Vec::new();
        for identity in identities.iter().filter(|i| i.account_id == record.id && !i.from_server) {
            let alias = TransferAlias { email: identity.email.clone(), name: transfer::tidy_name(&identity.name) };
            if !transfer::check_alias(&alias) {
                notes.push(note(TransferItem::Alias, &alias.email, "alias"));
            } else if aliases.len() == transfer::MAX_ALIASES {
                notes.push(note(TransferItem::Alias, &alias.email, "limit"));
            } else {
                aliases.push(alias);
            }
        }
        let mut password = None;
        if with_password && record.auth == AuthKind::Password {
            let unencrypted = [&record.imap, &record.smtp]
                .iter()
                .any(|server| !server.host.is_empty() && server.security == Security::None);
            if unencrypted {
                notes.push(note(TransferItem::Password, &record.email, "unencrypted"));
            } else if let Ok(Secret::Password { password: saved }) = self.inner.secrets.get(&record.id) {
                password = Some(Password::new(saved));
            } else {
                // The keychain's own message is dropped.
                notes.push(note(TransferItem::Password, &record.email, "unavailable"));
            }
        }
        // Only an address the password may go to, and only over https; a mailbox that works over
        // JMAP without one is refused by the check below.
        let jmap_url =
            trusted_jmap_url(record).filter(|_| record.auth == AuthKind::Password).and_then(transfer::https_url);
        let mut account = TransferAccount {
            name: transfer::tidy_name(&record.name),
            email: record.email.clone(),
            display_name: transfer::tidy_name(&record.display_name),
            color: record.color,
            auth: record.auth,
            protocol: record.protocol,
            username: record.username.clone(),
            imap: record.imap.clone(),
            smtp: record.smtp.clone(),
            jmap_url,
            password,
            aliases,
            business: false,
        };
        transfer::check_account(&mut account)?;
        Ok((account, notes))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::secrets::MemorySecrets;
    use crate::transfer::{FrameCollector, TransferCode};
    use serde_json::json;

    const ALL: TransferChoice = TransferChoice { passwords: true, signatures: true };

    fn engine() -> (tempfile::TempDir, Engine, Arc<MemorySecrets>) {
        let dir = tempfile::tempdir().unwrap();
        let secrets = Arc::new(MemorySecrets::default());
        let engine = Engine::new(EngineOptions {
            data_dir: dir.path().to_path_buf(),
            secrets: secrets.clone(),
            open_url: Arc::new(|_| {}),
            recognizer: None,
        })
        .unwrap();
        // Nothing here may reach a server.
        engine.inner.background_sync.store(false, Ordering::Relaxed);
        (dir, engine, secrets)
    }

    fn record(id: &str, email: &str) -> AccountRecord {
        AccountRecord {
            id: id.into(),
            name: format!("Name {id}"),
            email: email.into(),
            display_name: "Miku".into(),
            color: AccountColor::Sky,
            auth: AuthKind::Password,
            username: email.into(),
            imap: ServerSettings { host: "imap.example.org".into(), port: 993, security: Security::Tls },
            smtp: ServerSettings { host: "smtp.example.org".into(), port: 587, security: Security::Starttls },
            protocol: Protocol::Imap,
            jmap_url: None,
        }
    }

    /// Saves a mailbox with the password `secret-<id>`.
    fn add(engine: &Engine, secrets: &MemorySecrets, record: AccountRecord) {
        engine.inner.store.insert_account(&record).unwrap();
        secrets.set(&record.id, &Secret::Password { password: format!("secret-{}", record.id) }).unwrap();
    }

    fn signature(id: &str, name: &str) -> Signature {
        Signature {
            id: id.into(),
            email: "*".into(),
            name: name.into(),
            html: "<p>Miku</p>".into(),
            for_new: false,
            for_replies: false,
        }
    }

    fn contents(engine: &Engine, choice: TransferChoice) -> (TransferPayload, Vec<TransferNote>) {
        engine.transfer_contents(choice, Map::new()).unwrap()
    }

    fn noted(notes: &[TransferNote]) -> Vec<(TransferItem, &str, &str)> {
        notes.iter().map(|n| (n.item, n.name.as_str(), n.reason)).collect()
    }

    fn addresses(payload: &TransferPayload) -> Vec<&str> {
        payload.accounts.iter().map(|a| a.email.as_str()).collect()
    }

    fn password(account: &TransferAccount) -> Option<&str> {
        account.password.as_ref().map(Password::expose)
    }

    #[tokio::test]
    async fn the_exported_codes_open_with_what_this_device_has() {
        let (_dir, engine, secrets) = engine();
        add(&engine, &secrets, record("one", "miku@example.org"));
        add(&engine, &secrets, record("two", "work@example.org"));
        let store = &engine.inner.store;
        store.insert_identity("one", "alias@example.org", "Alias").unwrap();
        let from_server = ("s1".to_string(), "server@example.org".to_string(), "Server".to_string());
        store.replace_server_identities("one", &[from_server]).unwrap();
        store.save_signature(&signature("sig-1", "Kurz")).unwrap();
        let settings = json!({ "theme": "dark", "templates": {}, "appLock": true, "businessAccounts": ["two"] });

        let export = engine.export_transfer(ALL, settings.as_object().unwrap().clone()).await.unwrap();
        assert_eq!(noted(&export.notes), []);
        let mut collector = FrameCollector::default();
        for frame in &export.sealed.frames {
            collector.add(frame).unwrap();
        }
        let code = TransferCode::parse(&export.sealed.code.display()).unwrap();
        let opened = collector.open(&code).unwrap();

        assert_eq!(addresses(&opened), ["miku@example.org", "work@example.org"]);
        let one = &opened.accounts[0];
        assert_eq!((one.name.as_str(), one.display_name.as_str()), ("Name one", "Miku"));
        assert_eq!((one.imap.host.as_str(), one.smtp.port), ("imap.example.org", 587));
        assert_eq!(password(one), Some("secret-one"));
        let aliases: Vec<&str> = one.aliases.iter().map(|a| a.email.as_str()).collect();
        assert_eq!(aliases, ["alias@example.org"]);
        assert_eq!((one.business, opened.accounts[1].business), (false, true));
        assert_eq!(opened.signatures.len(), 1);
        let kept: Vec<&str> = opened.settings.keys().map(String::as_str).collect();
        assert_eq!(kept, ["templates", "theme"]);
    }

    #[tokio::test]
    async fn sign_ins_stay_and_shared_mailboxes_are_left_out() {
        let (_dir, engine, secrets) = engine();
        let mut microsoft = record("ms", "person@contoso.example");
        microsoft.auth = AuthKind::Microsoft;
        microsoft.imap = ServerSettings { host: "outlook.office365.com".into(), port: 993, security: Security::Tls };
        microsoft.smtp = ServerSettings { host: "smtp.office365.com".into(), port: 587, security: Security::Starttls };
        engine.inner.store.insert_account(&microsoft).unwrap();
        secrets.set("ms", &Secret::oauth("refresh-ms", None)).unwrap();
        for (id, email) in [("child", "team@contoso.example"), ("share", "share@example.org")] {
            add(&engine, &secrets, record(id, email));
        }
        engine.inner.store.set_account_parent("child", Some("ms")).unwrap();
        engine.inner.store.set_jmap_share("share", "a1", false).unwrap();
        // A parent that no longer exists: the mailbox is an ordinary one.
        add(&engine, &secrets, record("orphan", "orphan@example.org"));
        engine.inner.store.set_account_parent("orphan", Some("gone")).unwrap();

        let (payload, notes) = contents(&engine, ALL);
        let mut carried = addresses(&payload);
        carried.sort_unstable();
        assert_eq!(carried, ["orphan@example.org", "person@contoso.example"]);
        let signed_in = payload.accounts.iter().find(|a| a.auth == AuthKind::Microsoft).unwrap();
        assert_eq!(password(signed_in), None);
        let mut left = noted(&notes);
        left.sort_unstable_by_key(|n| n.1);
        assert_eq!(
            left,
            [
                (TransferItem::Account, "share@example.org", "shared"),
                (TransferItem::Account, "team@contoso.example", "shared"),
            ]
        );
        let json = serde_json::to_string(&payload).unwrap();
        assert!(!json.contains("refresh-ms") && !json.contains("secret-child"), "a secret travelled");
    }

    #[tokio::test]
    async fn passwords_travel_only_when_chosen_and_never_towards_an_unencrypted_server() {
        let (_dir, engine, secrets) = engine();
        add(&engine, &secrets, record("good", "good@example.org"));
        let mut open = record("open", "open@example.org");
        open.smtp.security = Security::None;
        add(&engine, &secrets, open);
        engine.inner.store.insert_account(&record("lost", "lost@example.org")).unwrap();

        let (payload, notes) = contents(&engine, ALL);
        assert_eq!(payload.accounts.len(), 3);
        let by_address = |email: &str| payload.accounts.iter().find(|a| a.email == email).unwrap();
        assert_eq!(password(by_address("good@example.org")), Some("secret-good"));
        assert_eq!(password(by_address("open@example.org")), None);
        assert_eq!(password(by_address("lost@example.org")), None);
        let mut left = noted(&notes);
        left.sort_unstable_by_key(|n| n.1);
        assert_eq!(
            left,
            [
                (TransferItem::Password, "lost@example.org", "unavailable"),
                (TransferItem::Password, "open@example.org", "unencrypted"),
            ]
        );

        let (payload, notes) = contents(&engine, TransferChoice { passwords: false, signatures: true });
        assert!(payload.accounts.iter().all(|a| a.password.is_none()));
        assert_eq!(noted(&notes), []);
    }

    #[tokio::test]
    async fn jmap_addresses_travel_over_https_only() {
        let (_dir, engine, secrets) = engine();
        for (id, protocol, url) in [
            ("a", Protocol::Jmap, "https://mail.example.org/jmap"),
            ("b", Protocol::Jmap, "http://mail.example.org/jmap"),
            ("c", Protocol::Imap, "https://mail.example.org/jmap"),
            ("d", Protocol::Imap, "http://mail.example.org/jmap"),
            // Not on the mail servers' site: never used, so it doesn't travel.
            ("e", Protocol::Imap, "https://elsewhere.example.net/jmap"),
        ] {
            let mut account = record(id, &format!("{id}@example.org"));
            account.protocol = protocol;
            account.jmap_url = Some(url.into());
            add(&engine, &secrets, account);
        }

        let (payload, notes) = contents(&engine, ALL);
        let mut urls: Vec<(&str, Option<&str>)> =
            payload.accounts.iter().map(|a| (a.email.as_str(), a.jmap_url.as_deref())).collect();
        urls.sort_unstable();
        let https = Some("https://mail.example.org/jmap");
        assert_eq!(
            urls,
            [("a@example.org", https), ("c@example.org", https), ("d@example.org", None), ("e@example.org", None)]
        );
        assert_eq!(noted(&notes), [(TransferItem::Account, "b@example.org", "jmapUrl")]);
    }

    #[tokio::test]
    async fn names_are_tidied_and_unfit_entries_stay_behind_by_themselves() {
        let (_dir, engine, secrets) = engine();
        let mut long = record("long", "long@example.org");
        // Three bytes each: byte 320 is inside a character.
        long.name = "\u{20ac}".repeat(200);
        long.display_name = "Mi\u{202e}ku\u{2066}\u{2028}".into();
        add(&engine, &secrets, long);
        add(&engine, &secrets, record("bad", "miku@localhost"));
        let store = &engine.inner.store;
        store.insert_identity("long", "alias@example.org", &"\u{20ac}".repeat(200)).unwrap();
        store.insert_identity("long", "nobody", "Nobody").unwrap();
        // An unfit mailbox takes its alias with it, without a note of its own.
        store.insert_identity("bad", "nobody", "Nobody").unwrap();
        store.save_signature(&signature("sig-1", "Ku\u{202e}rz")).unwrap();
        store.save_signature(&signature("sig-2", "two\nlines")).unwrap();

        let (payload, notes) = contents(&engine, ALL);
        assert_eq!(addresses(&payload), ["long@example.org"]);
        let account = &payload.accounts[0];
        assert_eq!(account.name, "\u{20ac}".repeat(106));
        assert_eq!(account.display_name, "Miku");
        assert_eq!(account.aliases.len(), 1);
        assert_eq!(account.aliases[0].name, "\u{20ac}".repeat(106));
        assert_eq!(payload.signatures.len(), 1);
        assert_eq!(payload.signatures[0].name, "Kurz");
        assert_eq!(
            noted(&notes),
            [
                (TransferItem::Alias, "nobody", "alias"),
                (TransferItem::Account, "miku@localhost", "email"),
                (TransferItem::Signature, "two\nlines", "signature"),
            ]
        );
        transfer::seal(&payload).unwrap();
    }

    #[tokio::test]
    async fn what_is_over_a_limit_or_twice_stays_behind() {
        let (_dir, engine, secrets) = engine();
        // Only ASCII case counts as the same address when a mailbox is added.
        add(&engine, &secrets, record("twice-1", "m\u{fc}ller@example.org"));
        add(&engine, &secrets, record("twice-2", "M\u{dc}LLER@example.org"));
        for n in 0..transfer::MAX_ACCOUNTS {
            add(&engine, &secrets, record(&format!("n{n}"), &format!("n{n}@example.org")));
        }
        let store = &engine.inner.store;
        for n in 0..=transfer::MAX_ALIASES {
            store.insert_identity("twice-1", &format!("alias{n}@example.org"), "").unwrap();
        }
        for n in 0..=transfer::MAX_SIGNATURES {
            store.save_signature(&signature(&format!("sig-{n}"), "S")).unwrap();
        }

        let (payload, notes) = contents(&engine, ALL);
        assert_eq!(payload.accounts.len(), transfer::MAX_ACCOUNTS);
        assert_eq!(payload.signatures.len(), transfer::MAX_SIGNATURES);
        let with_aliases: usize = payload.accounts.iter().map(|a| a.aliases.len()).sum();
        assert_eq!(with_aliases, transfer::MAX_ALIASES);
        let count = |item, reason| notes.iter().filter(|n| n.item == item && n.reason == reason).count();
        assert_eq!(count(TransferItem::Account, "duplicate"), 1);
        assert_eq!(count(TransferItem::Account, "limit"), 1);
        assert_eq!(count(TransferItem::Alias, "limit"), 1);
        assert_eq!(count(TransferItem::Signature, "limit"), 1);
        assert_eq!(notes.len(), 4);
        transfer::seal(&payload).unwrap();
    }

    #[tokio::test]
    async fn too_much_is_reported_by_kind_and_signatures_can_stay() {
        let (_dir, engine, secrets) = engine();
        add(&engine, &secrets, record("one", "miku@example.org"));
        let mut big = signature("sig-1", "Big");
        big.html = "x".repeat(600 * 1024);
        engine.inner.store.save_signature(&big).unwrap();

        let failure = engine.export_transfer(ALL, Map::new()).await.unwrap_err();
        assert!(matches!(failure, TransferFailure::Transfer(TransferError::TooBig)), "{failure:?}");
        assert_eq!(serde_json::to_value(&failure).unwrap(), json!({ "kind": "tooBig" }));
        let engine_failure = TransferFailure::from(Error::internal("x"));
        assert_eq!(serde_json::to_value(&engine_failure).unwrap()["code"], json!("internal"));

        let without = TransferChoice { passwords: true, signatures: false };
        let export = engine.export_transfer(without, Map::new()).await.unwrap();
        assert_eq!(export.notes.len(), 0);
    }

    #[test]
    fn debug_output_names_nothing() {
        let shown = format!("{:?}", note(TransferItem::Account, "miku@example.org", "email"));
        assert!(!shown.contains("miku"), "{shown}");
    }
}
