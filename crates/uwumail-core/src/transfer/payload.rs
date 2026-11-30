//! What a transfer carries, and the checks it has to pass. A scanned transfer is untrusted: it
//! may come from anyone who got the person to type their code.
//!
//! Not carried: mail, AI keys, Microsoft and Google sign-ins (the person signs in again).

use std::collections::HashSet;
use std::net::IpAddr;

use serde::{Deserialize, Deserializer, Serialize};
use serde_json::{Map, Value};
use zeroize::Zeroize;

use super::TransferError;
use crate::autoconfig;
use crate::model::{AccountColor, AuthKind, OAuthProvider, Protocol, Security, ServerSettings, Signature};

pub(crate) const MAX_ACCOUNTS: usize = 50;
pub(crate) const MAX_ALIASES: usize = 50;
pub(crate) const MAX_SIGNATURES: usize = 200;
/// Bytes of an address, a name or a user name.
const MAX_TEXT: usize = 320;
const MAX_PASSWORD: usize = 1024;
const MAX_HOST: usize = 253;
const MAX_URL: usize = 2048;

/// The app settings that may travel (keys of `Settings` in apps/desktop/src/state/settings.ts),
/// as they are in the app. Anything else is dropped: settings of this device (app lock, privacy
/// proxy, updates, background), ones that name accounts or folders by a local id, and unknown
/// ones. The values are untrusted; the app checks each before using it.
pub const TRANSFERABLE_SETTINGS: &[&str] = &[
    "accent",
    "accountsOrder",
    "assistCurrency",
    "assistRefineEvents",
    "attachmentReminder",
    "contrast",
    "conversations",
    "darkImages",
    "detectEvents",
    "favoriteFolders",
    "font",
    "groupByLabel",
    "hiddenFolders",
    "labelsCollapsed",
    "language",
    "layout",
    "linkConfirm",
    "linkDomains",
    "listDensity",
    "mailAppearance",
    "motion",
    "notifyCodeOnLockScreen",
    "notifyMuted",
    "notifyShowContent",
    "nyuAnimations",
    "offlineDays",
    "quietHours",
    "remoteImages",
    "senderAppearance",
    "senderFonts",
    "senderPictures",
    "showAddressDetails",
    "showHiddenFolders",
    "swipeLeft",
    "swipeRight",
    "templates",
    "theme",
    "tone",
    "trustedSenders",
    "undoSendSeconds",
    "unifiedFolders",
    "unifiedHidden",
    "workspaceNames",
    "workspaces",
];

/// A mailbox password: wiped when dropped, never shown by `Debug`.
#[derive(Clone, Serialize, Deserialize)]
#[serde(transparent)]
pub struct Password(String);

impl Password {
    pub fn new(password: impl Into<String>) -> Self {
        Self(password.into())
    }

    pub fn expose(&self) -> &str {
        &self.0
    }
}

impl Drop for Password {
    fn drop(&mut self) {
        self.0.zeroize();
    }
}

impl std::fmt::Debug for Password {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("Password(***)")
    }
}

/// An address added by hand that a mailbox can send from.
#[derive(Clone, Serialize, Deserialize)]
pub struct TransferAlias {
    pub email: String,
    pub name: String,
}

/// A color a newer version added becomes the default one: no reason to refuse a transfer.
fn any_color<'de, D: Deserializer<'de>>(deserializer: D) -> Result<AccountColor, D::Error> {
    String::deserialize(deserializer).map(|name| AccountColor::parse(&name))
}

/// One mailbox.
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TransferAccount {
    /// What the mailbox is called in UwUMail.
    pub name: String,
    pub email: String,
    pub display_name: String,
    #[serde(deserialize_with = "any_color")]
    pub color: AccountColor,
    pub auth: AuthKind,
    pub protocol: Protocol,
    pub username: String,
    /// An empty host for a JMAP mailbox without IMAP or SMTP.
    pub imap: ServerSettings,
    pub smtp: ServerSettings,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub jmap_url: Option<String>,
    /// Only for password mailboxes, and only when the person chose to take passwords along.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub password: Option<Password>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub aliases: Vec<TransferAlias>,
    /// In the business workspace (the app's `businessAccounts` names mailboxes by local id).
    #[serde(default)]
    pub business: bool,
}

