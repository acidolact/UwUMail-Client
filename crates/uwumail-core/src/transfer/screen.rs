//! Showing a transfer on this device: the QR codes drawn as squares, the code to type on the other
//! device, and what has to happen before any of it exists. Only the app around the engine can ask
//! the person and protect the window ([`TransferScreen`]); the order is decided here. The texts of
//! the QR codes don't leave the engine, and nothing here is logged.

use qrcodegen::{QrCode, QrCodeEcc};
use serde::Serialize;
use serde_json::{Map, Value};

use super::TransferError;
use crate::engine::{TransferChoice, TransferExport, TransferFailure, TransferNote};
use crate::{Engine, Error};

/// One QR code as squares, without the quiet zone around it.
#[derive(Serialize)]
pub struct QrImage {
    /// Squares in a row, and rows.
    pub size: usize,
    /// `size` rows of `size` characters, `1` dark and `0` light.
    pub rows: Vec<String>,
}

/// A transfer as the app shows it.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TransferView {
    /// `XXXX-XXXX-XXXX-XXXX`, typed on the other device. Never on screen together with the codes.
    pub code: String,
    /// The QR codes in order.
    pub codes: Vec<QrImage>,
    /// What stays on this device.
    pub notes: Vec<TransferNote>,
    /// Whether the system keeps the window out of screenshots meanwhile.
    pub screen_protected: bool,
}

/// Counts only: neither the code nor a name belongs in a log.
impl std::fmt::Debug for TransferView {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("TransferView")
            .field("codes", &self.codes.len())
            .field("notes", &self.notes.len())
            .field("screen_protected", &self.screen_protected)
            .finish_non_exhaustive()
    }
}

/// What only the app around the engine can do before QR codes show.
pub trait TransferScreen: Sync {
    /// Asks the person, outside the web page, to confirm: the phone's unlock screen where there is
    /// one, else a native question. `passwords` says whether passwords are going to travel.
    fn confirm(&self, passwords: bool) -> impl Future<Output = Result<bool, Error>> + Send;

    /// Keeps the window out of screenshots (`on`), or lets it back in. `Ok(false)` where the
    /// system can't; an error where it can but didn't.
    fn protect(&self, on: bool) -> impl Future<Output = Result<bool, Error>> + Send;
}

impl Engine {
    /// Has the person confirm, protects the window and then seals a new transfer under a new
    /// one-time code. `None` when the person didn't confirm: then nothing was read or made. The
    /// window stays protected until the app calls [`TransferScreen::protect`] with `false`; after a
    /// failure that happens here.
    pub async fn show_transfer(
        &self,
        screen: &impl TransferScreen,
        choice: TransferChoice,
        settings: Map<String, Value>,
    ) -> Result<Option<TransferView>, TransferFailure> {
        if !screen.confirm(choice.passwords).await? {
            return Ok(None);
        }
        // Before there is anything to see.
        let protected = screen.protect(true).await?;
        let view = self.transfer_view(choice, settings, protected).await;
        if view.is_err() {
            // The person needs to hear why the transfer failed, not whether this worked.
            let _ = screen.protect(false).await;
        }
        view.map(Some)
    }

    async fn transfer_view(
        &self,
        choice: TransferChoice,
        settings: Map<String, Value>,
        screen_protected: bool,
    ) -> Result<TransferView, TransferFailure> {
        let export = self.export_transfer(choice, settings).await?;
        // Dozens of QR codes may have to be drawn.
        let view = tokio::task::spawn_blocking(move || view(export, screen_protected))
            .await
            .map_err(|_| Error::internal("The transfer couldn't be prepared."))??;
        Ok(view)
    }
}

fn view(export: TransferExport, screen_protected: bool) -> Result<TransferView, TransferError> {
    let TransferExport { sealed, notes } = export;
    let codes = sealed.frames.iter().map(|frame| draw(frame)).collect::<Result<_, _>>()?;
    Ok(TransferView { code: sealed.code.display(), codes, notes, screen_protected })
}

/// One frame as a QR code at error correction level M, which `MAX_FRAME_CHARS` is measured against.
fn draw(frame: &str) -> Result<QrImage, TransferError> {
    let qr = QrCode::encode_text(frame, QrCodeEcc::Medium).map_err(|_| TransferError::Unavailable)?;
    let side = 0..qr.size();
    let rows: Vec<String> =
        side.clone().map(|y| side.clone().map(|x| if qr.get_module(x, y) { '1' } else { '0' }).collect()).collect();
    Ok(QrImage { size: rows.len(), rows })
}

#[cfg(test)]
mod tests {
    use std::sync::{Arc, Mutex};

    use serde_json::json;

    use super::*;
    use crate::EngineOptions;
    use crate::secrets::MemorySecrets;
    use crate::transfer::{MAX_FRAME_CHARS, TransferCode};

    const ALL: TransferChoice = TransferChoice { passwords: true, signatures: true };

    /// Answers as told and writes down what it was asked. `None` means the call fails.
    struct Screen {
        confirms: Option<bool>,
        protects: Option<bool>,
        asked: Mutex<Vec<String>>,
    }

    impl Screen {
        fn new(confirms: Option<bool>, protects: Option<bool>) -> Self {
            Self { confirms, protects, asked: Mutex::default() }
        }

        fn asked(&self) -> Vec<String> {
            self.asked.lock().unwrap().clone()
        }
    }

