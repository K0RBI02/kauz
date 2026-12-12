const COMMANDS: &[&str] = &["available", "listen", "shared", "print_page"];

fn main() {
    tauri_plugin::Builder::new(COMMANDS).android_path("android").build();
}
