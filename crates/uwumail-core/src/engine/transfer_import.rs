//! Receiving a QR transfer on this device: scanning, preview and import (see `crate::transfer`).
//!
//! The opened content, passwords among it, stays here until it is imported, cancelled, replaced by
//! the next opening or [`OPEN_FOR`] old. The app also cancels when its lock comes up. An import
//! that has begun holds the content itself and goes on. The app gets types without passwords, and
//! says back only the preview's number and which mailboxes to add. An import only adds mailboxes
//! whose address is new here and never touches an existing one. A mailbox without a password isn't
//! saved: the person adds it by signing in. Signatures aren't saved either, the app cleans their
//! HTML first. Nothing here is logged.

use std::time::SystemTime;

use serde::Serialize;
use serde_json::{Map, Value};

use super::*;
use crate::transfer::{FrameCollector, Progress, TransferAccount, TransferAlias, TransferCode, TransferPayload};

/// Characters of a mailbox's or a signature's name, as elsewhere in the engine.
const NAME_CHARS: usize = 100;

/// How long an opened transfer waits for its import before it is forgotten.
const OPEN_FOR: Duration = Duration::from_secs(15 * 60);

/// How often the age of an opened transfer is looked at. One long timer wouldn't do: it stands
/// still while the device sleeps.
const LOOK_EVERY: Duration = if cfg!(test) { Duration::from_millis(10) } else { Duration::from_secs(10) };

/// The transfer being scanned and the one waiting to be imported; at most one of each.
#[derive(Default)]
pub(super) struct Waiting {
    scanned: FrameCollector,
    opened: Option<Opened>,
}

struct Opened {
    /// Tells this preview from every other one.
    number: String,
    payload: TransferPayload,
    /// When it was opened, by the steady clock, which nobody can set back.
    at: Instant,
    /// The same by the wall clock, which also counts the time the device slept.
    wall: SystemTime,
}

impl Opened {
    fn new(number: String, payload: TransferPayload) -> Self {
        Self { number, payload, at: Instant::now(), wall: SystemTime::now() }
    }

    /// Whether it has waited too long by either clock.
    fn expired(&self, now: Instant, wall: SystemTime) -> bool {
        now.saturating_duration_since(self.at) >= OPEN_FOR
            || wall.duration_since(self.wall).is_ok_and(|age| age >= OPEN_FOR)
    }
}

impl Waiting {
    /// Forgets an opened transfer whose time is up.
    fn forget_expired(&mut self) {
        self.opened.take_if(|opened| opened.expired(Instant::now(), SystemTime::now()));
    }
}

/// Forgets the opened transfer `number` once its time is up, also when the app never asks again.
/// Ends when that one is gone: expired, imported, cancelled or replaced.
async fn forget_in_time(waiting: Arc<AsyncMutex<Waiting>>, number: String) {
    loop {
        tokio::time::sleep(LOOK_EVERY).await;
        let mut waiting = waiting.lock().await;
        waiting.forget_expired();
        if waiting.opened.as_ref().is_none_or(|opened| opened.number != number) {
            return;
        }
    }
}

/// What an import will do, or did, with a mailbox of the transfer.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum TransferState {
    /// Preview only: the import will add it, password included.
    New,
    /// Never saved by the import: it came without a password (Microsoft and Google sign-ins always
    /// do). The person adds it by signing in, with the settings the preview shows.
    NeedsSignIn,
    /// A mailbox with this address is on this device already; it stays as it is.
    Exists,
    /// An earlier mailbox of the same transfer has this address.
    Repeated,
    /// Result only: saved, password included.
    Added,
    /// Result only: the password or the mailbox couldn't be saved; nothing of it stayed.
    Failed,
}

/// An alias of a mailbox in the preview.
#[derive(Serialize)]
pub struct TransferAliasPreview {
    pub email: String,
    pub name: String,
    /// Won't be added: a mailbox or alias here has the address, or the transfer has it twice.
    pub skipped: bool,
}

/// A mailbox of an opened transfer as the app shows it: everything but the password.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TransferAccountPreview {
    pub state: TransferState,
    pub name: String,
    pub email: String,
    pub display_name: String,
    pub color: AccountColor,
    pub auth: AuthKind,
    pub protocol: Protocol,
    pub username: String,
    pub imap: ServerSettings,
    pub smtp: ServerSettings,
    pub jmap_url: Option<String>,
    pub has_password: bool,
    /// A server that would get the password isn't on the site of the address, or of a user name
    /// with an "@": the app warns.
    pub other_site: bool,
    /// Added only together with the mailbox.
    pub aliases: Vec<TransferAliasPreview>,
    pub business: bool,
}

/// Everything an opened transfer holds, without its passwords. All of it is untrusted.
#[derive(Serialize)]
pub struct TransferPreview {
    /// To be given back to [`Engine::import_transfer`].
    pub number: String,
    pub accounts: Vec<TransferAccountPreview>,
    /// The app cleans their HTML before showing or saving it.
    pub signatures: Vec<Signature>,
    /// The app checks each value before using it.
    pub settings: Map<String, Value>,
}

/// What became of one chosen mailbox.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TransferImported {
    /// Its position in the preview's accounts.
    pub index: usize,
    pub email: String,
    pub state: TransferState,
    /// The new local id, only when added.
    pub account_id: Option<String>,
    pub business: bool,
    /// Aliases of an added mailbox that weren't added with it.
    pub skipped_aliases: Vec<String>,
}

/// The result of an import.
#[derive(Serialize)]
pub struct TransferImport {
    pub accounts: Vec<TransferImported>,
    /// None of them is saved yet: the app cleans their HTML and saves them one by one. Where a
    /// sender here has the address in another spelling, that spelling is given.
    pub signatures: Vec<Signature>,
}

/// An address as two of them are compared: without case, the domain without a final dot and in its
/// IDNA form (`müller.de` is `xn--mller-kva.de`).
fn address_key(address: &str) -> String {
    let address = address.trim();
    match address.rsplit_once('@') {
        Some((local, domain)) => format!("{}@{}", local.to_lowercase(), domain_key(domain)),
        None => address.to_lowercase(),
    }
}

