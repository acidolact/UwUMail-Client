//! Showing the QR codes of a settings transfer (`uwumail_core::transfer`). With the code that goes
//! with them they give the mailbox passwords, so the page gets them only after the person confirmed
//! outside of it, and only with the window out of screenshots where the system can do that. The
//! order is the engine's (`Engine::show_transfer`). Nothing here is logged.

use serde_json::{Map, Value};
use tauri::{AppHandle, State, WebviewWindow};
use uwumail_core::engine::{TransferChoice, TransferFailure};
use uwumail_core::transfer::{TransferScreen, TransferView};
use uwumail_core::{Engine, Error};

use crate::{DialogLanguage, dialog_language, platform};

/// New QR codes under a new one-time code, or null when the person didn't confirm. The page calls
/// `transfer_hide` once it shows neither the codes nor the code anymore.
#[tauri::command]
pub async fn transfer_show(
    app: AppHandle,
    window: WebviewWindow,
    engine: State<'_, Engine>,
    choice: TransferChoice,
    settings: Map<String, Value>,
) -> Result<Option<TransferView>, TransferFailure> {
    engine.show_transfer(&Shown { app, window }, choice, settings).await
}

/// The page shows nothing of a transfer anymore: screenshots work again.
#[tauri::command]
pub async fn transfer_hide(window: WebviewWindow) -> Result<(), Error> {
    protect_window(&window, false).await?;
    Ok(())
}

/// The window that is going to show a transfer.
struct Shown {
    app: AppHandle,
    window: WebviewWindow,
}

impl TransferScreen for Shown {
    async fn confirm(&self, passwords: bool) -> Result<bool, Error> {
        ask_person(&self.app, passwords).await
    }

    async fn protect(&self, on: bool) -> Result<bool, Error> {
        protect_window(&self.window, on).await
    }
}

/// What the person is asked, in the system's language like the other native questions.
struct Question {
    title: &'static str,
    text: &'static str,
    ok: &'static str,
    cancel: &'static str,
}

fn question(passwords: bool) -> Question {
    match dialog_language(&sys_locale::get_locale().unwrap_or_default()) {
        DialogLanguage::German => Question {
            title: "QR-Codes zur Übertragung anzeigen?",
            text: if passwords {
                "Wer die QR-Codes und den zugehörigen Code bekommt, kommt an deine E-Mails: Die Passwörter deiner Postfächer stecken darin. Mach nur weiter, wenn du das selbst gestartet hast und niemand zusieht."
            } else {
                "Die QR-Codes enthalten deine Postfächer und Einstellungen, ohne Passwörter. Mach nur weiter, wenn du das selbst gestartet hast und niemand zusieht."
            },
            ok: "Anzeigen",
            cancel: "Nicht anzeigen",
        },
        DialogLanguage::Russian => Question {
            title: "Показать QR-коды для переноса?",
            text: if passwords {
                "Тот, кто получит QR-коды и код к ним, получит доступ к вашей почте: в них пароли ваших ящиков. Продолжайте, только если вы сами это начали и никто не смотрит на экран."
            } else {
                "В QR-кодах ваши ящики и настройки, без паролей. Продолжайте, только если вы сами это начали и никто не смотрит на экран."
            },
            ok: "Показать",
            cancel: "Не показывать",
        },
        DialogLanguage::English => Question {
            title: "Show the transfer QR codes?",
            text: if passwords {
                "Whoever gets the QR codes and the code that goes with them can get into your mail: your mailbox passwords are in there. Continue only if you started this yourself and nobody else is watching."
            } else {
                "The QR codes carry your mailboxes and settings, without passwords. Continue only if you started this yourself and nobody else is watching."
            },
            ok: "Show",
            cancel: "Don't show",
        },
    }
}

/// A native yes/no question, answered by the person, not by the web page.
async fn ask(app: &AppHandle, passwords: bool) -> Result<bool, Error> {
    let question = question(passwords);
    platform::confirm(app, question.title, question.text.to_string(), question.ok, question.cancel).await
}

/// Computers: an explicit yes in a native dialog.
#[cfg(desktop)]
async fn ask_person(app: &AppHandle, passwords: bool) -> Result<bool, Error> {
    ask(app, passwords).await
}

/// Android: the phone's unlock screen; the native question only on a phone without a screen lock.
/// Anything but a successful unlock is a no.
#[cfg(target_os = "android")]
async fn ask_person(app: &AppHandle, passwords: bool) -> Result<bool, Error> {
    if android_answer("deviceSecure", serde_json::json!({})).await? {
        Ok(unlock(app, passwords).await?.is_ok())
    } else {
        ask(app, passwords).await
    }
}

/// iPhone and iPad: the unlock screen; the native question only when no passcode is set.
#[cfg(target_os = "ios")]
async fn ask_person(app: &AppHandle, passwords: bool) -> Result<bool, Error> {
    use tauri::plugin::mobile::PluginInvokeError;
    use tauri_plugin_biometric::Error as UnlockError;

    match unlock(app, passwords).await? {
        Ok(()) => Ok(true),
        Err(UnlockError::PluginInvoke(PluginInvokeError::InvokeRejected(refused)))
            if refused.code.as_deref() == Some("passcodeNotSet") =>
        {
            ask(app, passwords).await
        }
        Err(_) => Ok(false),
    }
}

/// The phone's own unlock screen: fingerprint, face or PIN. The inner result is the person's.
#[cfg(mobile)]
async fn unlock(app: &AppHandle, passwords: bool) -> Result<tauri_plugin_biometric::Result<()>, Error> {
    use tauri_plugin_biometric::{AuthOptions, BiometricExt};

    let app = app.clone();
    let question = question(passwords);
    // The plugin blocks until the person answers.
    tauri::async_runtime::spawn_blocking(move || {
        let options = AuthOptions {
            allow_device_credential: true,
            title: Some(question.title.to_string()),
            ..Default::default()
        };
        app.biometric().authenticate(question.text.to_string(), options)
    })
    .await
    .map_err(|e| Error::internal(format!("The unlock screen failed: {e}")))
}

/// Windows and macOS leave the window out of screenshots and screen recordings.
#[cfg(any(windows, target_os = "macos"))]
async fn protect_window(window: &WebviewWindow, on: bool) -> Result<bool, Error> {
    window.set_content_protected(on).map_err(|e| Error::internal(format!("Couldn't protect the window: {e}")))?;
    Ok(true)
}

/// Android: no screenshots, recordings or Recents preview, and the screen stays on meanwhile.
#[cfg(target_os = "android")]
async fn protect_window(_window: &WebviewWindow, on: bool) -> Result<bool, Error> {
    if !android_answer("secureScreen", serde_json::json!({ "on": on })).await? {
        return Err(Error::internal("UwUMail couldn't protect the screen."));
    }
    Ok(true)
}

/// Linux, iPhone and iPad can't keep a window out of screenshots; the page says so.
#[cfg(not(any(windows, target_os = "macos", target_os = "android")))]
async fn protect_window(_window: &WebviewWindow, _on: bool) -> Result<bool, Error> {
    Ok(false)
}

/// A yes or no from the Kotlin side, asked off the async threads: it may wait for the window.
#[cfg(target_os = "android")]
async fn android_answer(method: &'static str, payload: Value) -> Result<bool, Error> {
    let answer = tauri::async_runtime::spawn_blocking(move || uwumail_android::call(method, &payload))
        .await
        .map_err(|e| Error::internal(format!("The Android call failed: {e}")))??;
    Ok(answer.as_deref() == Some("true"))
}
