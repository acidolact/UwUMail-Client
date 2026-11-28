//! Moving settings and mailboxes to another device through QR codes, without any network.
//!
//! The old device [`seal`]s a [`TransferPayload`]: it is checked, serialized, compressed and
//! encrypted with a fresh one-time [`TransferCode`], then split into texts that each fit one QR
//! code ("frames"). The new device collects the scanned texts in a [`FrameCollector`] and opens
//! them with the code, which the person types in: it is never part of a QR code.
//!
//! # Format, version 1
//!
//! A frame is `UWUM1:<id>:<number>:<total>:<data>`, all in the QR alphanumeric set:
//!
//! - `id`: 8 base32 characters, random, the same in all frames of one transfer;
//! - `number` and `total`: decimal, one or two digits, `1 <= number <= total <= 99`;
//! - `data`: base32 (RFC 4648, upper case, no padding) of one piece of the sealed bytes, 1 to
//!   [`CHUNK_BYTES`] bytes. This version cuts pieces of `CHUNK_BYTES` bytes, the last one may be
//!   shorter; a reader doesn't compare sizes, since the tag covers content and order.
//!
//! The pieces joined in order are at most 35,200 bytes:
//! `salt (16) | nonce (12) | AES-256-GCM ciphertext and tag`. The key is PBKDF2-HMAC-SHA256
//! (600,000 rounds) of the 16 characters of the code, with `"uwumail-transfer-v1" | salt` as the
//! salt; the additional authenticated data is `"UWUM1"`. The plaintext is raw DEFLATE of the
//! payload's JSON, at most 512 KiB.
//!
//! # Other versions of UwUMail
//!
//! Compatible, still `UWUM1`: smaller pieces; a new field in the JSON that has
//! `#[serde(default)]` (a reader skips fields it doesn't know); a new key in
//! [`TRANSFERABLE_SETTINGS`] (a reader drops keys it doesn't know); a new account color (an older
//! app shows the default one).
//!
//! Incompatible, needs `UWUM2`: another value of `auth`, `protocol` or `security`; a renamed or
//! removed field; other encryption or key derivation; a higher limit; and content that the checks
//! of version 1 refuse, because an older app would refuse the whole transfer. Several of these
//! types come from `model`, so a change there can change the format; the tests in `payload` pin
//! the names.
//!
//! # What it protects against
//!
//! Whoever sees, photographs or keeps the QR codes can guess codes offline, as long as they like:
//! the code has 75 random bits, and every guess costs the 600,000 rounds. Whoever shows a foreign
//! or manipulated QR code can't open it with the person's code; content sealed with the
//! attacker's own code is untrusted and checked field by field (`payload`), and the app shows
//! the mailboxes and their servers before it imports them. Not covered: a compromised device, and
//! someone who sees both the QR codes and the code.

mod code;
mod envelope;
mod payload;
mod screen;

use serde::Serialize;

pub use code::TransferCode;
pub use envelope::{CHUNK_BYTES, FrameCollector, MAX_FRAME_CHARS, MAX_FRAMES, Progress, SealedTransfer, seal};
pub(crate) use payload::{
    MAX_ACCOUNTS, MAX_ALIASES, MAX_SIGNATURES, check_account, check_alias, check_signature, https_url, login_domain,
    tidy_name,
};
pub use payload::{Password, TRANSFERABLE_SETTINGS, TransferAccount, TransferAlias, TransferPayload};
pub use screen::{QrImage, TransferScreen, TransferView};

/// Why a transfer didn't work. The messages never contain anything that was transferred or typed.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, thiserror::Error)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum TransferError {
    #[error("This QR code isn't a UwUMail transfer code.")]
    NotTransfer,
    #[error("This QR code comes from another version of UwUMail. Update UwUMail on both devices.")]
    UnknownVersion,
    #[error("This QR code is damaged.")]
    Damaged,
    #[error("This QR code belongs to another transfer. Start over to scan the new one.")]
    OtherTransfer,
    #[error("Some QR codes are still missing.")]
    Incomplete,
    #[error("The code has a typo. Check it and try again.")]
    MistypedCode,
    #[error("The code doesn't open these QR codes. Check it, or start the transfer again.")]
    WrongCode,
    #[error("This is too much for a transfer by QR code. Leave out signatures or templates.")]
    TooBig,
    #[error("This device couldn't encrypt the transfer.")]
    Unavailable,
    /// Something in the content isn't acceptable. `number` counts from 1 within its list, 0 means
    /// the list or the content as a whole.
    #[error("The transfer contains something UwUMail doesn't accept ({field}, number {number}).")]
    Content { field: &'static str, number: usize },
}