fn domain_key(domain: &str) -> String {
    let normal = internal_only::normal_domain(domain).unwrap_or_else(|| domain.to_lowercase());
    normal.trim_end_matches('.').to_string()
}

/// For each mailbox of a transfer, whether no earlier one has its address.
fn first_ones(accounts: &[TransferAccount]) -> Vec<bool> {
    let mut seen = HashSet::new();
    accounts.iter().map(|account| seen.insert(address_key(&account.email))).collect()
}

/// For each alias of each mailbox, whether the transfer leaves its address free: no mailbox of the
/// transfer has it, and no alias before.
fn free_aliases(accounts: &[TransferAccount]) -> Vec<Vec<bool>> {
    let mut taken: HashSet<String> = accounts.iter().map(|account| address_key(&account.email)).collect();
    accounts
        .iter()
        .map(|account| account.aliases.iter().map(|alias| taken.insert(address_key(&alias.email))).collect())
        .collect()
}

fn state_of(account: &TransferAccount, first: bool, here: bool) -> TransferState {
    if !first {
        TransferState::Repeated
    } else if here {
        TransferState::Exists
    } else if account.password.is_none() {
        TransferState::NeedsSignIn
    } else {
        TransferState::New
    }
}

/// The mailbox as an import saves it; the preview shows the same.
fn transfer_record(account: &TransferAccount, id: String) -> AccountRecord {
    let name: String = account.name.trim().chars().take(NAME_CHARS).collect();
    let mut record = AccountRecord {
        id,
        name: if name.is_empty() { account.email.clone() } else { name },
        email: account.email.clone(),
        display_name: account.display_name.trim().to_string(),
        color: account.color,
        auth: account.auth,
        username: account.username.trim().to_string(),
        imap: account.imap.clone(),
        smtp: account.smtp.clone(),
        protocol: account.protocol,
        jmap_url: account.jmap_url.clone(),
    };
    // Only an address the password may go to is kept.
    record.jmap_url = trusted_jmap_url(&record).map(String::from);
    record
}

/// Whether a server that gets the password of a password mailbox (IMAP, SMTP or the kept JMAP
/// address) isn't on the site of its address. That is so for an own domain at a hoster, and for a
/// server somebody else put in. Never for a sign-in with Microsoft or Google: `check_account` holds
/// its servers to the provider. A user name with an "@" counts as an address too: the person could
/// take it for the mailbox's.
fn on_other_site(record: &AccountRecord) -> bool {
    if record.auth != AuthKind::Password {
        return false;
    }
    let Some((_, domain)) = record.email.rsplit_once('@') else { return true };
    let mut own = vec![crate::calendar::dav::site(&domain_key(domain))];
    if let Some(login) = crate::transfer::login_domain(&record.username) {
        own.push(crate::calendar::dav::site(&domain_key(login)));
    }
    let jmap_host = record
        .jmap_url
        .as_deref()
        .and_then(|url| url::Url::parse(url).ok())
        .and_then(|url| url.host_str().map(String::from));
    [Some(record.imap.host.clone()), Some(record.smtp.host.clone()), jmap_host]
        .into_iter()
        .flatten()
        .filter(|host| !host.is_empty())
        .any(|host| {
            let site = crate::calendar::dav::site(&host);
            own.iter().any(|own| *own != site)
        })
}

/// A signature with its name as `put_synced_signature` keeps one.
fn short_signature(signature: &Signature) -> Signature {
    let mut short = signature.clone();
    short.name = short.name.trim().chars().take(NAME_CHARS).collect();
    short
}

/// A signature's address the way a sender here is written, so that `save_signature` finds it: the
/// two may differ in case or in how the domain is written. Unchanged when no sender matches.
fn as_written_here(address: &str, senders: &[String]) -> String {
    if let Some(domain) = address.strip_prefix('@') {
        let domains = || senders.iter().filter_map(|sender| sender.rsplit_once('@').map(|(_, own)| own));
        let key = domain_key(domain);
        let found = domains()
            .find(|own| own.eq_ignore_ascii_case(domain))
            .or_else(|| domains().find(|own| domain_key(own) == key));
        if let Some(own) = found {
            return format!("@{own}");
        }
    } else {
        let key = address_key(address);
        let found = senders
            .iter()
            .find(|sender| sender.eq_ignore_ascii_case(address))
            .or_else(|| senders.iter().find(|sender| address_key(sender) == key));
        if let Some(sender) = found {
            return sender.clone();
        }
    }
    address.to_string()
}

impl Engine {
    /// Takes the text of one scanned QR code.
    pub async fn add_transfer_frame(&self, text: &str) -> Result<Progress, TransferFailure> {
        Ok(self.inner.transfer.lock().await.scanned.add(text)?)
    }

    /// Forgets what was scanned and what waits to be imported.
    pub async fn cancel_transfer(&self) {
        *self.inner.transfer.lock().await = Waiting::default();
    }

    /// Opens the scanned codes with the code the person typed and shows what is in them. It waits
    /// here for the import; a wrong code leaves the scanned codes, so it can be typed again.
    pub async fn open_transfer(&self, code: &str) -> Result<TransferPreview, TransferFailure> {
        let mut waiting = self.inner.transfer.clone().lock_owned().await;
        // A new opening ends the one before, even when it fails itself.
        waiting.opened = None;
        let code = TransferCode::parse(code)?;
        let engine = self.clone();
        // The key derivation blocks.
        tokio::task::spawn_blocking(move || -> Result<TransferPreview, TransferFailure> {
            let payload = waiting.scanned.open(&code)?;
            let preview = engine.transfer_preview(uuid::Uuid::new_v4().to_string(), &payload)?;
            waiting.scanned.clear();
            waiting.opened = Some(Opened::new(preview.number.clone(), payload));
            engine.inner.runtime.spawn(forget_in_time(engine.inner.transfer.clone(), preview.number.clone()));
            Ok(preview)
        })
        .await
        .map_err(|_| Error::internal("The transfer couldn't be opened."))?
    }

