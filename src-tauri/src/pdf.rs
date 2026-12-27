//! Seite direkt als PDF speichern (PC). Kein Druckdialog: Die Webansicht schreibt die Seite mit
//! den Druck-Stilen der App (nur das Dokument, A4) in eine Datei unter „Downloads“, danach wird
//! sie im PDF-Programm geöffnet. Windows über WebView2 (PrintToPdf), Linux über WebKitGTK.

use std::path::{Path, PathBuf};
use std::sync::mpsc;
use std::time::Duration;
use tauri::{Manager, Runtime, WebviewWindow};

/// Freien Dateinamen in `dir` finden: „Titel.pdf“, sonst „Titel (2).pdf“ usw.
fn target(dir: &Path, title: &str) -> PathBuf {
    let clean: String = title
        .chars()
        .map(|c| if "\\/:*?\"<>|\n\r\t".contains(c) { ' ' } else { c })
        .collect::<String>()
        .trim()
        .chars()
        .take(80)
        .collect();
    let base = if clean.is_empty() { "Kauz".to_string() } else { clean };
    let mut p = dir.join(format!("{base}.pdf"));
    let mut n = 2;
    while p.exists() {
        p = dir.join(format!("{base} ({n}).pdf"));
        n += 1;
    }
    p
}

fn open_file(p: &Path) {
    // Im Standardprogramm öffnen. Unter Windows über ShellExecute (opener) statt „cmd /C start“:
    // dort würde ein „&“ im Dateinamen (Dokumenttitel) als Befehlstrenner gelesen und ausgeführt.
    #[cfg(any(windows, target_os = "linux", target_os = "macos"))]
    if let Err(e) = opener::open(p) {
        log::warn!("PDF nicht geöffnet: {e}");
    }
    #[cfg(not(any(windows, target_os = "linux", target_os = "macos")))]
    let _ = p;
}

#[tauri::command]
pub async fn save_pdf<R: Runtime>(window: WebviewWindow<R>, title: String) -> Result<String, String> {
    let dir = window
        .app_handle()
        .path()
        .download_dir()
        .map_err(|e| format!("Downloads-Ordner nicht gefunden: {e}"))?;
    let _ = std::fs::create_dir_all(&dir);
    let path = target(&dir, &title);
    let (tx, rx) = mpsc::channel::<Result<(), String>>();
    write(&window, path.clone(), tx)?;
    let res = tauri::async_runtime::spawn_blocking(move || {
        rx.recv_timeout(Duration::from_secs(60))
            .unwrap_or_else(|_| Err("Zeitüberschreitung beim Schreiben".into()))
    })
    .await
    .map_err(|e| e.to_string())?;
    res?;
    open_file(&path);
    Ok(path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default())
}

/// Druck-PDFs von früher (älter als ein Tag) wegräumen, damit sich im Temp-Ordner nichts ansammelt.
#[cfg(windows)]
fn clean_old(dir: &Path) {
    let Ok(list) = std::fs::read_dir(dir) else { return };
    let day = Duration::from_secs(24 * 3600);
    for e in list.flatten() {
        let old = e
            .metadata()
            .and_then(|m| m.modified())
            .ok()
            .and_then(|t| t.elapsed().ok())
            .is_some_and(|age| age > day);
        if old {
            let _ = std::fs::remove_file(e.path());
        }
    }
}

