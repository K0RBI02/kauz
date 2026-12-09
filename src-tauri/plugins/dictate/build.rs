const COMMANDS: &[&str] = &["available", "listen", "shared"];

fn main() {
    tauri_plugin::Builder::new(COMMANDS).android_path("android").build();
}