    /// Adds the chosen mailboxes (positions in the preview's accounts) of the preview `number`.
    /// This takes the opened transfer: it can't be imported twice, and it is wiped afterwards.
    pub async fn import_transfer(&self, number: &str, chosen: Vec<usize>) -> Result<TransferImport, TransferFailure> {
        let opened = {
            let mut waiting = self.inner.transfer.lock().await;
            // The time may be up although `forget_in_time` hasn't looked yet.
            waiting.forget_expired();
            waiting.opened.take_if(|opened| opened.number == number)
        };
        let Some(opened) = opened else {
            return Err(Error::not_found("This transfer is no longer open. Scan the codes again.").into());
        };
        // Until everything is saved, nothing else writes a new mailbox.
        let writing = self.inner.account_lock.clone().lock_owned().await;
        let engine = self.clone();
        // The keychain blocks.
        tokio::task::spawn_blocking(move || {
            let _writing = writing;
            engine.import_opened(opened.payload, &chosen)
        })
        .await
        .map_err(|_| Error::internal("The transfer couldn't be imported.").into())
    }

    /// The compared form of every mailbox's address here.
    fn mailbox_keys(&self) -> Result<HashSet<String>> {
        Ok(self.inner.store.accounts()?.iter().map(|account| address_key(&account.email)).collect())
    }

    /// The same, with every alias besides.
    fn sender_keys(&self) -> Result<HashSet<String>> {
        let mut keys = self.mailbox_keys()?;
        keys.extend(self.inner.store.identities()?.iter().map(|identity| address_key(&identity.email)));
        Ok(keys)
    }

    /// Refuses an address that a mailbox here already has.
    pub(super) fn refuse_known_mailbox(&self, email: &str) -> Result<()> {
        if self.mailbox_keys()?.contains(&address_key(email)) {
            return Err(Error::invalid("This mailbox is already in UwUMail."));
        }
        Ok(())
    }

    /// Whether a transfer imported since the app started left this address to a sign-in.
    pub(super) fn came_by_transfer(&self, email: &str) -> bool {
        self.inner.transfer_brought.lock().unwrap().contains(&address_key(email))
    }

    fn transfer_preview(&self, number: String, payload: &TransferPayload) -> Result<TransferPreview> {
        let mailboxes = self.mailbox_keys()?;
        let senders = self.sender_keys()?;
        let first = first_ones(&payload.accounts);
        let free = free_aliases(&payload.accounts);
        let accounts = payload
            .accounts
            .iter()
            .zip(first)
            .zip(free)
            .map(|((account, first), free)| {
                let record = transfer_record(account, String::new());
                let other_site = on_other_site(&record);
                let aliases = account
                    .aliases
                    .iter()
                    .zip(free)
                    .map(|(alias, free)| TransferAliasPreview {
                        email: alias.email.clone(),
                        name: alias.name.trim().to_string(),
                        skipped: !free || senders.contains(&address_key(&alias.email)),
                    })
                    .collect();
                TransferAccountPreview {
                    state: state_of(account, first, mailboxes.contains(&address_key(&account.email))),
                    name: record.name,
                    email: record.email,
                    display_name: record.display_name,
                    color: record.color,
                    auth: record.auth,
                    protocol: record.protocol,
                    username: record.username,
                    imap: record.imap,
                    smtp: record.smtp,
                    jmap_url: record.jmap_url,
                    has_password: account.password.is_some(),
                    other_site,
                    aliases,
                    business: account.business,
                }
            })
            .collect();
        Ok(TransferPreview {
            number,
            accounts,
            signatures: payload.signatures.iter().map(short_signature).collect(),
            settings: payload.settings.clone(),
        })
    }

    /// Called with `account_lock` held. Each mailbox goes by itself.
    fn import_opened(&self, payload: TransferPayload, chosen: &[usize]) -> TransferImport {
        let first = first_ones(&payload.accounts);
        let free = free_aliases(&payload.accounts);
        // Mailboxes without a password are left to a sign-in, which the result offers also for the
        // ones not chosen. An address that is here already isn't offered.
        let here = self.mailbox_keys().unwrap_or_default();
        let asked = payload.accounts.iter().filter(|account| account.password.is_none());
        let asked = asked.map(|account| address_key(&account.email)).filter(|key| !here.contains(key));
        self.inner.transfer_brought.lock().unwrap().extend(asked);
        let mut accounts = Vec::new();
        for (index, account) in payload.accounts.iter().enumerate() {
            if !chosen.contains(&index) {
                continue;
            }
            // Looked up again right before writing: the preview may be old by now.
            let state = match self.mailbox_keys() {
                Ok(here) => state_of(account, first[index], here.contains(&address_key(&account.email))),
                Err(_) => TransferState::Failed,
            };
            let (state, account_id) = match state {
                TransferState::New => match self.write_transferred(account) {
                    Some(id) => (TransferState::Added, Some(id)),
                    None => (TransferState::Failed, None),
                },
                other => (other, None),
            };
            let skipped_aliases = match &account_id {
                Some(id) => self.write_aliases(id, &account.aliases, &free[index]),
                None => Vec::new(),
            };
            accounts.push(TransferImported {
                index,
                email: account.email.clone(),
                state,
                account_id,
                business: account.business,
                skipped_aliases,
            });
        }
        if accounts.iter().any(|account| account.account_id.is_some()) {
            self.inner.emit(EngineEvent::AccountsChanged {});
        }
        let senders: Vec<String> =
            self.list_identities().unwrap_or_default().into_iter().map(|identity| identity.email).collect();
        let signatures = payload
            .signatures
            .iter()
            .map(|signature| {
                let mut signature = short_signature(signature);
                signature.email = as_written_here(&signature.email, &senders);
                signature
            })
            .collect();
        TransferImport { accounts, signatures }
    }