/// Everything one transfer carries.
#[derive(Clone, Default, Serialize, Deserialize)]
pub struct TransferPayload {
    pub accounts: Vec<TransferAccount>,
    /// Their HTML is untrusted: the app cleans it before storing it.
    #[serde(default)]
    pub signatures: Vec<Signature>,
    /// App settings, templates among them (see [`TRANSFERABLE_SETTINGS`]).
    #[serde(default)]
    pub settings: Map<String, Value>,
}

/// Counts only: nothing that is transferred belongs in a log.
impl std::fmt::Debug for TransferPayload {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("TransferPayload")
            .field("accounts", &self.accounts.len())
            .field("signatures", &self.signatures.len())
            .field("settings", &self.settings.len())
            .finish()
    }
}

impl TransferPayload {
    /// The same content with host names and URLs in their plain ASCII form (what the preview
    /// shows is what gets connected to) and without unknown settings, or why it isn't acceptable.
    pub(super) fn checked(mut self) -> Result<Self, TransferError> {
        let refuse = |field, number| Err(TransferError::Content { field, number });
        if self.accounts.len() > MAX_ACCOUNTS {
            return refuse("accounts", 0);
        }
        let mut addresses = HashSet::new();
        for (index, account) in self.accounts.iter_mut().enumerate() {
            if let Err(field) = check_account(account) {
                return refuse(field, index + 1);
            }
            if !addresses.insert(account.email.to_lowercase()) {
                return refuse("duplicate", index + 1);
            }
        }
        if self.signatures.len() > MAX_SIGNATURES {
            return refuse("signatures", 0);
        }
        for (index, signature) in self.signatures.iter().enumerate() {
            if !check_signature(signature) {
                return refuse("signature", index + 1);
            }
        }
        self.settings.retain(|key, _| TRANSFERABLE_SETTINGS.contains(&key.as_str()));
        Ok(self)
    }
}

/// Line and paragraph separators, direction embeddings, overrides and isolates: what follows them
/// reads differently from what is stored.
fn reorders(c: char) -> bool {
    matches!(c, '\u{2028}'..='\u{202e}' | '\u{2066}'..='\u{2069}')
}

/// The code points Unicode shows as nothing (`Default_Ignorable_Code_Point`), and the interlinear
/// annotation marks U+FFF9 to U+FFFB, which aren't in that list but may show as nothing as well.
fn is_invisible(c: char) -> bool {
    matches!(
        c,
        '\u{ad}'
            | '\u{34f}'
            | '\u{61c}'
            | '\u{115f}'..='\u{1160}'
            | '\u{17b4}'..='\u{17b5}'
            | '\u{180b}'..='\u{180f}'
            | '\u{200b}'..='\u{200f}'
            | '\u{202a}'..='\u{202e}'
            | '\u{2060}'..='\u{206f}'
            | '\u{3164}'
            | '\u{fe00}'..='\u{fe0f}'
            | '\u{feff}'
            | '\u{ffa0}'
            | '\u{fff0}'..='\u{fffb}'
            | '\u{1bca0}'..='\u{1bca3}'
            | '\u{1d173}'..='\u{1d17a}'
            | '\u{e0000}'..='\u{e0fff}'
    )
}

/// A name of this device as it may travel: without what reorders text, and cut to the longest
/// length at a character boundary.
pub(crate) fn tidy_name(name: &str) -> String {
    let mut tidy: String = name.chars().filter(|&c| !reorders(c)).collect();
    let mut end = tidy.len().min(MAX_TEXT);
    while !tidy.is_char_boundary(end) {
        end -= 1;
    }
    tidy.truncate(end);
    tidy
}

