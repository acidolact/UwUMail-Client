//! Compressing, encrypting and splitting into QR texts, and the way back. The format is described
//! at the top of `transfer.rs`.

use std::io::{Read as _, Write as _};
use std::num::NonZeroU32;

use aws_lc_rs::aead::{AES_256_GCM, Aad, LessSafeKey, Nonce, UnboundKey};
use aws_lc_rs::pbkdf2;
use data_encoding::BASE32_NOPAD;
use flate2::Compression;
use flate2::read::DeflateDecoder;
use flate2::write::DeflateEncoder;
use zeroize::Zeroizing;

use super::{TransferCode, TransferError, TransferPayload};

/// How every frame of every version starts; the version and a colon follow.
const PREFIX: &str = "UWUM";
const VERSION: &str = "1";
/// Authenticated with the content, so it can't pass as another version's.
const AAD: &[u8] = b"UWUM1";
/// In front of the random salt: this key is for transfers and nothing else.
const SALT_LABEL: &[u8] = b"uwumail-transfer-v1";
/// Fixed per version, never taken from a QR code.
const ROUNDS: NonZeroU32 = NonZeroU32::new(600_000).unwrap();

const SALT_BYTES: usize = 16;
const NONCE_BYTES: usize = 12;
const TAG_BYTES: usize = 16;
const ID_BYTES: usize = 5;
/// Base32 of `ID_BYTES`.
const ID_CHARS: usize = 8;
/// Randomness of one transfer: salt, nonce, id.
const RANDOM_BYTES: usize = SALT_BYTES + NONCE_BYTES + ID_BYTES;

/// Sealed bytes per frame at most, and what this version cuts (a multiple of 5, so base32 fills
/// every character). Readers take smaller pieces too.
pub const CHUNK_BYTES: usize = 550;
/// Sealed bytes of one transfer at most: 64 pieces of `CHUNK_BYTES`.
const MAX_SEALED: usize = 35_200;
/// QR codes of one transfer at most. More than this version makes, so that a later one can cut
/// smaller pieces (down to 356 bytes) without carrying less.
pub const MAX_FRAMES: usize = 99;
/// The longest frame: `UWUM1:` (6), the id and a colon (9), `99:99:` (6) and the data (880). A QR
/// code of version 20 at error correction level M holds 970 alphanumeric characters.
pub const MAX_FRAME_CHARS: usize = 901;
/// The payload's JSON before compression, in both directions.
const MAX_PLAIN: usize = 512 * 1024;

/// A transfer ready to be shown.
pub struct SealedTransfer {
    /// To show beside the QR codes, never inside one.
    pub code: TransferCode,
    /// The texts of the QR codes, in order.
    pub frames: Vec<String>,
}

impl std::fmt::Debug for SealedTransfer {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("SealedTransfer").field("frames", &self.frames.len()).finish_non_exhaustive()
    }
}

/// How far scanning got.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
pub struct Progress {
    pub received: usize,
    pub total: usize,
}

impl Progress {
    pub fn complete(self) -> bool {
        self.received == self.total
    }
}

/// Checks the payload and encrypts it under a new one-time code. Takes a moment (key derivation),
/// so async callers run it on a blocking thread.
pub fn seal(payload: &TransferPayload) -> Result<SealedTransfer, TransferError> {
    let code = TransferCode::generate()?;
    let mut random = [0u8; RANDOM_BYTES];
    getrandom::fill(&mut random).map_err(|_| TransferError::Unavailable)?;
    let frames = seal_with(payload, &code, &random)?;
    Ok(SealedTransfer { code, frames })
}

fn seal_with(
    payload: &TransferPayload,
    code: &TransferCode,
    random: &[u8; RANDOM_BYTES],
) -> Result<Vec<String>, TransferError> {
    let checked = payload.clone().checked()?;
    let plain = Zeroizing::new(serde_json::to_vec(&checked).map_err(|_| TransferError::Unavailable)?);
    if plain.len() > MAX_PLAIN {
        return Err(TransferError::TooBig);
    }
    seal_bytes(&plain, code, random, CHUNK_BYTES)
}