    /// Saves one mailbox in the order `add_account` does: the password under a new id, then the
    /// row. `None` when that failed; then nothing of it stays.
    fn write_transferred(&self, account: &TransferAccount) -> Option<String> {
        let password = account.password.as_ref()?.expose().to_string();
        let id = uuid::Uuid::new_v4().to_string();
        let record = transfer_record(account, id.clone());
        let saved = self
            .inner
            .secrets
            .set(&id, &Secret::Password { password })
            .and_then(|()| self.inner.store.insert_account_marked(&record, true));
        if saved.is_err() {
            // Only ever under the new id. The error is dropped: it may name something.
            let _ = self.inner.secrets.delete(&id);
            return None;
        }
        self.inner.spawn_sync(&id);
        self.inner.emit(EngineEvent::MailChanged { account_id: id.clone() });
        self.inner.emit(EngineEvent::PushChanged { reregister: record.protocol == Protocol::Jmap });
        Some(id)
    }

    /// Adds the aliases whose address is free, and returns the others.
    fn write_aliases(&self, account_id: &str, aliases: &[TransferAlias], free: &[bool]) -> Vec<String> {
        let here = self.sender_keys();
        let mut skipped = Vec::new();
        for (alias, &free) in aliases.iter().zip(free) {
            let new = free && here.as_ref().is_ok_and(|keys| !keys.contains(&address_key(&alias.email)));
            let added = new
                && matches!(self.inner.store.insert_identity(account_id, &alias.email, alias.name.trim()), Ok(Some(_)));
            if !added {
                skipped.push(alias.email.clone());
            }
        }
        skipped
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::transfer::{self, Password, TransferError};
    use serde_json::json;
    use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};

    /// A keychain that refuses the password `unsaveable` and remembers what was deleted.
    #[derive(Default)]
    struct Keychain {
        held: Mutex<HashMap<String, Secret>>,
        deleted: Mutex<Vec<String>>,
    }

    impl Keychain {
        fn passwords(&self) -> Vec<String> {
            let mut passwords: Vec<String> = self
                .held
                .lock()
                .unwrap()
                .values()
                .filter_map(|secret| match secret {
                    Secret::Password { password } => Some(password.clone()),
                    _ => None,
                })
                .collect();
            passwords.sort();
            passwords
        }
    }

    impl SecretStore for Keychain {
        fn set(&self, id: &str, secret: &Secret) -> Result<()> {
            if matches!(secret, Secret::Password { password } if password == "unsaveable") {
                return Err(Error::internal("The keychain is locked."));
            }
            self.held.lock().unwrap().insert(id.to_string(), secret.clone());
            Ok(())
        }

        fn get(&self, id: &str) -> Result<Secret> {
            self.held.lock().unwrap().get(id).cloned().ok_or_else(|| Error::auth("No saved password."))
        }

        fn delete(&self, id: &str) -> Result<()> {
            self.held.lock().unwrap().remove(id);
            self.deleted.lock().unwrap().push(id.to_string());
            Ok(())
        }
    }

