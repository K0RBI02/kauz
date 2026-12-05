// Unter Windows kein zusätzliches Konsolenfenster öffnen (nur im fertigen Build)
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    fude_lib::run()
}