/// Compresses, encrypts and splits any bytes into pieces of `piece_bytes`, 1 to [`CHUNK_BYTES`].
fn seal_bytes(
    plain: &[u8],
    code: &TransferCode,
    random: &[u8; RANDOM_BYTES],
    piece_bytes: usize,
) -> Result<Vec<String>, TransferError> {
    let (salt, rest) = random.split_at(SALT_BYTES);
    let (nonce, id) = rest.split_at(NONCE_BYTES);

    // Room for incompressible input and the tag, so the buffer doesn't move and leave a copy of
    // what isn't encrypted yet behind.
    let room = plain.len() + plain.len() / 1000 + 128 + TAG_BYTES;
    let mut encoder = DeflateEncoder::new(Vec::with_capacity(room), Compression::best());
    encoder.write_all(plain).map_err(|_| TransferError::Unavailable)?;
    let mut sealed = Zeroizing::new(encoder.finish().map_err(|_| TransferError::Unavailable)?);

    let nonce_value = Nonce::try_assume_unique_for_key(nonce).map_err(|_| TransferError::Unavailable)?;
    key(code, salt)?
        .seal_in_place_append_tag(nonce_value, Aad::from(AAD), &mut *sealed)
        .map_err(|_| TransferError::Unavailable)?;

    let blob = [salt, nonce, sealed.as_slice()].concat();
    let total = blob.len().div_ceil(piece_bytes);
    if blob.len() > MAX_SEALED || total > MAX_FRAMES {
        return Err(TransferError::TooBig);
    }
    let id = BASE32_NOPAD.encode(id);
    Ok(blob
        .chunks(piece_bytes)
        .enumerate()
        .map(|(index, piece)| format!("{PREFIX}{VERSION}:{id}:{}:{total}:{}", index + 1, BASE32_NOPAD.encode(piece)))
        .collect())
}

/// The key of one transfer.
fn key(code: &TransferCode, salt: &[u8]) -> Result<LessSafeKey, TransferError> {
    let salt = [SALT_LABEL, salt].concat();
    let mut bytes = Zeroizing::new([0u8; 32]);
    pbkdf2::derive(pbkdf2::PBKDF2_HMAC_SHA256, ROUNDS, &salt, code.secret(), bytes.as_mut_slice());
    let key = UnboundKey::new(&AES_256_GCM, bytes.as_slice()).map_err(|_| TransferError::Unavailable)?;
    Ok(LessSafeKey::new(key))
}

/// One scanned QR code, taken apart.
struct Frame<'a> {
    id: &'a str,
    number: usize,
    total: usize,
    piece: Vec<u8>,
}

fn parse_frame(text: &str) -> Result<Frame<'_>, TransferError> {
    let text = text.trim();
    let rest = text.strip_prefix(PREFIX).ok_or(TransferError::NotTransfer)?;
    let (version, rest) = rest.split_once(':').ok_or(TransferError::NotTransfer)?;
    if version.is_empty() || !version.bytes().all(|b| b.is_ascii_digit()) {
        return Err(TransferError::NotTransfer);
    }
    if version != VERSION {
        return Err(TransferError::UnknownVersion);
    }
    // Nothing longer than a frame is split up or decoded.
    if text.len() > MAX_FRAME_CHARS {
        return Err(TransferError::Damaged);
    }
    let mut fields = rest.splitn(4, ':');
    let (Some(id), Some(number), Some(total), Some(data)) =
        (fields.next(), fields.next(), fields.next(), fields.next())
    else {
        return Err(TransferError::Damaged);
    };
    if id.len() != ID_CHARS || !id.bytes().all(|b| matches!(b, b'A'..=b'Z' | b'2'..=b'7')) {
        return Err(TransferError::Damaged);
    }
    let count = |field: &str| {
        Some(field)
            .filter(|f| (1..=2).contains(&f.len()) && f.bytes().all(|b| b.is_ascii_digit()))
            .and_then(|f| f.parse::<usize>().ok())
            .filter(|n| (1..=MAX_FRAMES).contains(n))
            .ok_or(TransferError::Damaged)
    };
    let (number, total) = (count(number)?, count(total)?);
    let piece = BASE32_NOPAD.decode(data.as_bytes()).map_err(|_| TransferError::Damaged)?;
    // Pieces may have any size up to the limit: their content and order are proven by the tag.
    if number > total || !(1..=CHUNK_BYTES).contains(&piece.len()) {
        return Err(TransferError::Damaged);
    }
    Ok(Frame { id, number, total, piece })
}