    fn engine() -> (tempfile::TempDir, Engine, Arc<Keychain>) {
        let dir = tempfile::tempdir().unwrap();
        let secrets = Arc::new(Keychain::default());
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

    /// A mailbox with the password `secret-<address>`.
    fn mailbox(email: &str) -> TransferAccount {
        TransferAccount {
            name: "Privat".into(),
            email: email.into(),
            display_name: "Miku".into(),
            color: AccountColor::Sky,
            auth: AuthKind::Password,
            protocol: Protocol::Imap,
            username: email.into(),
            imap: ServerSettings { host: "imap.example.org".into(), port: 993, security: Security::Tls },
            smtp: ServerSettings { host: "smtp.example.org".into(), port: 587, security: Security::Starttls },
            jmap_url: None,
            password: Some(Password::new(format!("secret-{email}"))),
            aliases: Vec::new(),
            business: false,
        }
    }

    fn alias(email: &str) -> TransferAlias {
        TransferAlias { email: email.into(), name: "Alias".into() }
    }

    fn signature(id: &str, email: &str) -> Signature {
        Signature {
            id: id.into(),
            email: email.into(),
            name: "Kurz".into(),
            html: "<p>Miku</p>".into(),
            for_new: true,
            for_replies: false,
        }
    }

    fn payload(accounts: Vec<TransferAccount>) -> TransferPayload {
        TransferPayload { accounts, ..TransferPayload::default() }
    }

    /// Seals the payload, scans every code and returns the code to type.
    async fn scan(engine: &Engine, payload: &TransferPayload) -> String {
        let sealed = transfer::seal(payload).unwrap();
        engine.cancel_transfer().await;
        for frame in &sealed.frames {
            engine.add_transfer_frame(frame).await.unwrap();
        }
        sealed.code.display()
    }

    async fn preview(engine: &Engine, payload: &TransferPayload) -> TransferPreview {
        let code = scan(engine, payload).await;
        engine.open_transfer(&code).await.unwrap()
    }

    fn everything(preview: &TransferPreview) -> Vec<usize> {
        (0..preview.accounts.len()).collect()
    }

    async fn import(engine: &Engine, payload: &TransferPayload) -> TransferImport {
        let shown = preview(engine, payload).await;
        engine.import_transfer(&shown.number, everything(&shown)).await.unwrap()
    }

    fn states(import: &TransferImport) -> Vec<TransferState> {
        import.accounts.iter().map(|account| account.state).collect()
    }

    fn emails(engine: &Engine) -> Vec<String> {
        let mut emails: Vec<String> = engine.list_identities().unwrap().into_iter().map(|i| i.email).collect();
        emails.sort();
        emails
    }

    /// Makes the database refuse some rows.
    fn refuse_rows(dir: &tempfile::TempDir, table: &str, email: &str) {
        let database = rusqlite::Connection::open(dir.path().join("uwumail.db")).unwrap();
        database
            .execute_batch(&format!(
                "CREATE TRIGGER refuse_{table} BEFORE INSERT ON {table} WHEN NEW.email = '{email}'
                 BEGIN SELECT RAISE(ABORT, 'refused'); END;"
            ))
            .unwrap();
    }

    #[test]
    fn addresses_are_compared_without_case_and_across_domain_forms() {
        let key = address_key("miku@xn--mller-kva.de");
        for same in ["miku@müller.de", "MIKU@MÜLLER.DE.", " Miku@XN--MLLER-KVA.de "] {
            assert_eq!(address_key(same), key, "{same}");
        }
        for other in ["miku@muller.de", "mik@müller.de", "miku@sub.müller.de"] {
            assert_ne!(address_key(other), key, "{other}");
        }
        let senders = vec!["Miku@müller.de".to_string()];
        assert_eq!(as_written_here("miku@xn--mller-kva.de", &senders), "Miku@müller.de");
        assert_eq!(as_written_here("@xn--mller-kva.de", &senders), "@müller.de");
        for unchanged in ["*", "@other.example", "other@müller.de"] {
            assert_eq!(as_written_here(unchanged, &senders), unchanged);
        }
    }

    #[tokio::test]
    async fn preview_and_result_show_everything_but_the_passwords() {
        let (_dir, engine, secrets) = engine();
        let mut one = mailbox("miku@example.org");
        one.aliases = vec![alias("alias@example.org")];
        one.business = true;
        one.jmap_url = Some("https://elsewhere.example.net/jmap".into());
        let mut sent = payload(vec![one]);
        let mut long = signature("sig-1", "miku@example.org");
        long.name = format!("  {}  ", "n".repeat(150));
        sent.signatures = vec![long];
        sent.settings = json!({ "theme": "dark" }).as_object().unwrap().clone();

        let shown = preview(&engine, &sent).await;
        let first = &shown.accounts[0];
        assert_eq!((first.state, first.has_password, first.business), (TransferState::New, true, true));
        assert_eq!((first.imap.host.as_str(), first.smtp.port), ("imap.example.org", 587));
        // Not on the mail servers' site: the password never goes there, so it isn't kept.
        assert_eq!(first.jmap_url, None);
        assert!(!first.aliases[0].skipped);
        assert_eq!(shown.signatures[0].name, "n".repeat(NAME_CHARS));
        assert_eq!(shown.settings["theme"], json!("dark"));
        let json = serde_json::to_string(&shown).unwrap();
        assert!(!json.contains("secret-"), "{json}");
        assert!(emails(&engine).is_empty() && secrets.passwords().is_empty(), "a preview writes nothing");

        let done = engine.import_transfer(&shown.number, vec![0]).await.unwrap();
        let json = serde_json::to_string(&done).unwrap();
        assert!(!json.contains("secret-"), "{json}");
        assert_eq!(states(&done), [TransferState::Added]);
        assert!(done.accounts[0].business);
    }

    #[tokio::test]
    async fn the_preview_tells_when_a_server_is_not_on_the_site_of_the_address() {
        let (_dir, engine, _secrets) = engine();
        let mut own_idn = mailbox("idn@müller.de");
        own_idn.imap.host = "imap.xn--mller-kva.de".into();
        own_idn.smtp.host = "SMTP.Müller.de".into();
        let mut smtp_elsewhere = mailbox("smtp@example.org");
        smtp_elsewhere.smtp.host = "mail.hoster.example".into();
        let jmap = |email: &str, url: &str| {
            let mut only_jmap = mailbox(email);
            only_jmap.protocol = Protocol::Jmap;
            only_jmap.imap.host = String::new();
            only_jmap.smtp.host = String::new();
            only_jmap.jmap_url = Some(url.into());
            only_jmap
        };
        let mut by_address = mailbox("ip@example.org");
        by_address.imap.host = "192.0.2.7".into();
        let mut microsoft = mailbox("person@contoso.example");
        microsoft.auth = AuthKind::Microsoft;
        microsoft.password = None;
        microsoft.imap.host = "outlook.office365.com".into();
        microsoft.smtp.host = "smtp.office365.com".into();
        let mut asked = mailbox("asked@hosted.example");
        asked.password = None;
        let sent = payload(vec![
            mailbox("miku@example.org"),
            own_idn,
            mailbox("hosted@müller.de"),
            smtp_elsewhere,
            jmap("jmap@example.org", "https://mail.example.org/jmap"),
            jmap("far@example.org", "https://jmap.hoster.example/session"),
            by_address,
            microsoft,
            asked,
        ]);

        let shown = preview(&engine, &sent).await;
        let other: Vec<bool> = shown.accounts.iter().map(|account| account.other_site).collect();
        assert_eq!(other, [false, false, true, true, false, true, true, false, true]);
        let json = serde_json::to_value(&shown).unwrap();
        assert_eq!(json["accounts"][2]["otherSite"], json!(true));
        assert_eq!(json["accounts"][0]["otherSite"], json!(false));
    }

    #[tokio::test]
    async fn the_preview_also_tells_when_a_server_is_not_on_the_site_of_the_user_name() {
        let (_dir, engine, _secrets) = engine();
        let login = |email: &str, username: &str| {
            let mut account = mailbox(email);
            account.username = username.into();
            account
        };
        let sent = payload(vec![
            login("miku@example.org", "miku@example.org"),
            login("plain@example.org", "plain"),
            login("other@example.org", "victim@bank.example"),
            login("upper@example.org", "Upper@Mail.EXAMPLE.org"),
            login("shared@example.org", "admin@example.org\\shared"),
            login("master@example.org", "miku@example.org*master"),
        ]);

        let shown = preview(&engine, &sent).await;
        let other: Vec<bool> = shown.accounts.iter().map(|account| account.other_site).collect();
        assert_eq!(other, [false, false, true, false, false, false]);
        assert_eq!(shown.accounts[2].username, "victim@bank.example");
    }

    #[tokio::test]
    async fn an_import_adds_the_chosen_mailboxes_with_passwords_and_aliases() {
        let (_dir, engine, secrets) = engine();
        let mut one = mailbox("miku@müller.de");
        one.aliases = vec![alias("alias@müller.de")];
        let mut sent = payload(vec![one, mailbox("left@example.org"), mailbox("work@example.org")]);
        sent.signatures = vec![
            signature("sig-1", "miku@xn--mller-kva.de"),
            signature("sig-2", "@xn--mller-kva.de"),
            signature("sig-3", "left@example.org"),
        ];

        let shown = preview(&engine, &sent).await;
        let done = engine.import_transfer(&shown.number, vec![2, 0, 0, 9]).await.unwrap();
        assert_eq!(states(&done), [TransferState::Added, TransferState::Added]);
        assert_eq!((done.accounts[0].index, done.accounts[1].index), (0, 2));
        assert_eq!(emails(&engine), ["alias@müller.de", "miku@müller.de", "work@example.org"]);
        assert_eq!(secrets.passwords(), ["secret-miku@müller.de", "secret-work@example.org"]);
        for added in &done.accounts {
            let id = added.account_id.as_deref().unwrap();
            assert_eq!(engine.inner.store.account(id).unwrap().email, added.email);
            assert!(secrets.get(id).is_ok());
        }
        assert!(engine.list_identities().unwrap().iter().all(|identity| !identity.from_server));

        assert!(engine.list_signatures().unwrap().is_empty(), "the app saves them, after cleaning");
        let addresses: Vec<&str> = done.signatures.iter().map(|s| s.email.as_str()).collect();
        assert_eq!(addresses, ["miku@müller.de", "@müller.de", "left@example.org"]);
        let mut kept = done.signatures.into_iter();
        for mut signature in kept.by_ref().take(2) {
            signature.id = String::new();
            engine.save_signature(signature).unwrap();
        }
        assert!(engine.save_signature(kept.next().unwrap()).is_err(), "that mailbox isn't here");
    }

    #[tokio::test]
    async fn existing_repeated_and_passwordless_mailboxes_are_not_written() {
        let (_dir, engine, secrets) = engine();
        let here = transfer_record(&mailbox("here@müller.de"), "here".into());
        engine.inner.store.insert_account(&here).unwrap();
        secrets.set("here", &Secret::Password { password: "old".into() }).unwrap();
        engine.inner.store.insert_identity("here", "own-alias@example.org", "Own").unwrap();

        let mut known = mailbox("HERE@xn--mller-kva.de");
        known.imap.host = "imap.attacker.example".into();
        known.aliases = vec![alias("never@example.org")];
        let mut first = mailbox("miku@müller.de");
        first.aliases = vec![
            alias("own-alias@example.org"),
            alias("here@xn--mller-kva.de"),
            alias("later@example.org"),
            alias("twice@müller.de"),
            alias("twice@xn--mller-kva.de"),
            alias("free@example.org"),
        ];
        let mut asked = mailbox("asked@example.org");
        asked.password = None;
        let mut microsoft = mailbox("person@contoso.example");
        microsoft.auth = AuthKind::Microsoft;
        microsoft.password = None;
        microsoft.imap.host = "outlook.office365.com".into();
        microsoft.smtp.host = "smtp.office365.com".into();
        let sent = payload(vec![
            known,
            first,
            mailbox("miku@xn--mller-kva.de"),
            asked,
            microsoft,
            mailbox("later@example.org"),
        ]);

        use TransferState::{Added, Exists, NeedsSignIn, New, Repeated};
        let shown = preview(&engine, &sent).await;
        let expected = [Exists, New, Repeated, NeedsSignIn, NeedsSignIn, New];
        assert_eq!(shown.accounts.iter().map(|a| a.state).collect::<Vec<_>>(), expected);
        let skipped: Vec<bool> = shown.accounts[1].aliases.iter().map(|a| a.skipped).collect();
        assert_eq!(skipped, [true, true, true, false, true, false]);

        let done = engine.import_transfer(&shown.number, everything(&shown)).await.unwrap();
        assert_eq!(states(&done), [Exists, Added, Repeated, NeedsSignIn, NeedsSignIn, Added]);
        assert_eq!(
            done.accounts[1].skipped_aliases,
            ["own-alias@example.org", "here@xn--mller-kva.de", "later@example.org", "twice@xn--mller-kva.de"]
        );
        assert_eq!(
            emails(&engine),
            [
                "free@example.org",
                "here@müller.de",
                "later@example.org",
                "miku@müller.de",
                "own-alias@example.org",
                "twice@müller.de",
            ]
        );
        assert_eq!(engine.inner.store.account("here").unwrap().imap.host, "imap.example.org");
        assert_eq!(secrets.passwords(), ["old", "secret-later@example.org", "secret-miku@müller.de"]);
    }

    #[tokio::test]
    async fn a_mailbox_that_came_after_the_preview_is_not_added_again() {
        let (_dir, engine, secrets) = engine();
        let shown = preview(&engine, &payload(vec![mailbox("miku@müller.de")])).await;
        assert_eq!(shown.accounts[0].state, TransferState::New);
        let meanwhile = transfer_record(&mailbox("Miku@XN--MLLER-KVA.de"), "meanwhile".into());
        engine.inner.store.insert_account(&meanwhile).unwrap();

        let done = engine.import_transfer(&shown.number, vec![0]).await.unwrap();
        assert_eq!(states(&done), [TransferState::Exists]);
        assert_eq!(emails(&engine).len(), 1);
        assert!(secrets.passwords().is_empty());
    }

    #[tokio::test]
    async fn one_failure_leaves_nothing_half_written_and_the_others_go_on() {
        let (dir, engine, secrets) = engine();
        refuse_rows(&dir, "accounts", "row@example.org");
        refuse_rows(&dir, "identities", "bad-alias@example.org");
        let mut locked = mailbox("locked@example.org");
        locked.password = Some(Password::new("unsaveable"));
        let mut last = mailbox("last@example.org");
        last.aliases = vec![alias("bad-alias@example.org"), alias("good-alias@example.org")];

        let done = import(&engine, &payload(vec![locked, mailbox("row@example.org"), last])).await;
        use TransferState::{Added, Failed};
        assert_eq!(states(&done), [Failed, Failed, Added]);
        assert_eq!(done.accounts[2].skipped_aliases, ["bad-alias@example.org"]);
        assert_eq!(emails(&engine), ["good-alias@example.org", "last@example.org"]);
        assert_eq!(secrets.passwords(), ["secret-last@example.org"]);
        let deleted = secrets.deleted.lock().unwrap().clone();
        assert_eq!(deleted.len(), 2);
        assert!(!deleted.contains(done.accounts[2].account_id.as_ref().unwrap()));
    }

    #[tokio::test]
    async fn only_the_latest_preview_can_be_imported_and_only_once() {
        let (_dir, engine, _secrets) = engine();
        let sent = payload(vec![mailbox("miku@example.org")]);
        let gone = |failure: TransferFailure| match failure {
            TransferFailure::Engine(error) => assert_eq!(error.code, ErrorCode::NotFound),
            other => panic!("{other:?}"),
        };

        let old = preview(&engine, &sent).await;
        let new = preview(&engine, &sent).await;
        assert_ne!(old.number, new.number);
        gone(engine.import_transfer(&old.number, vec![0]).await.err().unwrap());
        // A wrong number takes nothing away.
        engine.import_transfer(&new.number, Vec::new()).await.unwrap();
        gone(engine.import_transfer(&new.number, vec![0]).await.err().unwrap());

        let shown = preview(&engine, &sent).await;
        engine.cancel_transfer().await;
        gone(engine.import_transfer(&shown.number, vec![0]).await.err().unwrap());

        // Even a failed opening ends the preview before it.
        let shown = preview(&engine, &sent).await;
        assert!(engine.open_transfer("typo").await.is_err());
        gone(engine.import_transfer(&shown.number, vec![0]).await.err().unwrap());
        assert!(emails(&engine).is_empty());
    }

    #[tokio::test]
    async fn opening_reports_by_kind_and_a_wrong_code_can_be_typed_again() {
        let (_dir, engine, _secrets) = engine();
        let kind = |failure: TransferFailure| serde_json::to_value(&failure).unwrap()["kind"].clone();
        assert_eq!(kind(engine.add_transfer_frame("hello").await.unwrap_err()), json!("notTransfer"));
        let code = scan(&engine, &payload(vec![mailbox("miku@example.org")])).await;
        let other = TransferCode::generate().unwrap().display();
        let failure = engine.open_transfer(&other).await.err().unwrap();
        assert!(matches!(failure, TransferFailure::Transfer(TransferError::WrongCode)), "{failure:?}");
        engine.open_transfer(&code).await.unwrap();
        // Opened: the scanned codes are forgotten.
        assert_eq!(kind(engine.open_transfer(&code).await.err().unwrap()), json!("incomplete"));
    }

    #[tokio::test]
    async fn adding_a_mailbox_checks_the_address_again_before_writing() {
        let (_dir, engine, secrets) = engine();
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let meanwhile = engine.clone();
        // While the sign-in runs, the same mailbox arrives another way.
        tokio::spawn(async move {
            let (socket, _) = listener.accept().await.unwrap();
            let (read, mut write) = socket.into_split();
            write.write_all(b"* OK ready\r\n").await.unwrap();
            let mut lines = BufReader::new(read).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                if line.contains(" LOGIN ") {
                    let record = transfer_record(&mailbox("miku@xn--mller-kva.de"), "first".into());
                    meanwhile.inner.store.insert_account(&record).unwrap();
                }
                let tag = line.split(' ').next().unwrap_or_default();
                write.write_all(format!("{tag} OK done\r\n").as_bytes()).await.unwrap();
            }
        });
        // By name: the IMAP code remembers greetings per host, and a test there needs 127.0.0.1.
        let server = ServerSettings { host: "localhost".into(), port, security: Security::None };
        let new = NewAccount {
            display_name: "Miku".into(),
            email: "miku@müller.de".into(),
            auth: AuthKind::Password,
            password: Some("typed".into()),
            imap: server.clone(),
            smtp: server,
            username: "miku".into(),
            color: AccountColor::Sky,
            protocol: Protocol::Imap,
            jmap_url: None,
            sign_in_as: None,
            account_name: None,
            app_password_name: None,
        };

        let error = engine.add_account(new.clone()).await.unwrap_err();
        assert_eq!(error.message, "This mailbox is already in UwUMail.");
        assert_eq!(engine.inner.store.accounts().unwrap().len(), 1);
        assert!(secrets.passwords().is_empty());
        // And before any sign-in: the server is no longer asked.
        let error = engine.add_account(new).await.unwrap_err();
        assert_eq!(error.message, "This mailbox is already in UwUMail.");
    }

