# Fude

Local-first Notiz-App für Windows, Linux und Android. Domain: getfude.app.

**Stand: Durchstich (Phase 0).** Bewusst ohne Design. Getestet wird nur, ob der Offline-Sync zwischen Geräten hält.

## Stack

| Teil | Technik |
|---|---|
| App | Tauri 2 (Desktop + Android), React, TypeScript, Vite |
| Editor | TipTap, Inhalt als Yjs-Dokument |
| Lokal | SQLite über das PowerSync-Tauri-SDK (Alpha), FTS5-Suche |
| Sync | PowerSync (Download), Upload per PostgREST aus Rust |
| Backend | Supabase (Auth, Postgres) |

### Datenmodell

- `workspaces` und `workspace_members`: Teilen ist schon vorgesehen, bis Phase 2 bist du allein im Workspace.
- `notes`: Titel, Metadaten und `plaintext`. Die Suche nutzt das nicht: Jedes Gerät berechnet den Suchtext lokal aus den Yjs-Updates, damit auch nach einem Offline-Merge alles gefunden wird.
- `note_updates`: Yjs-Updates, die nur angehängt und nie geändert werden. Der Inhalt einer Notiz ergibt sich aus allen ihren Updates zusammen. Darum können zwei Geräte offline an derselben Notiz schreiben, und beim Sync geht nichts verloren.

## Einrichtung (einmalig)

### 1. Supabase

1. Auf [supabase.com](https://supabase.com) ein neues Projekt anlegen (Free-Tier reicht).
2. Unter **SQL Editor** den Inhalt von `backend/supabase.sql` einfügen. Vorher das Passwort für `powersync_role` ersetzen und dir notieren. Dann **Run**.
3. Unter **Authentication → Sign In / Providers → Email** zum Testen **Confirm email** ausschalten. Sonst musst du jeden Test-Account per Mail bestätigen.
4. Unter **Project Settings → API** die **Project URL** und den **anon public key** kopieren.

### 2. PowerSync

1. Auf [powersync.com](https://www.powersync.com) ein Projekt und eine Instanz anlegen (Free-Tier).
2. **Database Connection → Postgres**: In Supabase oben auf **Connect** klicken, **Direct** wählen und den Connection-String in das Feld **URI** einfügen. **Username** auf `powersync_role` setzen und das Passwort aus Schritt 1 eintragen. **SSL Mode** bleibt auf `verify-full`. Dann **Test Connection** und **Save**.
3. **Client Auth**: **Use Supabase Auth** anhaken. Das Feld für das JWT-Secret bleibt leer, solange dein Projekt die neuen Signing Keys nutzt (das ist bei neuen Projekten der Standard). Dann **Save and Deploy**.
4. **Sync Streams**: Inhalt von `backend/sync-config.yaml` einfügen und deployen.
5. Die Instanz-URL kopieren (`https://….powersync.journeyapps.com`).

### 3. Setup-Skript

Das Skript installiert alle Abhängigkeiten, führt `npm install` aus und fragt die drei Werte für die `.env` ab.

```bash
./scripts/setup-fedora.sh             # Linux
./scripts/setup-fedora.sh --android   # Linux + Android
```

```powershell
powershell -ExecutionPolicy Bypass -File scripts\setup-windows.ps1
```

Die manuellen Schritte stehen unten, falls du lieber selbst installierst.

## Starten

### Linux (Fedora)

```bash
sudo dnf install webkit2gtk4.1-devel openssl-devel curl wget file libappindicator-gtk3-devel librsvg2-devel libxdo-devel clang-devel
sudo dnf group install "c-development"
npm run tauri dev
```

### Android

Voraussetzungen: Android Studio mit SDK und NDK, `JAVA_HOME`, `ANDROID_HOME` und `NDK_HOME` gesetzt. Details: <https://v2.tauri.app/start/prerequisites/#android>

```bash
rustup target add aarch64-linux-android armv7-linux-androideabi i686-linux-android x86_64-linux-android
npm run tauri android init     # einmalig, erzeugt src-tauri/gen/android
npm run tauri android dev      # Handy per USB, USB-Debugging an, gleiches WLAN
```

Ein installierbares APK für den Alltagstest: `npm run tauri android build -- --apk`

### Windows

Voraussetzungen: [Build Tools für Visual Studio](https://visualstudio.microsoft.com/visual-cpp-build-tools/) mit dem Workload „Desktop development with C++“, Rust (`rustup`) und Node 22. WebView2 ist auf Windows 10/11 schon dabei.

```powershell
npm install
npm run tauri dev
```

## Der eigentliche Test

1. Auf Laptop und Handy mit demselben Account anmelden.
2. Auf dem Laptop eine Notiz anlegen. Sie sollte nach wenigen Sekunden auf dem Handy auftauchen.
3. Im Debug-Panel auf beiden Geräten **Offline gehen** drücken.
4. Auf beiden Geräten dieselbe Notiz an verschiedenen Stellen bearbeiten.
5. Auf beiden Geräten **Online gehen** drücken. Danach müssen beide Änderungen auf beiden Geräten zu sehen sein.
6. Die Suche nach einem Wort aus der Änderung des anderen Geräts sollte die Notiz finden.

Das **Debug-Panel** zeigt den Verbindungsstatus, die Upload-Warteschlange, den Zeitpunkt des letzten Syncs und Fehler. Außerdem zeigt es, wie viele Yjs-Updates eine Notiz hat. **Updates zusammenführen** fasst sie zu einem einzigen Update zusammen. Das ist sicher, auch wenn parallel ein anderes Gerät schreibt.

## Bekannte Grenzen (Phase 0)

- Das PowerSync-Tauri-SDK ist **Alpha**. Breaking Changes sind möglich.
- Alle Notizen werden komplett gesynct. Bei vielen Notizen kommt später das Nachladen pro Notiz.
- Wenn der Server einen Upload ablehnt (4xx, z. B. wegen RLS), wird die Änderung verworfen, damit die Warteschlange nicht hängen bleibt. Das steht im Log.

## Umbenennung von Kladde zu Fude

App-ID (`dev.k0rbi02.fude`) und Datenbankdatei (`fude.db`) sind neu. Die App startet deshalb mit einer leeren lokalen Datenbank und holt alles neu vom Server. Vor dem Update einmal online gehen, damit nichts in der Upload-Warteschlange hängt. Am Handy wird Fude als neue App installiert; die alte Kladde-App kann danach weg.

## Phase 2

Echtzeit-Kollaboration mit Hocuspocus. Weil die Inhalte schon Yjs sind, kommt nur ein Provider dazu, es gibt keine Migration. Für Einladungen braucht es noch eine Policy auf `workspace_members`.