/// Drucken unter Windows: Der Druckdialog der Webansicht lässt die Fußzeile (Kauz-Logo, „Seite x
/// von y“) weg. Darum wird erst wie beim PDF-Export ein PDF geschrieben (dort stimmt alles), dann in
/// einem eigenen Fenster gezeigt und dessen Druckdialog geöffnet. Gedruckt wird so genau das PDF.
#[cfg(windows)]
#[tauri::command]
pub async fn print_doc<R: Runtime>(window: WebviewWindow<R>, title: String) -> Result<(), String> {
    use tauri::webview::PageLoadEvent;
    use tauri::{WebviewUrl, WebviewWindowBuilder};
    let dir = std::env::temp_dir().join("Kauz-Druck");
    let _ = std::fs::create_dir_all(&dir);
    clean_old(&dir);
    let path = target(&dir, &title);
    let (tx, rx) = mpsc::channel::<Result<(), String>>();
    write(&window, path.clone(), tx)?;
    let res = tauri::async_runtime::spawn_blocking(move || {
        rx.recv_timeout(Duration::from_secs(60))
            .unwrap_or_else(|_| Err("Zeitüberschreitung beim Schreiben".into()))
    })
    .await
    .map_err(|e| e.to_string())?;
    res?;
    let url = tauri::Url::from_file_path(&path).map_err(|_| "Pfad für den Druck ungültig".to_string())?;
    let label = format!("druck{}", std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0));
    let shown = WebviewWindowBuilder::new(window.app_handle(), label, WebviewUrl::External(url))
        .title(format!("Drucken – {}", if title.is_empty() { "Kauz" } else { title.as_str() }))
        .inner_size(900.0, 1000.0)
        .on_page_load(|w, p| {
            if p.event() != PageLoadEvent::Finished {
                return;
            }
            // dem PDF-Betrachter einen Moment zum Aufbauen geben, dann Druckdialog öffnen
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_millis(900));
                let _ = w.with_webview(|pv| unsafe {
                    use webview2_com::Microsoft::Web::WebView2::Win32::{ICoreWebView2_16, COREWEBVIEW2_PRINT_DIALOG_KIND_BROWSER};
                    use windows::core::Interface;
                    if let Ok(core) = pv.controller().CoreWebView2() {
                        if let Ok(c16) = core.cast::<ICoreWebView2_16>() {
                            let _ = c16.ShowPrintUI(COREWEBVIEW2_PRINT_DIALOG_KIND_BROWSER);
                        }
                    }
                });
            });
        })
        .build();
    if shown.is_err() {
        // Notlösung: PDF im PDF-Programm öffnen, gedruckt wird dort
        open_file(&path);
    }
    Ok(())
}

/// Linux: WebKitGTK übernimmt die Ränder aus @page nicht (window.print() druckte bis an den
/// Papierrand). Darum den Druckdialog von GTK selbst öffnen, mit A4 und denselben Rändern wie
/// beim PDF. Wartet, bis gedruckt oder abgebrochen wurde, damit die Abschnittsauswahl so lange gilt.
#[cfg(target_os = "linux")]
#[tauri::command]
pub async fn print_doc<R: Runtime>(window: WebviewWindow<R>, _title: String) -> Result<(), String> {
    let (tx, rx) = mpsc::channel::<Result<(), String>>();
    window
        .with_webview(move |pv| {
            use webkit2gtk::PrintOperationExt;
            let op = webkit2gtk::PrintOperation::new(&pv.inner());
            let page = gtk::PageSetup::new();
            page.set_paper_size(&gtk::PaperSize::new(Some(gtk::PAPER_NAME_A4)));
            page.set_top_margin(18.0, gtk::Unit::Mm);
            page.set_bottom_margin(20.0, gtk::Unit::Mm);
            page.set_left_margin(20.0, gtk::Unit::Mm);
            page.set_right_margin(20.0, gtk::Unit::Mm);
            op.set_page_setup(&page);
            let t1 = tx.clone();
            op.connect_finished(move |_| {
                let _ = t1.send(Ok(()));
            });
            let t2 = tx.clone();
            op.connect_failed(move |_, e| {
                let _ = t2.send(Err(e.to_string()));
            });
            if op.run_dialog(None::<&gtk::Window>) == webkit2gtk::PrintOperationResponse::Cancel {
                let _ = tx.send(Ok(()));
            }
        })
        .map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || rx.recv_timeout(Duration::from_secs(600)).unwrap_or(Ok(())))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(not(any(windows, target_os = "linux")))]
#[tauri::command]
pub async fn print_doc<R: Runtime>(_window: WebviewWindow<R>, _title: String) -> Result<(), String> {
    Err("Nur unter Windows und Linux".into())
}