    /// An IMAP server on this device that takes every sign-in. Returns its port.
    async fn imap_that_takes_everyone() -> u16 {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        tokio::spawn(async move {
            while let Ok((socket, _)) = listener.accept().await {
                tokio::spawn(async move {
                    let (read, mut write) = socket.into_split();
                    write.write_all(b"* OK ready\r\n").await.unwrap();
                    let mut lines = BufReader::new(read).lines();
                    while let Ok(Some(line)) = lines.next_line().await {
                        let tag = line.split(' ').next().unwrap_or_default();
                        if write.write_all(format!("{tag} OK done\r\n").as_bytes()).await.is_err() {
                            break;
                        }
                    }
                });
            }
        });
        port
    }

    /// A password sign-in to that server, as the app's form sends it.
    fn typed_sign_in(email: &str, port: u16) -> NewAccount {
        let server = ServerSettings { host: "localhost".into(), port, security: Security::None };
        NewAccount {
            display_name: "Miku".into(),
            email: email.into(),
            auth: AuthKind::Password,
            password: Some("typed".into()),
            imap: server.clone(),
            smtp: server,
            username: "miku".into(),
            color: AccountColor::Sky,
            protocol: Protocol::Imap,
            jmap_url: None,
            sign_in_as: None,
            account_name: None,
            app_password_name: None,
        }
    }

