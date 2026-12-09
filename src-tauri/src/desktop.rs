//! Einbindung ins Betriebssystem am PC: Symbol im Infobereich (Tray), globale Schnelltaste,
//! Weiterlaufen beim Schließen, Start minimiert (Autostart).

use std::sync::atomic::{AtomicBool, Ordering};

static CLOSE_TO_TRAY: AtomicBool = AtomicBool::new(false);

/// Einstellung „Beim Schließen im Infobereich weiterlaufen“ (kommt aus der Oberfläche).
#[tauri::command]
pub fn set_close_to_tray(on: bool) {
    CLOSE_TO_TRAY.store(on, Ordering::Relaxed);
}

#[cfg(desktop)]
mod imp {
    use super::CLOSE_TO_TRAY;
    use std::sync::atomic::Ordering;
    use tauri::{
        menu::{Menu, MenuItem, PredefinedMenuItem},
        tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
        App, AppHandle, Emitter, Manager, Runtime, WindowEvent,
    };
    use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

    /// Fenster zeigen und nach vorne holen.
    pub fn show<R: Runtime>(app: &AppHandle<R>) {
        if let Some(w) = app.get_webview_window("main") {
            let _ = w.show();
            let _ = w.unminimize();
            let _ = w.set_focus();
        }
    }

    /// Strg+Alt+N: Schnellnotiz von überall.
    pub fn shortcut_plugin<R: Runtime>() -> tauri::plugin::TauriPlugin<R> {
        tauri_plugin_global_shortcut::Builder::new()
            .with_handler(|app, _sc, ev| {
                if ev.state() == ShortcutState::Pressed {
                    show(app);
                    let _ = app.emit("fude-action", "quick-note");
                }
            })
            .build()
    }

    pub fn setup<R: Runtime>(app: &mut App<R>) -> tauri::Result<()> {
        let h = app.handle().clone();

        let sc = Shortcut::new(Some(Modifiers::CONTROL | Modifiers::ALT), Code::KeyN);
        if let Err(e) = h.global_shortcut().register(sc) {
            log::warn!("Schnelltaste Strg+Alt+N nicht verfügbar: {e}");
        }

        let open = MenuItem::with_id(&h, "open", "Fude öffnen", true, None::<&str>)?;
        let note = MenuItem::with_id(&h, "quick-note", "Schnellnotiz", true, Some("CmdOrCtrl+Alt+N"))?;
        let page = MenuItem::with_id(&h, "new-doc", "Neues Dokument", true, None::<&str>)?;
        let rec = MenuItem::with_id(&h, "record", "Protokoll aufnehmen", true, None::<&str>)?;
        let quit = MenuItem::with_id(&h, "quit", "Fude beenden", true, None::<&str>)?;
        let sep = PredefinedMenuItem::separator(&h)?;
        let sep2 = PredefinedMenuItem::separator(&h)?;
        let menu = Menu::with_items(&h, &[&open, &sep, &note, &page, &rec, &sep2, &quit])?;

        let mut tray = TrayIconBuilder::with_id("fude")
            .tooltip("Fude")
            .menu(&menu)
            .show_menu_on_left_click(false)
            .on_menu_event(|app, ev| match ev.id().as_ref() {
                "quit" => app.exit(0),
                "open" => show(app),
                id => {
                    show(app);
                    let _ = app.emit("fude-action", id.to_string());
                }
            })
            .on_tray_icon_event(|tray, ev| {
                if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = ev {
                    show(tray.app_handle());
                }
            });
        if let Some(icon) = app.default_window_icon() {
            tray = tray.icon(icon.clone());
        }
        tray.build(app)?;

        if let Some(w) = app.get_webview_window("main") {
            // Autostart: unsichtbar starten, nur im Infobereich
            if std::env::args().any(|a| a == "--minimized") {
                let _ = w.hide();
            }
            let w2 = w.clone();
            w.on_window_event(move |ev| {
                if let WindowEvent::CloseRequested { api, .. } = ev {
                    if CLOSE_TO_TRAY.load(Ordering::Relaxed) {
                        api.prevent_close();
                        let _ = w2.hide();
                    }
                }
            });
        }
        Ok(())
    }
}

#[cfg(desktop)]
pub use imp::{setup, shortcut_plugin};