/// One line of reasonable length that reads as it is stored. Invisible joiners and direction marks
/// stay: names in some scripts and emoji need them.
fn is_text(text: &str) -> bool {
    text.len() <= MAX_TEXT && !text.chars().any(|c| c.is_control() || reorders(c))
}

/// Text that has to be told apart by eye, like an address or a user name: nothing invisible either,
/// or a foreign mailbox could look exactly like a known one.
fn is_identifier(text: &str) -> bool {
    is_text(text) && !text.chars().any(is_invisible)
}

fn is_email(email: &str) -> bool {
    is_identifier(email)
        && email.trim() == email
        && autoconfig::split_email(email).is_ok()
        && email.parse::<lettre::Address>().is_ok()
}

/// Whether one alias is acceptable.
pub(crate) fn check_alias(alias: &TransferAlias) -> bool {
    is_email(&alias.email) && is_text(&alias.name)
}

/// Whether one signature is acceptable. Its HTML isn't checked here: the receiving app cleans it.
pub(crate) fn check_signature(signature: &Signature) -> bool {
    let id = &signature.id;
    (1..=64).contains(&id.len())
        && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
        && is_identifier(&signature.email)
        && is_text(&signature.name)
}

/// Checks and tidies one mailbox; the error names the field.
pub(crate) fn check_account(account: &mut TransferAccount) -> Result<(), &'static str> {
    if !is_email(&account.email) {
        return Err("email");
    }
    if !is_text(&account.name) || !is_text(&account.display_name) {
        return Err("name");
    }
    // Control characters could smuggle further commands into IMAP or SMTP.
    if !is_identifier(&account.username) {
        return Err("username");
    }
    if account.aliases.len() > MAX_ALIASES || !account.aliases.iter().all(check_alias) {
        return Err("alias");
    }
    if let Some(password) = &account.password {
        let password = password.expose();
        if password.is_empty() || password.len() > MAX_PASSWORD || password.chars().any(char::is_control) {
            return Err("password");
        }
    }
    let jmap = account.protocol == Protocol::Jmap;
    for server in [&mut account.imap, &mut account.smtp] {
        if jmap && server.host.is_empty() {
            continue;
        }
        server.host = plain_host(&server.host).ok_or("server")?;
        if server.port == 0 {
            return Err("server");
        }
        // A password never travels with a server that would receive it unencrypted.
        if account.password.is_some() && server.security == Security::None {
            return Err("security");
        }
    }
    if let Some(url) = &account.jmap_url {
        account.jmap_url = Some(https_url(url).ok_or("jmapUrl")?);
    } else if jmap {
        return Err("jmapUrl");
    }
    let provider = match account.auth {
        AuthKind::Password => return check_provider_servers(account),
        AuthKind::Microsoft => OAuthProvider::Microsoft,
        AuthKind::Google => OAuthProvider::Google,
    };
    // A sign-in with Microsoft or Google: no password, and only the provider's own servers.
    if account.password.is_some() || jmap || account.jmap_url.is_some() {
        return Err("auth");
    }
    autoconfig::check_oauth_servers(provider, &[&account.imap, &account.smtp]).map_err(|_| "server")
}

/// A password mailbox at an address of a known provider only goes to that provider's servers, as a
/// sign-in with Microsoft or Google does: somebody else's transfer could otherwise name a server of
/// theirs for such an address and get the password, the one it brings or the one the person types
/// when signing in. Every server the password may go to counts: IMAP, SMTP and JMAP. A user name
/// with an "@" counts as an address too: the person could take it for the mailbox's.
fn check_provider_servers(account: &TransferAccount) -> Result<(), &'static str> {
    let (_, domain) = autoconfig::split_email(&account.email).map_err(|_| "email")?;
    // The ASCII form: a full-width "gmail.com" is gmail.com.
    let mut domains = vec![plain_host(&domain).ok_or("email")?];
    if let Some(login) = login_domain(&account.username) {
        // What only looks like a domain ("gmail.com:") can't be checked, so it isn't let through.
        domains.push(plain_host(login).ok_or("username")?);
    }
    // A separator put inside a domain ("gmail*.com") doesn't hide it either.
    let joined = account.username.replace(LOGIN_SEPARATORS, "");
    if let Some(login) = login_domain(&joined) {
        domains.extend(plain_host(login));
    }
    let jmap_host = account
        .jmap_url
        .as_deref()
        .and_then(|url| url::Url::parse(url).ok())
        .and_then(|url| url.host_str().map(String::from));
    let hosts = [Some(account.imap.host.clone()), Some(account.smtp.host.clone()), jmap_host];
    let foreign = hosts
        .iter()
        .flatten()
        .filter(|host| !host.is_empty())
        .any(|host| domains.iter().any(|domain| !autoconfig::provider_allows(domain, host)));
    if foreign { Err("server") } else { Ok(()) }
}

