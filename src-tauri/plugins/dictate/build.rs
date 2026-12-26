const COMMANDS: &[&str] = &["available", "listen", "shared", "print_page", "save_pdf", "preview_pdf"];

fn main() {
    tauri_plugin::Builder::new(COMMANDS).android_path("android").build();
}