    impl TransferScreen for Screen {
        async fn confirm(&self, passwords: bool) -> Result<bool, Error> {
            self.asked.lock().unwrap().push(format!("confirm {passwords}"));
            self.confirms.ok_or_else(|| Error::internal("No question."))
        }

        async fn protect(&self, on: bool) -> Result<bool, Error> {
            self.asked.lock().unwrap().push(format!("protect {on}"));
            self.protects.ok_or_else(|| Error::internal("No protection."))
        }
    }

    fn engine() -> (tempfile::TempDir, Engine) {
        let dir = tempfile::tempdir().unwrap();
        let engine = Engine::new(EngineOptions {
            data_dir: dir.path().to_path_buf(),
            secrets: Arc::new(MemorySecrets::default()),
            open_url: Arc::new(|_| {}),
            recognizer: None,
        })
        .unwrap();
        (dir, engine)
    }

    fn settings() -> Map<String, Value> {
        json!({ "theme": "dark" }).as_object().unwrap().clone()
    }

    #[test]
    fn the_longest_frame_fits_a_qr_code_of_version_20_at_most() {
        let head = "UWUM1:ABCDEFGH:99:99:";
        let frame = format!("{head}{}", "A".repeat(MAX_FRAME_CHARS - head.len()));
        let image = draw(&frame).unwrap();
        // Version 20 has 97 squares a side; as bytes instead of alphanumeric it wouldn't fit.
        assert!((21..=97).contains(&image.size), "{}", image.size);
        assert_eq!(image.rows.len(), image.size);
        assert!(image.rows.iter().all(|row| row.len() == image.size && row.bytes().all(|b| b == b'0' || b == b'1')));
        // The finder patterns in three corners, each with its light border.
        assert!(image.rows[0].starts_with("11111110") && image.rows[0].ends_with("01111111"));
        assert!(image.rows[image.size - 1].starts_with("11111110"));
        assert!(draw(&"A".repeat(5000)).is_err());
    }

    #[tokio::test]
    async fn the_window_is_protected_and_the_view_carries_no_frame_text() {
        let (_dir, engine) = engine();
        let screen = Screen::new(Some(true), Some(true));
        let view = engine.show_transfer(&screen, ALL, settings()).await.unwrap().unwrap();
        // Protected before the transfer is made, and still protected afterwards.
        assert_eq!(screen.asked(), ["confirm true", "protect true"]);
        assert!(view.screen_protected);
        assert!(TransferCode::parse(&view.code).is_ok());
        assert!(!view.codes.is_empty());
        assert!(!format!("{view:?}").contains(&view.code));
        let sent = serde_json::to_value(&view).unwrap();
        let keys: Vec<&str> = sent.as_object().unwrap().keys().map(String::as_str).collect();
        assert_eq!(keys, ["code", "codes", "notes", "screenProtected"]);
        assert_eq!(sent["codes"][0]["rows"].as_array().unwrap().len(), view.codes[0].size);
        assert!(!sent.to_string().contains("UWUM"));

        let again = engine.show_transfer(&screen, ALL, settings()).await.unwrap().unwrap();
        assert_ne!(again.code, view.code);
    }

    #[tokio::test]
    async fn a_system_that_cannot_protect_the_window_is_named() {
        let (_dir, engine) = engine();
        let screen = Screen::new(Some(true), Some(false));
        let choice = TransferChoice { passwords: false, signatures: true };
        let view = engine.show_transfer(&screen, choice, settings()).await.unwrap().unwrap();
        assert!(!view.screen_protected);
        assert_eq!(screen.asked(), ["confirm false", "protect true"]);
    }

    #[tokio::test]
    async fn nothing_is_made_without_the_persons_yes() {
        let (_dir, engine) = engine();
        let refused = Screen::new(Some(false), Some(true));
        assert!(engine.show_transfer(&refused, ALL, settings()).await.unwrap().is_none());
        assert_eq!(refused.asked(), ["confirm true"]);

        let broken = Screen::new(None, Some(true));
        assert!(engine.show_transfer(&broken, ALL, settings()).await.is_err());
        assert_eq!(broken.asked(), ["confirm true"]);
    }

    #[tokio::test]
    async fn nothing_is_made_when_protecting_the_window_fails() {
        let (_dir, engine) = engine();
        let screen = Screen::new(Some(true), None);
        let failure = engine.show_transfer(&screen, ALL, settings()).await.unwrap_err();
        assert!(matches!(failure, TransferFailure::Engine(_)));
        assert_eq!(screen.asked(), ["confirm true", "protect true"]);
    }

    #[tokio::test]
    async fn a_failed_transfer_gives_the_window_back() {
        let (_dir, engine) = engine();
        // Random text barely compresses, so this is too much for the QR codes.
        let mut random = vec![0u8; 100_000];
        getrandom::fill(&mut random).unwrap();
        let text: String = random.iter().map(|byte| format!("{byte:02x}")).collect();
        let big = json!({ "templates": { "big": text } }).as_object().unwrap().clone();
        let screen = Screen::new(Some(true), Some(true));
        let failure = engine.show_transfer(&screen, ALL, big).await.unwrap_err();
        assert!(matches!(failure, TransferFailure::Transfer(TransferError::TooBig)));
        assert_eq!(screen.asked(), ["confirm true", "protect true", "protect false"]);
    }
}