#[cfg(target_os = "linux")]
fn write<R: Runtime>(window: &WebviewWindow<R>, path: PathBuf, tx: mpsc::Sender<Result<(), String>>) -> Result<(), String> {
    window
        .with_webview(move |pv| {
            use webkit2gtk::PrintOperationExt;
            // Der „In Datei drucken“-Drucker von GTK heißt in der Systemsprache (z. B. „In Datei
            // drucken“); sein Name kommt aus der Übersetzung von GTK selbst.
            let printer = glib::dgettext(Some("gtk30"), "Print to File").to_string();
            let op = webkit2gtk::PrintOperation::new(&pv.inner());
            let s = gtk::PrintSettings::new();
            s.set_printer(&printer);
            s.set(gtk::PRINT_SETTINGS_OUTPUT_FILE_FORMAT, Some("pdf"));
            let uri = glib::filename_to_uri(&path, None).map(|u| u.to_string()).unwrap_or_default();
            s.set(gtk::PRINT_SETTINGS_OUTPUT_URI, Some(uri.as_str()));
            op.set_print_settings(&s);
            let page = gtk::PageSetup::new();
            page.set_paper_size(&gtk::PaperSize::new(Some(gtk::PAPER_NAME_A4)));
            // WebKitGTK übernimmt die Seitenränder aus @page nicht, daher hier wie im Druck-CSS
            page.set_top_margin(18.0, gtk::Unit::Mm);
            page.set_bottom_margin(20.0, gtk::Unit::Mm);
            page.set_left_margin(20.0, gtk::Unit::Mm);
            page.set_right_margin(20.0, gtk::Unit::Mm);
            op.set_page_setup(&page);
            let t1 = tx.clone();
            op.connect_finished(move |_| {
                let _ = t1.send(Ok(()));
            });
            op.connect_failed(move |_, e| {
                let _ = tx.send(Err(e.to_string()));
            });
            op.print();
        })
        .map_err(|e| e.to_string())
}

#[cfg(windows)]
fn write<R: Runtime>(window: &WebviewWindow<R>, path: PathBuf, tx: mpsc::Sender<Result<(), String>>) -> Result<(), String> {
    window
        .with_webview(move |pv| unsafe {
            use webview2_com::Microsoft::Web::WebView2::Win32::{
                ICoreWebView2Controller2, ICoreWebView2Environment6, ICoreWebView2_7, COREWEBVIEW2_COLOR,
            };
            use webview2_com::PrintToPdfCompletedHandler;
            use windows::core::{Interface, HSTRING};
            let run = || -> windows::core::Result<()> {
                let core = pv.controller().CoreWebView2()?;
                // Fensterfarbe beim PDF weiß, sonst scheint sie an den Seitenrändern durch; danach zurück
                let ctl: Option<ICoreWebView2Controller2> = pv.controller().cast().ok();
                let mut before = COREWEBVIEW2_COLOR { A: 255, R: 0xF2, G: 0xF3, B: 0xF1 };
                if let Some(c) = &ctl {
                    let _ = c.DefaultBackgroundColor(&mut before);
                    let _ = c.SetDefaultBackgroundColor(COREWEBVIEW2_COLOR { A: 255, R: 255, G: 255, B: 255 });
                }
                let restore = ctl.clone();
                let core7: ICoreWebView2_7 = core.cast()?;
                let env6: ICoreWebView2Environment6 = pv.environment().cast()?;
                let st = env6.CreatePrintSettings()?;
                st.SetShouldPrintHeaderAndFooter(false.into())?;
                st.SetShouldPrintBackgrounds(true.into())?;
                st.SetPageWidth(8.27)?;
                st.SetPageHeight(11.69)?;
                st.SetMarginTop(0.71)?;
                st.SetMarginBottom(0.71)?;
                st.SetMarginLeft(0.79)?;
                st.SetMarginRight(0.79)?;
                let t = tx.clone();
                let handler = PrintToPdfCompletedHandler::create(Box::new(move |res, ok| {
                    if let Some(c) = &restore {
                        let _ = c.SetDefaultBackgroundColor(before);
                    }
                    let _ = t.send(match (res, ok) {
                        (Ok(()), true) => Ok(()),
                        (Err(e), _) => Err(e.message().to_string()),
                        _ => Err("PDF konnte nicht geschrieben werden".into()),
                    });
                    Ok(())
                }));
                core7.PrintToPdf(&HSTRING::from(path.as_os_str()), &st, &handler)
            };
            if let Err(e) = run() {
                let _ = tx.send(Err(e.message().to_string()));
            }
        })
        .map_err(|e| e.to_string())
}

#[cfg(not(any(windows, target_os = "linux")))]
fn write<R: Runtime>(_w: &WebviewWindow<R>, _p: PathBuf, _tx: mpsc::Sender<Result<(), String>>) -> Result<(), String> {
    Err("Auf diesem System nicht verfügbar".into())
}