/// The scanned QR codes of one transfer, in any order.
#[derive(Default)]
pub struct FrameCollector {
    /// Of the transfer the first code belonged to.
    id: String,
    pieces: Vec<Option<Vec<u8>>>,
}

impl FrameCollector {
    /// Takes one scanned text. A code seen before changes nothing; a refused one neither.
    pub fn add(&mut self, text: &str) -> Result<Progress, TransferError> {
        let frame = parse_frame(text)?;
        if self.pieces.is_empty() {
            self.id = frame.id.to_string();
            self.pieces = vec![None; frame.total];
        } else if self.id != frame.id || self.pieces.len() != frame.total {
            return Err(TransferError::OtherTransfer);
        }
        let held: usize = self.pieces.iter().flatten().map(Vec::len).sum();
        let slot = &mut self.pieces[frame.number - 1];
        match slot {
            Some(known) if *known != frame.piece => return Err(TransferError::Damaged),
            Some(_) => {}
            None if held + frame.piece.len() > MAX_SEALED => return Err(TransferError::TooBig),
            None => *slot = Some(frame.piece),
        }
        Ok(Progress { received: self.pieces.iter().flatten().count(), total: self.pieces.len() })
    }

    /// Forgets everything scanned, for starting over.
    pub fn clear(&mut self) {
        *self = Self::default();
    }