/// What may follow the domain in a user name with an "@": `admin@example.org\shared` and
/// `admin@example.org/shared` reach a shared mailbox at Exchange, `miku@example.org*master` signs a
/// master user in at Dovecot.
const LOGIN_SEPARATORS: [char; 3] = ['\\', '/', '*'];

/// The domain of a user name with an "@": what follows the last "@", up to a separator. `None` for
/// a user name without an "@" (`miku`, `DOMAIN\miku`).
pub(crate) fn login_domain(username: &str) -> Option<&str> {
    let (_, rest) = username.trim().rsplit_once('@')?;
    Some(rest.find(LOGIN_SEPARATORS).map_or(rest, |end| &rest[..end]))
}

/// A host name or IP address and nothing else, international names as `xn--…`.
fn plain_host(host: &str) -> Option<String> {
    if host.len() > MAX_HOST {
        return None;
    }
    if host.parse::<IpAddr>().is_ok() {
        return Some(host.to_string());
    }
    // Refuses spaces, slashes, "@", ":" and the like; "%xx" and look-alikes come out decoded.
    let parsed = url::Host::parse(host).ok()?.to_string();
    let plain = parsed.len() <= MAX_HOST
        && parsed.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b'_'));
    plain.then_some(parsed)
}

/// An `https` URL without a user name or password in it.
pub(crate) fn https_url(text: &str) -> Option<String> {
    if text.len() > MAX_URL {
        return None;
    }
    let url = url::Url::parse(text).ok()?;
    let fine = url.scheme() == "https"
        && url.host_str().is_some_and(|host| !host.is_empty())
        && url.username().is_empty()
        && url.password().is_none();
    fine.then(|| url.into())
}

#[cfg(test)]
pub(super) mod tests {
    use super::*;
    use serde_json::json;

