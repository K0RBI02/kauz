//! Fude – Tauri-Backend.
//!
//! JavaScript meldet sich bei Supabase an und reicht die Session per `set_session` an Rust
//! weiter. Rust verbindet die lokale PowerSync-Datenbank mit dem PowerSync-Service
//! (Download) und schreibt lokale Änderungen per PostgREST nach Supabase (Upload).

mod connector;

use std::sync::{Arc, RwLock};

use connector::{Session, SessionState, SupabaseAuthenticator, SupabaseUploader};
use powersync::SyncOptions;
use tauri::{AppHandle, Manager, Runtime};
use tauri_plugin_powersync::{PowerSyncExt, PowerSyncOptions};

/// HTTP-Client mit gebündelten Root-Zertifikaten.
///
/// Auf Android lehnt der Standard-Verifier Let's-Encrypt-Zertifikate ab (fehlender
/// OCSP-Responder). Mit festen Webpki-Roots verhält sich der Client auf allen Plattformen gleich.
fn http_client() -> reqwest::Client {
    let certs = webpki_root_certs::TLS_SERVER_ROOT_CERTS
        .iter()
        .filter_map(|der| reqwest::Certificate::from_der(der.as_ref()).ok());

    reqwest::Client::builder()
        .tls_certs_only(certs)
        .build()
        .expect("HTTP-Client konnte nicht gebaut werden")
}

#[tauri::command]
fn set_session(state: tauri::State<'_, SessionState>, session: Option<Session>) {
    *state.0.write().unwrap() = session;
}

#[tauri::command]
async fn connect<R: Runtime>(
    app: AppHandle<R>,
    state: tauri::State<'_, SessionState>,
    client: tauri::State<'_, reqwest::Client>,
    handle: usize,
) -> Result<(), String> {
    let endpoint = state
        .0
        .read()
        .unwrap()
        .as_ref()
        .map(|s| s.powersync_url.clone())
        .ok_or("Keine Session gesetzt")?;

    let database = app
        .powersync()
        .database_from_javascript_handle(handle)
        .map_err(|e| e.to_string())?;

    let auth = SupabaseAuthenticator::new(app.clone(), state.0.clone());
    let uploader = SupabaseUploader::new(app.clone(), database.clone(), state.0.clone(), client.inner().clone());

    database
        .connect(SyncOptions::new(&endpoint, auth, uploader))
        .await;
    Ok(())
}

#[tauri::command]
async fn disconnect<R: Runtime>(app: AppHandle<R>, handle: usize) -> Result<(), String> {
    let database = app
        .powersync()
        .database_from_javascript_handle(handle)
        .map_err(|e| e.to_string())?;
    database.disconnect().await;
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let client = http_client();

    tauri::Builder::default()
        .plugin(
            tauri_plugin_log::Builder::new()
                .level(log::LevelFilter::Info)
                .build(),
        )
        .plugin(tauri_plugin_powersync::init_with_options(
            PowerSyncOptions::default().with_http_client(client.clone()),
        ))
        // Diktat: am PC whisper.cpp (Modell wird beim ersten Mal geladen), am Handy die
        // Spracherkennung von Android
        .plugin(tauri_plugin_stt::init())
        .setup(move |app| {
            app.manage(SessionState(Arc::new(RwLock::new(None))));
            app.manage(client);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![set_session, connect, disconnect])
        .run(tauri::generate_context!())
        .expect("Fehler beim Starten von Fude");
}
