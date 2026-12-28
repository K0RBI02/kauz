//! Kauz – Tauri-Backend.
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

    log::info!("Verbinde mit PowerSync: {endpoint}");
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

mod desktop;
mod pdf;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let client = http_client();

    let builder = tauri::Builder::default();

    // Am PC nur eine Kauz-Instanz: Ein Klick auf einen kauz://-Link landet im offenen Fenster.
    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
        use tauri::Manager;
        // Fenster auch dann zeigen, wenn es im Infobereich versteckt ist (Schließen in den
        // Infobereich, Autostart minimiert) – sonst „öffnet sich“ Kauz scheinbar nicht.
        if let Some(w) = app.get_webview_window("main") {
            let _ = w.show();
            let _ = w.unminimize();
            let _ = w.set_focus();
        }
    }));

    // Am PC: Fenster merkt Größe/Position, Schnelltaste, Autostart
    #[cfg(desktop)]
    let builder = builder
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec!["--minimized"]),
        ))
        .plugin(desktop::shortcut_plugin());

    builder
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_deep_link::init())
        // Clicks on links are handled in src/lib/links.ts
        .plugin(tauri_plugin_opener::Builder::new().open_js_links_on_click(false).build())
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
        .plugin(tauri_plugin_dictate::init())
        .setup(move |app| {
            // Ordner für die lokale Datenbank anlegen. SQLite legt keine Ordner an, und bei
            // einer frischen Installation (z. B. Windows) gibt es ihn noch nicht.
            if let Ok(dir) = app.path().app_data_dir() {
                if let Err(e) = std::fs::create_dir_all(&dir) {
                    log::error!("Datenordner {} nicht anlegbar: {e}", dir.display());
                }
                take_over_old_data(&dir);
            }
            app.manage(SessionState(Arc::new(RwLock::new(None))));
            #[cfg(desktop)]
            desktop::setup(app)?;
            app.manage(client);
            // kauz:// unter Linux und Windows auch im Entwicklungsmodus registrieren
            #[cfg(any(target_os = "linux", target_os = "windows"))]
            {
                use tauri_plugin_deep_link::DeepLinkExt;
                let _ = app.deep_link().register_all();
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            set_session,
            connect,
            disconnect,
            desktop::set_close_to_tray,
            pdf::save_pdf,
            pdf::print_doc
        ])
        .run(tauri::generate_context!())
        .expect("Fehler beim Starten von Kauz");
}

/// Umstieg Fude → Kauz (neue App-Kennung, neuer Datenordner): Die lokale Datenbank aus dem
/// alten Ordner einmalig übernehmen, damit noch nicht hochgeladene Änderungen erhalten
/// bleiben und nicht alles neu geladen werden muss. Der alte Ordner bleibt unangetastet.
fn take_over_old_data(dir: &std::path::Path) {
    let Some(parent) = dir.parent() else { return };
    let old = parent.join("dev.k0rbi02.fude");
    let new_db = dir.join("kauz.db");
    if new_db.exists() || !old.join("fude.db").exists() {
        return;
    }
    for (from, to) in [("fude.db", "kauz.db"), ("fude.db-wal", "kauz.db-wal"), ("fude.db-shm", "kauz.db-shm")] {
        let src = old.join(from);
        if src.exists() {
            if let Err(e) = std::fs::copy(&src, dir.join(to)) {
                log::error!("Übernahme von {} fehlgeschlagen: {e}", src.display());
            }
        }
    }
    log::info!("Lokale Daten aus {} übernommen", old.display());
}