    pub(crate) fn account(email: &str) -> TransferAccount {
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
            password: Some(Password::new("correct horse battery")),
            aliases: vec![TransferAlias { email: "alias@example.org".into(), name: "Alias".into() }],
            business: false,
        }
    }

    pub(crate) fn payload() -> TransferPayload {
        let settings = json!({ "theme": "dark", "templates": {} });
        TransferPayload {
            accounts: vec![account("miku@example.org")],
            signatures: vec![Signature {
                id: "sig-1".into(),
                email: "*".into(),
                name: "Kurz".into(),
                html: "<p>Miku</p>\n".into(),
                for_new: true,
                for_replies: false,
            }],
            settings: settings.as_object().unwrap().clone(),
        }
    }

    /// The field that refuses the test mailbox after `change`.
    fn refused(change: impl FnOnce(&mut TransferAccount)) -> &'static str {
        let mut changed = payload();
        change(&mut changed.accounts[0]);
        match changed.checked() {
            Err(TransferError::Content { field, number: 1 }) => field,
            other => panic!("{other:?}"),
        }
    }

    fn accepted(change: impl FnOnce(&mut TransferAccount)) -> TransferAccount {
        let mut changed = payload();
        change(&mut changed.accounts[0]);
        changed.checked().unwrap().accounts.remove(0)
    }

    #[test]
    fn addresses_names_and_logins_are_one_plain_line() {
        for email in ["", "miku", "miku@localhost", " miku@example.org", "a@b.org\r\nBCC: x@y.org", "a b@example.org"] {
            assert_eq!(refused(|a| a.email = email.into()), "email", "{email:?}");
        }
        assert_eq!(refused(|a| a.name = "x".repeat(MAX_TEXT + 1)), "name");
        assert_eq!(refused(|a| a.display_name = "a\nb".into()), "name");
        assert_eq!(refused(|a| a.username = "a\r\nA1 DELETE INBOX".into()), "username");
        assert_eq!(refused(|a| a.aliases[0].email = "nobody".into()), "alias");
        assert_eq!(refused(|a| a.aliases = vec![a.aliases[0].clone(); MAX_ALIASES + 1]), "alias");
        for password in [String::new(), "a\r\nb".into(), "a\0b".into(), "x".repeat(MAX_PASSWORD + 1)] {
            assert_eq!(refused(|a| a.password = Some(Password::new(password))), "password");
        }
        accepted(|a| a.password = Some(Password::new("pässwörd with spaces \" \\ 🦊")));
    }

    #[test]
    fn servers_are_bare_host_names_in_ascii() {
        for host in ["", "a b", "evil.example/x", "user@evil.example", "evil.example:25", "a\r\nb", "https://x.org"] {
            assert_eq!(refused(|a| a.imap.host = host.into()), "server", "{host:?}");
        }
        assert_eq!(refused(|a| a.smtp.host = "a".repeat(MAX_HOST + 1)), "server");
        assert_eq!(refused(|a| a.smtp.port = 0), "server");
        // A look-alike name is shown, and connected to, as what it really is.
        let shown = accepted(|a| a.imap.host = "IMAP.p\u{430}ypal.example".into()).imap.host;
        assert_eq!(shown, "imap.xn--pypal-4ve.example");
        assert_eq!(accepted(|a| a.imap.host = "ex%61mple.org".into()).imap.host, "example.org");
        assert_eq!(accepted(|a| a.imap.host = "192.168.1.5".into()).imap.host, "192.168.1.5");
        assert_eq!(accepted(|a| a.imap.host = "::1".into()).imap.host, "::1");
    }

    #[test]
    fn a_password_never_goes_to_an_unencrypted_server() {
        assert_eq!(refused(|a| a.imap.security = Security::None), "security");
        assert_eq!(refused(|a| a.smtp.security = Security::None), "security");
        accepted(|a| {
            a.imap.security = Security::None;
            a.password = None;
        });
    }

    #[test]
    fn jmap_is_https_only() {
        assert_eq!(refused(|a| a.protocol = Protocol::Jmap), "jmapUrl");
        for url in ["", "http://mail.example.org/jmap", "file:///etc/passwd", "https://user:pw@mail.example.org/"] {
            assert_eq!(refused(|a| a.jmap_url = Some(url.into())), "jmapUrl", "{url:?}");
        }
        let only_jmap = accepted(|a| {
            a.protocol = Protocol::Jmap;
            a.imap.host = String::new();
            a.smtp.host = String::new();
            a.jmap_url = Some("https://M\u{fc}ller.example/jmap".into());
        });
        assert_eq!(only_jmap.jmap_url.as_deref(), Some("https://xn--mller-kva.example/jmap"));
    }

    #[test]
    fn a_microsoft_or_google_sign_in_only_goes_to_the_provider() {
        let google = |a: &mut TransferAccount| {
            a.auth = AuthKind::Google;
            a.password = None;
            a.imap.host = "imap.gmail.com".into();
            a.smtp.host = "smtp.gmail.com".into();
        };
        accepted(google);
        assert_eq!(
            refused(|a| {
                google(a);
                a.imap.host = "imap.gmail.com.evil.example".into();
            }),
            "server"
        );
        assert_eq!(
            refused(|a| {
                google(a);
                a.smtp.security = Security::None;
            }),
            "server"
        );
        assert_eq!(
            refused(|a| {
                google(a);
                a.password = Some(Password::new("x"));
            }),
            "auth"
        );
        assert_eq!(
            refused(|a| {
                google(a);
                a.jmap_url = Some("https://evil.example/".into());
            }),
            "auth"
        );
    }

    #[test]
    fn a_password_for_a_known_provider_only_goes_to_the_provider() {
        let at = |email: &'static str, imap: &'static str, smtp: &'static str| {
            move |a: &mut TransferAccount| {
                a.email = email.into();
                a.imap.host = imap.into();
                a.smtp.host = smtp.into();
            }
        };
        let gmail = at("miku@gmail.com", "imap.gmail.com", "smtp.gmail.com");
        for fine in [
            gmail,
            at("MIKU@GMAIL.COM", "IMAP.GMAIL.COM", "smtp.gmail.com."),
            at("miku@outlook.de", "outlook.office365.com", "smtp-mail.outlook.com"),
            at("miku@hotmail.co.uk", "outlook.office365.com", "smtp.office365.com"),
            at("miku@icloud.com", "imap.mail.me.com", "smtp.mail.me.com"),
            at("miku@fastmail.com", "imap.fastmail.com", "smtp.fastmail.com"),
            // Own domains, also ones hosted at a provider or named like one: the app only warns.
            at("miku@example.org", "imap.gmail.com", "smtp.gmail.com"),
            at("miku@outlook.example.org", "imap.example.org", "smtp.example.org"),
        ] {
            accepted(fine);
        }
        let foreign: [fn(&mut TransferAccount); 7] = [
            |a| a.imap.host = "imap.evil.example".into(),
            |a| a.smtp.host = "smtp.gmail.com.evil.example".into(),
            |a| a.imap.host = "192.168.1.5".into(),
            |a| a.jmap_url = Some("https://jmap.evil.example/session".into()),
            |a| a.email = "miku@outlook.de".into(),
            |a| a.email = "miku@me.com".into(),
            |a| a.email = "miku@fastmail.fm".into(),
        ];
        for change in foreign {
            assert_eq!(
                refused(|a| {
                    gmail(a);
                    change(a);
                }),
                "server"
            );
            // Also when the person would type the password at signing in.
            assert_eq!(
                refused(|a| {
                    gmail(a);
                    change(a);
                    a.password = None;
                }),
                "server"
            );
        }
        // A full-width "gmail.com" is gmail.com.
        assert_eq!(refused(|a| a.email = "miku@\u{ff47}\u{ff4d}\u{ff41}\u{ff49}\u{ff4c}.com".into()), "server");
    }

    #[test]
    fn a_user_name_at_a_known_provider_holds_the_servers_to_it_too() {
        // Somebody else's address and servers, but the user name of a Gmail mailbox.
        let gmail = [
            "victim@gmail.com",
            "Victim@GMAIL.COM.",
            "victim@\u{ff47}\u{ff4d}\u{ff41}\u{ff49}\u{ff4c}.com",
            // A separator after the domain doesn't hide it, nor one put inside it.
            "victim@gmail.com\\x",
            "victim@gmail.com/",
            "victim@gmail.com*x",
            "victim@gmail*.com",
            "victim@gm\\ail.com",
        ];
        for login in gmail {
            assert_eq!(refused(|a| a.username = login.into()), "server", "{login:?}");
            // Also when the person would type the password at signing in.
            assert_eq!(
                refused(|a| {
                    a.username = login.into();
                    a.password = None;
                }),
                "server",
                "{login:?}"
            );
        }
        // What only looks like a domain can't be checked.
        for login in ["miku@", "miku@a b.example", "miku@gmail.com:", "miku@\\shared"] {
            assert_eq!(refused(|a| a.username = login.into()), "username", "{login:?}");
        }
        for login in ["miku@gmail.com", "miku@gmail.com*master"] {
            accepted(|a| {
                a.username = login.into();
                a.imap.host = "imap.gmail.com".into();
                a.smtp.host = "smtp.gmail.com".into();
            });
        }
        // Without an "@", at another domain, Exchange shared mailboxes, a Dovecot master user.
        let fine = [
            "miku",
            "DOMAIN\\miku",
            "miku@other.example",
            "admin@example.org\\support",
            "admin@example.org\\support@example.org",
            "admin@example.org/support",
            "miku@example.org*master",
        ];
        for login in fine {
            assert_eq!(accepted(|a| a.username = login.into()).username, login);
        }
    }

    #[test]
    fn lists_are_bounded_and_mailboxes_appear_once() {
        let content = |field, number| TransferError::Content { field, number };
        let mut twice = payload();
        twice.accounts.push(account("MIKU@example.org"));
        assert_eq!(twice.checked().unwrap_err(), content("duplicate", 2));
        let mut many = payload();
        many.accounts = (0..=MAX_ACCOUNTS).map(|n| account(&format!("a{n}@example.org"))).collect();
        assert_eq!(many.checked().unwrap_err(), content("accounts", 0));
        let mut many = payload();
        many.signatures = vec![many.signatures[0].clone(); MAX_SIGNATURES + 1];
        assert_eq!(many.checked().unwrap_err(), content("signatures", 0));
        let mut odd = payload();
        odd.signatures[0].id = "../x".into();
        assert_eq!(odd.checked().unwrap_err(), content("signature", 1));
    }

    #[test]
    fn only_known_settings_travel() {
        let mut mixed = payload();
        for key in ["privacyProxy", "appLock", "settingsSyncAccount", "updateChannel", "__proto__"] {
            mixed.settings.insert(key.into(), json!("x"));
        }
        let kept: Vec<String> = mixed.checked().unwrap().settings.keys().cloned().collect();
        assert_eq!(kept, ["templates", "theme"]);
    }

    #[test]
    fn nothing_invisible_hides_in_addresses_and_nothing_reorders_names() {
        // IDNA drops these from a domain, so without the check the address would pass and look
        // exactly like the known one.
        for email in ["miku@exam\u{200b}ple.org", "miku@exam\u{ad}ple.org", "miku@example.org\u{2060}"] {
            assert_eq!(refused(|a| a.email = email.into()), "email", "{email:?}");
        }
        assert_eq!(refused(|a| a.username = "mi\u{200b}ku".into()), "username");
        // Interlinear annotation marks aren't default-ignorable, but may show as nothing as well.
        for mark in ['\u{fff9}', '\u{fffa}', '\u{fffb}'] {
            assert_eq!(refused(|a| a.email = format!("mi{mark}ku@example.org")), "email", "{mark:?}");
            assert_eq!(refused(|a| a.username = format!("mi{mark}ku")), "username", "{mark:?}");
            assert_eq!(refused(|a| a.aliases[0].email = format!("ali{mark}as@example.org")), "alias", "{mark:?}");
        }
        assert_eq!(refused(|a| a.aliases[0].email = "alias@exam\u{200b}ple.org".into()), "alias");
        for name in ["a\u{202e}b", "a\u{2066}b", "a\u{2028}b"] {
            assert_eq!(refused(|a| a.name = name.into()), "name", "{name:?}");
            assert_eq!(refused(|a| a.display_name = name.into()), "name", "{name:?}");
            assert_eq!(refused(|a| a.aliases[0].name = name.into()), "alias", "{name:?}");
            let mut signed = payload();
            signed.signatures[0].name = name.into();
            assert_eq!(signed.checked().unwrap_err(), TransferError::Content { field: "signature", number: 1 });
        }
        let mut signed = payload();
        signed.signatures[0].email = "miku@exam\u{200b}ple.org".into();
        assert_eq!(signed.checked().unwrap_err(), TransferError::Content { field: "signature", number: 1 });
        // What emoji and some scripts need in a name stays.
        let name = "\u{1f469}\u{200d}\u{1f4bb} \u{645}\u{6cc}\u{200c}\u{62e} \u{200f}";
        assert_eq!(accepted(|a| a.name = name.into()).name, name);
    }

    /// Other devices read these names. A failure here means the format changed: see "Other
    /// versions of UwUMail" in `transfer.rs`.
    #[test]
    fn the_json_names_of_version_1_stay() {
        let full = json!({
            "accounts": [{
                "name": "Privat",
                "email": "miku@example.org",
                "displayName": "Miku",
                "color": "sky",
                "auth": "password",
                "protocol": "imap",
                "username": "miku",
                "imap": { "host": "imap.example.org", "port": 993, "security": "tls" },
                "smtp": { "host": "smtp.example.org", "port": 587, "security": "starttls" },
                "jmapUrl": "https://mail.example.org/jmap",
                "password": "secret",
                "aliases": [{ "email": "alias@example.org", "name": "Alias" }],
                "business": true
            }],
            "signatures": [{
                "id": "sig-1",
                "email": "*",
                "name": "Kurz",
                "html": "<p>Miku</p>",
                "forNew": true,
                "forReplies": true
            }],
            "settings": { "theme": "dark" }
        });
        let read: TransferPayload = serde_json::from_value(full.clone()).unwrap();
        assert_eq!(serde_json::to_value(&read).unwrap(), full);

        // Only these fields are required.
        let least = json!({ "accounts": [{
            "name": "", "email": "miku@example.org", "displayName": "", "color": "pink", "auth": "password",
            "protocol": "imap", "username": "miku",
            "imap": { "host": "imap.example.org", "port": 993, "security": "tls" },
            "smtp": { "host": "smtp.example.org", "port": 587, "security": "tls" }
        }] });
        assert!(serde_json::from_value::<TransferPayload>(least).is_ok());
    }

    #[test]
    fn the_values_of_version_1_stay() {
        fn pinned<T>(values: &[(T, &str)])
        where
            T: Serialize + serde::de::DeserializeOwned + PartialEq + std::fmt::Debug,
        {
            for (value, name) in values {
                assert_eq!(serde_json::to_value(value).unwrap(), json!(name));
                assert_eq!(&serde_json::from_value::<T>(json!(name)).unwrap(), value);
            }
        }
        pinned(&[(AuthKind::Password, "password"), (AuthKind::Microsoft, "microsoft"), (AuthKind::Google, "google")]);
        pinned(&[(Protocol::Imap, "imap"), (Protocol::Jmap, "jmap")]);
        pinned(&[(Security::Tls, "tls"), (Security::Starttls, "starttls"), (Security::None, "none")]);
        pinned(&[
            (AccountColor::Pink, "pink"),
            (AccountColor::Violet, "violet"),
            (AccountColor::Sky, "sky"),
            (AccountColor::Mint, "mint"),
            (AccountColor::Amber, "amber"),
            (AccountColor::Coral, "coral"),
        ]);
        // Another value doesn't compile here. Older apps can't read it: that needs `UWUM2`.
        let _auth = |value: AuthKind| match value {
            AuthKind::Password | AuthKind::Microsoft | AuthKind::Google => {}
        };
        let _protocol = |value: Protocol| match value {
            Protocol::Imap | Protocol::Jmap => {}
        };
        let _security = |value: Security| match value {
            Security::Tls | Security::Starttls | Security::None => {}
        };
    }

    #[test]
    fn a_color_from_a_newer_version_becomes_the_default() {
        let mut value = serde_json::to_value(payload()).unwrap();
        value["accounts"][0]["color"] = json!("ultraviolet");
        let read: TransferPayload = serde_json::from_value(value.clone()).unwrap();
        assert_eq!(read.accounts[0].color, AccountColor::Pink);
        // Other unknown values are not guessed.
        value["accounts"][0]["imap"]["security"] = json!("quantum");
        assert!(serde_json::from_value::<TransferPayload>(value).is_err());
    }

    #[test]
    fn debug_output_contains_nothing_transferred() {
        let shown = format!("{:?} {:?}", payload(), payload().accounts[0].password);
        for secret in ["miku", "correct horse", "example.org", "dark"] {
            assert!(!shown.to_lowercase().contains(secret), "{shown}");
        }
    }
}
