//! Receiving a QR transfer (`uwumail_core::transfer`) on this device. The page hands over the text of
//! each scanned code, the code the person typed and the positions of the mailboxes to add. It gets
//! back how far scanning is, a preview and a result, all without passwords: the opened transfer stays
//! in the engine. Nothing here is logged.

use tauri::State;
use uwumail_core::engine::{TransferFailure, TransferImport, TransferPreview};
use uwumail_core::transfer::Progress;
use uwumail_core::{Engine, Error};

/// Takes the text of one scanned QR code.
#[tauri::command]
pub async fn transfer_add_frame(engine: State<'_, Engine>, text: String) -> Result<Progress, TransferFailure> {
    engine.add_transfer_frame(&text).await
}

/// Opens the scanned codes with the code the person typed.
#[tauri::command]
pub async fn transfer_open(engine: State<'_, Engine>, code: String) -> Result<TransferPreview, TransferFailure> {
    engine.open_transfer(&code).await
}

/// Adds the chosen mailboxes of the preview `number`; the list may be empty.
#[tauri::command]
pub async fn transfer_import(
    engine: State<'_, Engine>,
    number: String,
    chosen: Vec<usize>,
) -> Result<TransferImport, TransferFailure> {
    engine.import_transfer(&number, chosen).await
}

/// Forgets what was scanned and what waits to be imported.
#[tauri::command]
pub async fn transfer_cancel(engine: State<'_, Engine>) -> Result<(), Error> {
    engine.cancel_transfer().await;
    Ok(())
}