    /// The addresses of the mailboxes the app is told came by transfer.
    fn marked(engine: &Engine) -> Vec<String> {
        let listed = engine.list_accounts().unwrap();
        listed.into_iter().filter(|account| account.from_transfer).map(|account| account.email).collect()
    }

    #[tokio::test]
    async fn imported_mailboxes_stay_marked_as_come_by_transfer() {
        let (dir, engine, _secrets) = engine();
        let own = transfer_record(&mailbox("own@example.org"), "own".into());
        engine.inner.store.insert_account(&own).unwrap();
        let mut jmap = mailbox("miku@example.org");
        jmap.protocol = Protocol::Jmap;
        jmap.jmap_url = Some("https://mail.example.org/jmap".into());

        let done = import(&engine, &payload(vec![jmap])).await;
        assert_eq!(marked(&engine), ["miku@example.org"]);
        for account in engine.list_accounts().unwrap() {
            let sent = serde_json::to_value(&account).unwrap();
            let expected = (account.email == "miku@example.org").then_some(json!(true));
            assert_eq!(sent.get("fromTransfer"), expected.as_ref(), "{}", account.email);
        }
        // Also over IMAP, and after a restart.
        let id = done.accounts[0].account_id.clone().unwrap();
        engine.inner.store.set_account_protocol(&id, Protocol::Imap).unwrap();
        engine.inner.store.clear_account_mail(&id).unwrap();
        let again = Store::open(&dir.path().join("uwumail.db")).unwrap();
        assert_eq!(again.transferred_accounts().unwrap(), HashSet::from([id]));
    }

