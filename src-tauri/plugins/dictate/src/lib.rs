//! Diktat am Handy: startet die Spracheingabe von Android (das bekannte Mikrofon-Fenster von
//! Google bzw. des Systems) und gibt den erkannten Text zurück. Am PC gibt es das nicht.

use serde_json::{json, Value};
use tauri::{
    plugin::{Builder, TauriPlugin},
    AppHandle, Runtime,
};

#[cfg(target_os = "android")]
use tauri::Manager;

#[cfg(target_os = "android")]
struct Handle<R: Runtime>(tauri::plugin::PluginHandle<R>);

#[tauri::command]
async fn available<R: Runtime>(app: AppHandle<R>) -> Result<Value, String> {
    #[cfg(target_os = "android")]
    {
        let h = app.state::<Handle<R>>();
        return h.0.run_mobile_plugin::<Value>("available", json!({})).map_err(|e| e.to_string());
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        Ok(json!({ "available": false }))
    }
}

#[tauri::command]
async fn listen<R: Runtime>(app: AppHandle<R>, language: Option<String>, prompt: Option<String>) -> Result<Value, String> {
    #[cfg(target_os = "android")]
    {
        let h = app.state::<Handle<R>>();
        return h
            .0
            .run_mobile_plugin::<Value>(
                "listen",
                json!({ "language": language.unwrap_or_else(|| "de-DE".into()), "prompt": prompt }),
            )
            .map_err(|e| e.to_string());
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = (app, language, prompt);
        Err("Diktat über die Android-Spracheingabe gibt es nur am Handy".into())
    }
}

/// Text aus „Teilen mit Kauz“ (Android), einmalig.
#[tauri::command]
async fn shared<R: Runtime>(app: AppHandle<R>) -> Result<Value, String> {
    #[cfg(target_os = "android")]
    {
        let h = app.state::<Handle<R>>();
        return h.0.run_mobile_plugin::<Value>("shared", json!({})).map_err(|e| e.to_string());
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        Ok(json!({ "text": "" }))
    }
}

/// Druckdialog von Android für die aktuelle Seite (dort auch „Als PDF speichern“).
#[tauri::command]
async fn print_page<R: Runtime>(app: AppHandle<R>, title: Option<String>) -> Result<Value, String> {
    #[cfg(target_os = "android")]
    {
        let h = app.state::<Handle<R>>();
        return h
            .0
            .run_mobile_plugin::<Value>("printPage", json!({ "title": title.unwrap_or_else(|| "Kauz".into()) }))
            .map_err(|e| e.to_string());
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = (app, title);
        Err("Nur am Handy".into())
    }
}

/// Seite direkt als PDF in „Downloads“ speichern und öffnen (Android, ohne Druckdialog).
#[tauri::command]
async fn save_pdf<R: Runtime>(app: AppHandle<R>, title: Option<String>) -> Result<Value, String> {
    #[cfg(target_os = "android")]
    {
        let h = app.state::<Handle<R>>();
        return h
            .0
            .run_mobile_plugin::<Value>("savePdf", json!({ "title": title.unwrap_or_else(|| "Kauz".into()) }))
            .map_err(|e| e.to_string());
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = (app, title);
        Err("Nur am Handy".into())
    }
}

/// PDF der Seite für die Vorschau in der App (Base64, Android).
#[tauri::command]
async fn preview_pdf<R: Runtime>(app: AppHandle<R>) -> Result<Value, String> {
    #[cfg(target_os = "android")]
    {
        let h = app.state::<Handle<R>>();
        return h.0.run_mobile_plugin::<Value>("previewPdf", json!({})).map_err(|e| e.to_string());
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        Err("Nur am Handy".into())
    }
}

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("dictate")
        .invoke_handler(tauri::generate_handler![available, listen, shared, print_page, save_pdf, preview_pdf])
        .setup(|_app, _api| {
            #[cfg(target_os = "android")]
            {
                let handle = _api.register_android_plugin("dev.k0rbi02.dictate", "DictatePlugin")?;
                _app.manage(Handle(handle));
            }
            Ok(())
        })
        .build()
}