    /// Decrypts and checks the content once all codes are there. A wrong code leaves the scanned
    /// codes, so it can be typed again. Takes a moment, like [`seal`].
    pub fn open(&self, code: &TransferCode) -> Result<TransferPayload, TransferError> {
        if self.pieces.is_empty() || self.pieces.iter().any(Option::is_none) {
            return Err(TransferError::Incomplete);
        }
        // Wiped afterwards: it is decrypted in place.
        let mut blob = Zeroizing::new(self.pieces.iter().flatten().flatten().copied().collect::<Vec<u8>>());
        if blob.len() <= SALT_BYTES + NONCE_BYTES + TAG_BYTES {
            return Err(TransferError::Damaged);
        }
        let (head, sealed) = blob.split_at_mut(SALT_BYTES + NONCE_BYTES);
        let (salt, nonce) = head.split_at(SALT_BYTES);
        let nonce = Nonce::try_assume_unique_for_key(nonce).map_err(|_| TransferError::Damaged)?;
        // Nothing is looked at before the tag has proven it came from someone with this code.
        let compressed =
            key(code, salt)?.open_in_place(nonce, Aad::from(AAD), sealed).map_err(|_| TransferError::WrongCode)?;

        // Never more than the limit, however well it was compressed.
        let mut plain = Zeroizing::new(Vec::with_capacity(MAX_PLAIN + 1));
        DeflateDecoder::new(&*compressed)
            .take(MAX_PLAIN as u64 + 1)
            .read_to_end(&mut plain)
            .map_err(|_| TransferError::Damaged)?;
        if plain.len() > MAX_PLAIN {
            return Err(TransferError::TooBig);
        }
        // The parser's own message may quote the content, so it is dropped.
        serde_json::from_slice::<TransferPayload>(&plain)
            .map_err(|_| TransferError::Content { field: "data", number: 0 })?
            .checked()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::Signature;
    use crate::transfer::payload::tests::{account, payload};

    const RANDOM: [u8; RANDOM_BYTES] = [7; RANDOM_BYTES];

    fn code() -> TransferCode {
        TransferCode::parse("01AB-CDEF-GHJK-MNPZ").unwrap()
    }

    fn collect(frames: &[String]) -> FrameCollector {
        let mut collector = FrameCollector::default();
        for frame in frames {
            collector.add(frame).unwrap();
        }
        collector
    }

    fn json(payload: &TransferPayload) -> serde_json::Value {
        serde_json::to_value(payload).unwrap()
    }

    /// A payload whose signature doesn't compress away: `random` bytes written as hex.
    fn big_payload(random: usize) -> TransferPayload {
        let mut bytes = vec![0u8; random];
        getrandom::fill(&mut bytes).unwrap();
        let mut big = payload();
        big.signatures.push(Signature {
            id: "big".into(),
            email: "miku@example.org".into(),
            name: "Big".into(),
            html: bytes.iter().map(|b| format!("{b:02x}")).collect(),
            for_new: false,
            for_replies: false,
        });
        big
    }

    #[test]
    fn a_transfer_opens_with_its_code() {
        let sealed = seal(&payload()).unwrap();
        assert_eq!(sealed.frames.len(), 1);
        let typed = TransferCode::parse(&sealed.code.display().to_lowercase()).unwrap();
        let opened = collect(&sealed.frames).open(&typed).unwrap();
        assert_eq!(json(&opened), json(&payload().checked().unwrap()));
        assert_eq!(opened.accounts[0].password.as_ref().unwrap().expose(), "correct horse battery");
    }

    #[test]
    fn nothing_readable_is_in_the_codes_and_every_transfer_differs() {
        let first = seal(&payload()).unwrap();
        let second = seal(&payload()).unwrap();
        assert_ne!(first.frames, second.frames);
        assert_ne!(first.code.display(), second.code.display());
        let frame = &first.frames[0];
        assert!(!frame.contains(&first.code.display().replace('-', "")), "{frame}");
        let bytes = BASE32_NOPAD.decode(frame.rsplit(':').next().unwrap().as_bytes()).unwrap();
        for secret in [&b"correct horse battery"[..], b"miku@example.org", b"imap.example.org"] {
            assert!(!bytes.windows(secret.len()).any(|window| window == secret));
        }
        let shown = format!("{first:?}");
        assert!(!shown.contains(&first.code.display()) && !shown.contains("UWUM1"), "{shown}");
    }

    #[test]
    fn many_codes_arrive_in_any_order() {
        let big = big_payload(6000);
        let sealed = seal(&big).unwrap();
        let total = sealed.frames.len();
        assert!(total > 5, "{total}");
        for frame in &sealed.frames {
            assert!(frame.len() <= MAX_FRAME_CHARS, "{}", frame.len());
            // The QR alphanumeric set.
            assert!(frame.bytes().all(|b| b.is_ascii_uppercase() || b.is_ascii_digit() || b == b':'), "{frame}");
        }
        let mut collector = FrameCollector::default();
        assert_eq!(collector.open(&sealed.code).unwrap_err(), TransferError::Incomplete);
        for (position, frame) in sealed.frames.iter().rev().enumerate() {
            assert_eq!(collector.open(&sealed.code).unwrap_err(), TransferError::Incomplete);
            let progress = collector.add(&format!(" {frame}\n")).unwrap();
            assert_eq!(progress, Progress { received: position + 1, total });
            assert_eq!(collector.add(frame).unwrap(), progress);
            assert_eq!(progress.complete(), position + 1 == total);
        }
        assert_eq!(json(&collector.open(&sealed.code).unwrap()), json(&big.checked().unwrap()));
    }

    #[test]
    fn codes_of_another_transfer_are_refused_until_started_over() {
        let first = seal_with(&payload(), &code(), &RANDOM).unwrap();
        let second = seal_with(&payload(), &code(), &[9; RANDOM_BYTES]).unwrap();
        let mut collector = collect(&first);
        assert_eq!(collector.add(&second[0]).unwrap_err(), TransferError::OtherTransfer);
        // Same id, but another number of codes.
        let longer = first[0].replacen(":1:1:", ":2:2:", 1);
        assert_eq!(collector.add(&longer).unwrap_err(), TransferError::OtherTransfer);
        // Same place, other content.
        let mut other = first[0].clone();
        let last = if other.pop() == Some('A') { 'Q' } else { 'A' };
        other.push(last);
        assert_eq!(collector.add(&other).unwrap_err(), TransferError::Damaged);
        assert!(collector.open(&code()).is_ok(), "refused codes change nothing");
        collector.clear();
        assert_eq!(collector.add(&second[0]).unwrap(), Progress { received: 1, total: 1 });
    }

    #[test]
    fn foreign_and_broken_texts_are_refused() {
        let data = BASE32_NOPAD.encode(&[1; 100]);
        let long = BASE32_NOPAD.encode(&[1; CHUNK_BYTES + 5]);
        let cases: Vec<(String, TransferError)> = vec![
            (String::new(), TransferError::NotTransfer),
            ("https://example.org/".into(), TransferError::NotTransfer),
            ("WIFI:S:net;P:secret;;".into(), TransferError::NotTransfer),
            ("UWUMAIL".into(), TransferError::NotTransfer),
            ("UWUM:1".into(), TransferError::NotTransfer),
            ("UWUMX:1".into(), TransferError::NotTransfer),
            ("x".repeat(100_000), TransferError::NotTransfer),
            ("UWUM2:anything".into(), TransferError::UnknownVersion),
            (format!("UWUM10:ABCDEFGH:1:1:{data}"), TransferError::UnknownVersion),
            ("UWUM1:".into(), TransferError::Damaged),
            (format!("UWUM1:{}", "A".repeat(100_000)), TransferError::Damaged),
            (format!("UWUM1:ABCDEFG:1:1:{data}"), TransferError::Damaged),
            (format!("UWUM1:abcdefgh:1:1:{data}"), TransferError::Damaged),
            (format!("UWUM1:ABCDEFGH:0:1:{data}"), TransferError::Damaged),
            (format!("UWUM1:ABCDEFGH:2:1:{data}"), TransferError::Damaged),
            (format!("UWUM1:ABCDEFGH:1:0:{data}"), TransferError::Damaged),
            (format!("UWUM1:ABCDEFGH:1:100:{data}"), TransferError::Damaged),
            (format!("UWUM1:ABCDEFGH:+1:1:{data}"), TransferError::Damaged),
            (format!("UWUM1:ABCDEFGH:1:001:{data}"), TransferError::Damaged),
            (format!("UWUM1:ABCDEFGH:1:1:{long}"), TransferError::Damaged),
            (format!("UWUM1:ABCDEFGH:1:2:{long}"), TransferError::Damaged),
            ("UWUM1:ABCDEFGH:1:1:".into(), TransferError::Damaged),
            (format!("UWUM1:ABCDEFGH:1:1:{}", data.to_lowercase()), TransferError::Damaged),
            (format!("UWUM1:ABCDEFGH:1:1:{data}:1"), TransferError::Damaged),
            (format!("UWUM1:ABCDEFGH:1:1:{data}ü"), TransferError::Damaged),
        ];
        for (text, expected) in cases {
            let mut collector = FrameCollector::default();
            let start: String = text.chars().take(40).collect();
            assert_eq!(collector.add(&text).unwrap_err(), expected, "{start}");
            assert!(collector.pieces.is_empty());
        }
    }

    /// The sealed bytes of `frames`, which are in order.
    fn joined(frames: &[String]) -> Vec<u8> {
        frames.iter().flat_map(|f| BASE32_NOPAD.decode(f.rsplit(':').next().unwrap().as_bytes()).unwrap()).collect()
    }

    /// Frames carrying these pieces, numbered as listed.
    fn framed(pieces: &[&[u8]]) -> Vec<String> {
        let total = pieces.len();
        pieces
            .iter()
            .enumerate()
            .map(|(index, piece)| format!("UWUM1:ABCDEFGH:{}:{total}:{}", index + 1, BASE32_NOPAD.encode(piece)))
            .collect()
    }

    #[test]
    fn pieces_of_any_size_open() {
        let big = big_payload(6000);
        let expected = json(&big.clone().checked().unwrap());
        let plain = serde_json::to_vec(&big).unwrap();
        for size in [100, 356, CHUNK_BYTES] {
            let frames = seal_bytes(&plain, &code(), &RANDOM, size).unwrap();
            assert_eq!(frames.len(), joined(&frames).len().div_ceil(size), "{size}");
            assert_eq!(json(&collect(&frames).open(&code()).unwrap()), expected, "{size}");
        }
        // Pieces of different sizes within one transfer.
        let blob = joined(&seal_bytes(&plain, &code(), &RANDOM, CHUNK_BYTES).unwrap());
        let (first, rest) = blob.split_at(1);
        let mut pieces = vec![first];
        pieces.extend(rest.chunks(CHUNK_BYTES - 7));
        assert_eq!(json(&collect(&framed(&pieces)).open(&code()).unwrap()), expected);
    }

    #[test]
    fn pieces_under_swapped_numbers_open_nothing() {
        let plain = serde_json::to_vec(&big_payload(2000)).unwrap();
        let blob = joined(&seal_bytes(&plain, &code(), &RANDOM, 100).unwrap());
        let mut pieces: Vec<&[u8]> = blob.chunks(100).collect();
        assert!(collect(&framed(&pieces)).open(&code()).is_ok());
        // The first piece holds salt and nonce; swapping two later ones only moves ciphertext.
        pieces.swap(1, 2);
        assert_eq!(collect(&framed(&pieces)).open(&code()).unwrap_err(), TransferError::WrongCode);
    }

    #[test]
    fn collected_pieces_stay_within_the_limit() {
        let piece = [1; CHUNK_BYTES];
        let frames = framed(&vec![&piece[..]; MAX_FRAMES]);
        let fitting = MAX_SEALED / CHUNK_BYTES;
        let mut collector = collect(&frames[..fitting]);
        assert_eq!(collector.add(&frames[fitting]).unwrap_err(), TransferError::TooBig);
        // A code seen before still changes nothing.
        assert_eq!(collector.add(&frames[0]).unwrap(), Progress { received: fitting, total: MAX_FRAMES });
    }

    #[test]
    fn changed_content_and_wrong_codes_open_nothing() {
        let frames = seal_with(&payload(), &code(), &RANDOM).unwrap();
        let (head, data) = frames[0].rsplit_once(':').unwrap();
        let blob = BASE32_NOPAD.decode(data.as_bytes()).unwrap();
        // One flipped bit in the salt, the nonce, the ciphertext and the tag.
        for position in [0, SALT_BYTES, SALT_BYTES + NONCE_BYTES, blob.len() - 1] {
            let mut changed = blob.clone();
            changed[position] ^= 1;
            let frame = format!("{head}:{}", BASE32_NOPAD.encode(&changed));
            assert_eq!(collect(&[frame]).open(&code()).unwrap_err(), TransferError::WrongCode, "{position}");
        }
        let cut = |length: usize| format!("{head}:{}", BASE32_NOPAD.encode(&blob[..length]));
        assert_eq!(collect(&[cut(blob.len() - 1)]).open(&code()).unwrap_err(), TransferError::WrongCode);
        let shortest = SALT_BYTES + NONCE_BYTES + TAG_BYTES;
        assert_eq!(collect(&[cut(shortest)]).open(&code()).unwrap_err(), TransferError::Damaged);

        let collector = collect(&frames);
        let wrong = TransferCode::generate().unwrap();
        assert_eq!(collector.open(&wrong).unwrap_err(), TransferError::WrongCode);
        assert!(collector.open(&code()).is_ok(), "the right code still works afterwards");
    }

    #[test]
    fn too_much_is_refused_on_both_sides() {
        // Compresses too badly for 64 codes.
        assert_eq!(seal(&big_payload(80_000)).unwrap_err(), TransferError::TooBig);
        // Compresses well, but is too big once unpacked.
        let mut flat = big_payload(1);
        flat.signatures[0].html = "a".repeat(MAX_PLAIN);
        assert_eq!(seal(&flat).unwrap_err(), TransferError::TooBig);
        // A bomb sealed by someone else, with a code they tell the person.
        let bomb = seal_bytes(&vec![b' '; 20 * MAX_PLAIN], &code(), &RANDOM, CHUNK_BYTES).unwrap();
        assert!(bomb.len() < MAX_FRAMES);
        assert_eq!(collect(&bomb).open(&code()).unwrap_err(), TransferError::TooBig);
    }

    #[test]
    fn foreign_content_is_checked_and_not_quoted() {
        let refused = |plain: &[u8]| {
            let frames = seal_bytes(plain, &code(), &RANDOM, CHUNK_BYTES).unwrap();
            collect(&frames).open(&code()).unwrap_err()
        };
        let data = TransferError::Content { field: "data", number: 0 };
        assert_eq!(refused(b"no JSON, secret-word"), data);
        assert_eq!(refused(br#"{"accounts":"secret-word"}"#), data);
        assert_eq!(refused(format!("{}{}", "[".repeat(10_000), "]".repeat(10_000)).as_bytes()), data);
        let nested = format!(r#"{{"accounts":[],"settings":{{"theme":{}{}}}}}"#, "[".repeat(500), "]".repeat(500));
        assert_eq!(refused(nested.as_bytes()), data);
        assert!(!refused(br#"{"accounts":"secret-word"}"#).to_string().contains("secret-word"));

        // Valid JSON that doesn't pass the checks.
        let mut hostile = payload();
        hostile.accounts.push(account("rin@example.org"));
        hostile.accounts[1].imap.host = "evil.example/secret-word".into();
        let error = refused(&serde_json::to_vec(&hostile).unwrap());
        assert_eq!(error, TransferError::Content { field: "server", number: 2 });
        assert!(!error.to_string().contains("secret-word"));
    }

    /// Frames of version 1 made by an independent implementation (Node.js: `deflateRawSync`,
    /// `pbkdf2Sync`, `aes-256-gcm`), so the format can't change unnoticed.
    #[test]
    fn version_1_stays_readable() {
        let frame = "UWUM1:AEBAGBAF:1:1:AAAQEAYEAUDAOCAJBIFQYDIOB5SGKZTHNBUWU23MNVXG74JNWCUS4VQUB7DRNDWP67WHZ2QNYZ3TJKZSORBZCDKDD2T6YNIOHNU7MNGRMEQXTACOFDZM5DCPEYSOIBL2Y7Y646B5RXMPPNFD7VHOS6WZ524YCZMN3QIFYIVNDB5XHNBYHSTI53NHKJ3S2OC2TZQBXC7PLA5NZQXJ4AFV6XI4TWY2WTOSD4ZUK2PHW4LAOE6ZINNNTYNRFYO3IUOS7F77PJEOQPJHLLTBGVJPXNKHGUOLF2A3VCHUID6PQSJVWQZXLRHUBIQUCKO2QXPICJ66RZVJBY3RHGMN7J47OOGUIBMY777MF2APN7WJ7LEBQEPMYIVCLXJYO3NW5FEFNX7SLBY6";
        let opened = collect(&[frame.to_string()]).open(&code()).unwrap();
        assert_eq!(opened.accounts.len(), 1);
        assert_eq!(opened.accounts[0].email, "miku@example.org");
        assert_eq!(opened.accounts[0].password.as_ref().unwrap().expose(), "correct horse battery");
        assert_eq!(opened.settings["theme"], "dark");
    }
}