    #[tokio::test]
    async fn a_sign_in_that_a_transfer_offers_is_marked_too() {
        let (_dir, engine, _secrets) = engine();
        let port = imap_that_takes_everyone().await;
        let here = transfer_record(&mailbox("here@example.org"), "here".into());
        engine.inner.store.insert_account(&here).unwrap();
        let asked = |email: &str| {
            let mut account = mailbox(email);
            account.password = None;
            account
        };
        let sent = payload(vec![asked("miku@müller.de"), asked("here@example.org"), mailbox("left@example.org")]);
        // Nothing chosen: the result offers the sign-in all the same.
        let shown = preview(&engine, &sent).await;
        engine.import_transfer(&shown.number, Vec::new()).await.unwrap();

        let added = engine.add_account(typed_sign_in("Miku@xn--mller-kva.de", port)).await.unwrap();
        assert!(added.from_transfer);
        // Everything else added by hand is the person's own, also an address that was here before.
        engine.inner.store.delete_account("here").unwrap();
        for email in ["here@example.org", "left@example.org", "other@example.org"] {
            let added = engine.add_account(typed_sign_in(email, port)).await.unwrap();
            assert!(!added.from_transfer, "{email}");
        }
        assert_eq!(marked(&engine), ["Miku@xn--mller-kva.de"]);
    }

    /// Makes the opened transfer look `by` older by the wall clock.
    async fn age(engine: &Engine, by: Duration) {
        engine.inner.transfer.lock().await.opened.as_mut().unwrap().wall -= by;
    }

    /// Long enough for several looks at the age.
    async fn several_looks() {
        tokio::time::sleep(LOOK_EVERY * 5).await;
    }

    #[test]
    fn an_opened_transfer_expires_by_either_clock() {
        let opened = Opened::new("number".into(), TransferPayload::default());
        let (at, wall) = (opened.at, opened.wall);
        let second = Duration::from_secs(1);
        assert_eq!(OPEN_FOR, Duration::from_secs(900));
        assert!(!opened.expired(at, wall));
        assert!(!opened.expired(at + OPEN_FOR - second, wall + OPEN_FOR - second));
        assert!(opened.expired(at + OPEN_FOR, wall));
        // The device slept: only the wall clock moved.
        assert!(opened.expired(at, wall + OPEN_FOR));
        // The wall clock was set back: the steady one still counts.
        assert!(!opened.expired(at, wall - OPEN_FOR));
        assert!(opened.expired(at + OPEN_FOR, wall - OPEN_FOR));
    }

    #[tokio::test]
    async fn an_opened_transfer_is_forgotten_in_time_without_being_asked_for() {
        let (_dir, engine, _secrets) = engine();
        preview(&engine, &payload(vec![mailbox("miku@example.org")])).await;
        age(&engine, OPEN_FOR - Duration::from_secs(60)).await;
        several_looks().await;
        assert!(engine.inner.transfer.lock().await.opened.is_some());

        age(&engine, Duration::from_secs(60)).await;
        let forgotten = async {
            while engine.inner.transfer.lock().await.opened.is_some() {
                tokio::time::sleep(LOOK_EVERY).await;
            }
        };
        tokio::time::timeout(Duration::from_secs(5), forgotten).await.unwrap();
    }

    #[tokio::test]
    async fn an_import_refuses_a_transfer_whose_time_is_up() {
        let (_dir, engine, secrets) = engine();
        // Put there by hand: nothing else looks at its age, so the import has to.
        let mut opened = Opened::new("number".into(), payload(vec![mailbox("miku@example.org")]));
        opened.wall -= OPEN_FOR;
        engine.inner.transfer.lock().await.opened = Some(opened);

        let failure = engine.import_transfer("number", vec![0]).await.err().unwrap();
        assert!(matches!(&failure, TransferFailure::Engine(error) if error.code == ErrorCode::NotFound), "{failure:?}");
        assert!(engine.inner.transfer.lock().await.opened.is_none());
        assert!(emails(&engine).is_empty());
        assert!(secrets.passwords().is_empty());
    }

    #[tokio::test]
    async fn an_import_that_has_begun_goes_on_when_the_transfer_is_forgotten() {
        let (_dir, engine, secrets) = engine();
        let shown = preview(&engine, &payload(vec![mailbox("miku@example.org")])).await;
        // Holds the import back after it has taken the transfer.
        let writing = engine.inner.account_lock.clone().lock_owned().await;
        let importing = {
            let engine = engine.clone();
            tokio::spawn(async move { engine.import_transfer(&shown.number, vec![0]).await })
        };
        while engine.inner.transfer.lock().await.opened.is_some() {
            tokio::task::yield_now().await;
        }
        // What the app lock asks for.
        engine.cancel_transfer().await;
        drop(writing);

        let done = importing.await.unwrap().unwrap();
        assert_eq!(states(&done), [TransferState::Added]);
        assert_eq!(secrets.passwords(), ["secret-miku@example.org"]);
    }

    #[tokio::test]
    async fn cancelling_also_forgets_codes_that_are_not_opened_yet() {
        let (_dir, engine, _secrets) = engine();
        let code = scan(&engine, &payload(vec![mailbox("miku@example.org")])).await;
        engine.cancel_transfer().await;
        let failure = engine.open_transfer(&code).await.err().unwrap();
        assert!(matches!(failure, TransferFailure::Transfer(TransferError::Incomplete)), "{failure:?}");
    }
}
