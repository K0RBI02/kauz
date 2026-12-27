# Kauz

Local-first Notiz-App für Windows, Linux und Android. Domain: getfude.app.

**Stand: Phasen 1–3 gebaut, noch nicht auf echten Geräten getestet.**

- **Desktop:** Startseite mit Eingang, Ordnern und Papierkorb; Dokumente; Protokolle mit Beschlüssen („! “), Aufgaben („[] “), Aufgaben für andere („@Name “) und Diktat; „Als Dokument ausarbeiten“; Kommentare; Teilen mit öffentlichem Link; Drucken/PDF; Einstellungen (Konto, Team, Geräte, Links, Daten); Tastenkürzel (Strg /).
- **Team:** Teams sind eigene Workspaces mit Rollen (verwaltet, bearbeitet, liest). Einladen per E-Mail, die Person tritt beim nächsten Login bei. Private Ordner bleiben privat.
- **Handy:** Werkzeug statt ganzer App – Aufgaben und Erwähnungen, Suchen, Ordner, Dokument als Leseansicht wie das PDF (zoombar), Protokoll mit Diktat-Knopf, Glocke mit Anmelde-Anfragen und Code.
- **Sicherheit:** Jede Anmeldung muss freigegeben sein. Mit zweitem Faktor braucht ein neuer Rechner den Code aus der Kauz-App am Handy (2 Fehlversuche → neuer Code). Nicht freigegebene Sessions sehen weder über die Datenbank noch über den Sync etwas.

Die Sync-Details öffnest du mit **Strg+Shift+D** oder über das Kontomenü.

## Stack

| Teil | Technik |
|---|---|
| App | Tauri 2 (Desktop + Android), React, TypeScript, Vite |
| Editor | TipTap, Inhalt als Yjs-Dokument |
| Lokal | SQLite über das PowerSync-Tauri-SDK (Alpha), FTS5-Suche |
| Sync | PowerSync (Download), Upload per PostgREST aus Rust |
| Backend | Supabase (Auth, Postgres) |

### Datenmodell

- `workspaces` und `workspace_members`: Jede Person hat einen privaten Workspace, Teams sind eigene Workspaces mit Rollen. Name und E-Mail stehen direkt an der Mitgliedschaft und werden mitgesynct.
- `folders`: Ordner, privat oder Team. Beim ersten Login wird „Privat“ angelegt.
- `pages`: Dokumente und Protokolle (`kind` = `doc` / `proto`) mit Titel, Ordner, Frist, „Besprechung beendet“ und Papierkorb (`trash_at`).
- `page_updates`: Yjs-Updates, die nur angehängt und nie geändert werden. Der Inhalt einer Seite ergibt sich aus allen ihren Updates zusammen. Darum können zwei Geräte offline an derselben Seite schreiben, und beim Sync geht nichts verloren.
- `tasks`: Aufgaben aus Protokollen, eine Zeile pro Aufgabenzeile; `assignee_id` bei „@Name“.
- `shares`: öffentliche Links (Teil-ID, Ablauf bis 0:00). Jede je vergebene Teil-ID steht in `used_share_ids` und wird nie wieder vergeben.
- `comments`: Kommentare zu einer Seite.
- `profiles`, `approved_sessions`, `session_gate`, `auth_reqs`: Konto, freigegebene Anmeldungen und Anmelde-Anfragen für den zweiten Faktor. Nur der Server schreibt hier (über Funktionen).

Seiten, Ordner und Aufgaben haben 16-stellige IDs aus a–z0–9, weil sie in Adressen stehen. Der Server lehnt andere IDs ab. Interne Zeilen (Yjs-Updates, Mitgliedschaften) bleiben uuid.

Die Suche läuft lokal (FTS5). Jedes Gerät berechnet den Suchtext selbst aus den Yjs-Updates, damit auch nach einem Offline-Merge alles gefunden wird.

## Einrichtung (einmalig)

### 1. Supabase

1. Auf [supabase.com](https://supabase.com) ein neues Projekt anlegen (Free-Tier reicht).
2. Unter **SQL Editor** den Inhalt von `backend/supabase.sql` einfügen (nur bei einem neuen Projekt; Umstieg von Phase 0 siehe unten). Vorher das Passwort für `powersync_role` ersetzen und dir notieren. Dann **Run**. Danach genauso `backend/migrations/002_team.sql` ausführen.
3. Unter **Authentication → Sign In / Providers → Email** zum Testen **Confirm email** ausschalten. Sonst musst du jeden Test-Account per Mail bestätigen.
4. Unter **Project Settings → API** die **Project URL** und den **anon public key** kopieren.

### 2. PowerSync

1. Auf [powersync.com](https://www.powersync.com) ein Projekt und eine Instanz anlegen (Free-Tier).
2. **Database Connection → Postgres**: In Supabase oben auf **Connect** klicken, **Direct** wählen und den Connection-String in das Feld **URI** einfügen. **Username** auf `powersync_role` setzen und das Passwort aus Schritt 1 eintragen. **SSL Mode** bleibt auf `verify-full`. Dann **Test Connection** und **Save**.
3. **Client Auth**: **Use Supabase Auth** anhaken. Das Feld für das JWT-Secret bleibt leer, solange dein Projekt die neuen Signing Keys nutzt (das ist bei neuen Projekten der Standard). Dann **Save and Deploy**.
4. **Sync Streams**: Inhalt von `backend/sync-config.yaml` einfügen und deployen. Erst nach Schritt 1 und der Migration `002_team.sql` (siehe unten), sonst fehlen Tabellen.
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
2. Auf dem Laptop ein Dokument anlegen. Sie sollte nach wenigen Sekunden auf dem Handy auftauchen.
3. In den Sync-Details (Strg+Shift+D) auf beiden Geräten **Offline gehen** drücken.
4. Auf beiden Geräten dasselbe Dokument an verschiedenen Stellen bearbeiten.
5. Auf beiden Geräten **Online gehen** drücken. Danach müssen beide Änderungen auf beiden Geräten zu sehen sein.
6. Die Suche nach einem Wort aus der Änderung des anderen Geräts sollte das Dokument finden.

Das **Debug-Panel** zeigt den Verbindungsstatus, die Upload-Warteschlange, den Zeitpunkt des letzten Syncs und Fehler. Außerdem zeigt es, wie viele Yjs-Updates eine Seite hat. **Updates zusammenführen** fasst sie zu einem einzigen Update zusammen. Das ist sicher, auch wenn parallel ein anderes Gerät schreibt.

## Bekannte Grenzen

- Das PowerSync-Tauri-SDK ist **Alpha**. Breaking Changes sind möglich.
- Alle Seiten werden komplett gesynct. Bei vielen Seiten kommt später das Nachladen pro Seite.
- Wenn der Server einen Upload ablehnt (4xx, z. B. wegen RLS), wird die Änderung verworfen, damit die Warteschlange nicht hängen bleibt. Das steht im Log.

## Umbenennung von Kladde zu Kauz

App-ID (`dev.k0rbi02.kauz`) und Datenbankdatei (`kauz.db`) sind neu. Die App startet deshalb mit einer leeren lokalen Datenbank und holt alles neu vom Server. Vor dem Update einmal online gehen, damit nichts in der Upload-Warteschlange hängt. Am Handy wird Kauz als neue App installiert; die alte Kladde-App kann danach weg.

## Umstieg von Phase 0 auf Phase 1

Wenn dein Supabase-Projekt noch `notes` und `note_updates` hat:

1. Alte App einmal online gehen lassen, bis die Upload-Warteschlange im Debug-Panel 0 ist.
2. In Supabase unter **SQL Editor** den Inhalt von `backend/migrations/001_phase1.sql` ausführen. Deine Notizen werden zu Dokumenten, der Inhalt bleibt erhalten. Läuft in einer Transaktion: Geht etwas schief, ändert sich nichts.
3. Im PowerSync-Dashboard unter **Sync Streams** den neuen Inhalt von `backend/sync-config.yaml` deployen.
4. Neue App-Version starten (`git pull`, `npm install`, `npm run tauri dev`).

## Umstieg auf Team und zweiten Faktor (Migration 002)

1. In Supabase unter **SQL Editor** `backend/migrations/002_team.sql` ausführen. Alle, die gerade angemeldet sind, bleiben freigegeben; es sperrt sich also niemand aus.
2. Im PowerSync-Dashboard den neuen Inhalt von `backend/sync-config.yaml` deployen. Er syncet nur noch in freigegebene Sessions (`auth.parameter('session_id')`).
3. Edge Function für öffentliche Links anlegen:
   ```bash
   npx supabase login
   npx supabase link --project-ref DEIN-PROJEKT
   npx supabase functions deploy share --no-verify-jwt
   ```
   (Die Funktion liegt in `backend/functions/share/index.ts`; der Service-Key kommt automatisch aus Supabase.)
4. Neue App-Version starten.

## Öffentliche Links (getfude.app/s/…)

Die Leseseite ist eine einzelne statische Seite in `web/`: `s.html` (und als Kopie `404.html`, damit GitHub Pages auch `/s/<id>` ausliefert), `sheet.js` (Rechenkern für Tabellen und Diagramme, erzeugt mit `npm run build:web`) plus `config.js`. In `config.js` die Supabase-URL der Funktion und den anon-Key eintragen und den Ordner z. B. über GitHub Pages mit der Domain getfude.app veröffentlichen.

Die Seite holt über die Edge Function nur diese eine Seite, setzt den Inhalt im Browser zusammen und zeigt ihn nur zum Lesen. Ungültige, abgelaufene und gelöschte Links bekommen alle dieselbe Antwort.

## Diktat

- **PC:** `tauri-plugin-stt` mit whisper.cpp, läuft lokal. Beim ersten Diktat lädt Kauz das Modell „base“ (ca. 140 MB). Das Ergebnis kommt, wenn du auf „Diktat stoppen“ tippst; jeder Satz wird eine Zeile.
- **Android:** Die Spracherkennung von Android (Google). Fragt beim ersten Mal nach dem Mikrofon.
- **Bauen:** whisper.cpp wird beim ersten Build mitkompiliert. Fedora braucht dafür `sudo dnf install cmake clang`, Windows „LLVM“ (z. B. `winget install LLVM.LLVM`) und CMake. Der erste Build dauert deshalb deutlich länger.

## Live-Zusammenarbeit (Migration 003)

Wer gleichzeitig in einer Seite ist, sieht die Änderungen der anderen beim Tippen und ihre Cursor mit Namen. Das läuft über Supabase Realtime (Broadcast, ein privater Kanal pro Seite). Gespeichert wird weiterhin nur über den Sync; der Live-Kanal ist ein schneller Zusatzweg und darf ausfallen.

1. `backend/migrations/003_realtime.sql` im SQL-Editor ausführen. Mitglieder mit Schreibrecht dürfen senden, Betrachter sehen nur mit (ihr Cursor wird trotzdem angezeigt). Nicht freigegebene Sitzungen bekommen nichts.
2. Supabase → Realtime → Settings: „Allow public access" ausschalten, damit nur private Kanäle gehen.

## Einzelne Seiten teilen (Migration 004)

Unter „Teilen“ kann man eine Seite einzelnen Personen geben (per E-Mail, oder per Name, wenn die Person in einem deiner Teams ist), ohne sie ins Team zu holen. Wer noch kein Konto hat, wird eingeladen und sieht die Seite nach der ersten Anmeldung. Wählt man dort ein Team, wandert die Seite samt Inhalt in den Standardordner des Teams.

1. `backend/migrations/004_page_share.sql` im SQL-Editor ausführen.
2. `backend/sync-config.yaml` im PowerSync-Dashboard neu deployen (neuer Stream `shared_pages`).
3. Falls PowerSync „permission denied“ für `page_members` oder `page_gate` meldet: `grant select on public.page_members, public.page_gate to <powersync-rolle>;`

## Teams verwalten und Zwei-Faktor testen (Migration 007)

Unter Einstellungen → Team: Name ändern, Rechte vergeben, Mitglieder entfernen, mehrere Leute auf einmal per E-Mail einladen, Einladungen zurückziehen, Team verlassen und Team löschen. Beim Löschen geht nichts verloren: alle Seiten wandern samt Inhalt in den persönlichen Bereich des Verwalters, in den Ordner „Aus <Team>“. Der letzte Verwalter kann nicht austreten. Unter Konto lässt sich die Zwei-Faktor-Anmeldung testen, ohne sich abzumelden; einschalten geht erst, wenn ein zweites Gerät (das Handy) angemeldet ist.

1. `backend/migrations/007_teams.sql` im SQL-Editor ausführen.

## Team-Einladungen mit Zusage (Migration 008)

Wer ins Team eingeladen wird, ist nicht mehr automatisch Mitglied. Die Einladung erscheint im Eingang unter „Wartet auf dich“ mit „Beitreten“ und „Ablehnen“. Dort stehen auch Anmelde-Anfragen anderer Geräte mit „Code zeigen“. Freigaben einzelner Seiten gelten weiter sofort.

1. `backend/migrations/008_team_accept.sql` im SQL-Editor ausführen.
2. `backend/migrations/009_auth_status.sql` ausführen: Der Code-Bildschirm merkt dann innerhalb weniger Sekunden, wenn die Anmeldung auf einem anderen Gerät abgelehnt wurde.

## Zwei-Faktor-Anmeldung wie bei großen Anbietern (Migration 010)

- **Auf einem anderen Gerät bestätigen:** Das neue Gerät zeigt eine Zahl, im Eingang des Handys oder Rechners tippt man dieselbe an. Eine falsche Zahl lehnt die Anmeldung ab.
- **Authenticator-App** (Google Authenticator, Microsoft Authenticator, 1Password …) über Supabase Auth (TOTP). Einrichten unter Einstellungen → Konto.
- **Wiederherstellungscodes:** 10 Einmal-Codes, werden beim Einschalten erzeugt.
- **Diesem Gerät vertrauen:** 30 Tage keine Abfrage auf diesem Gerät, auch nach Ab- und Anmelden. Liste und Entziehen unter Einstellungen → Konto.

1. `backend/migrations/010_two_factor.sql` im SQL-Editor ausführen.
2. `backend/sync-config.yaml` in PowerSync neu deployen (auth_reqs bekommt die Spalte `num`).
3. TOTP muss in Supabase unter Authentication → Multi-Factor aktiviert sein (bei neuen Projekten Standard).

Geräte lassen sich unter Einstellungen → Geräte mit dem Schalter „Vertrauen“ als vertrauenswürdig markieren, auch andere angemeldete Geräte (sie holen sich das Vertrauen beim nächsten Start). Dafür `backend/migrations/011_trust_devices.sql` ausführen.

**Ausgesperrt?** Im SQL-Editor die Zwei-Faktor-Anmeldung für das Konto ausschalten: `update public.profiles set mfa = 0 where email = '…';`

## Status-Adresse (für WUNK oder anderes Monitoring)

`backend/functions/status/index.ts` beantwortet `GET` und `POST` mit JSON:

```json
{
  "service": "kauz", "status": "ok", "ok": true, "checked_at": "…",
  "app_version": "build-21", "app_released_at": "…",
  "database_ok": true, "database_ms": 41, "login_ok": true, "login_ms": 39, "sync_ok": true, "sync_ms": 23,
  "accounts": 2, "teams": 0, "documents": 5, "protocols": 3, "devices": 2, "devices_active_24h": 2, "edits_24h": 181
}
```

Alle Felder liegen flach (gut für WUNK); mit `?format=nested` kommen Bausteine und Zahlen gruppiert.

`status` ist `ok`, `degraded` (ein Baustein gestört) oder `down` (alle). Die Zahlen (`accounts` … `edits_24h`) gibt es nur mit `Authorization: Bearer <STATUS_TOKEN>`; ohne Token keine Zahlen. Inhalte, Namen oder E-Mails kommen nie mit.

1. In Supabase unter **Edge Functions → Deploy a new function → Via Editor** eine Funktion `status` anlegen, den Inhalt der Datei einfügen, **Verify JWT** ausschalten, deployen. (Oder per CLI: `npx supabase functions deploy status --no-verify-jwt`, wenn die Datei unter `supabase/functions/status/` liegt.)
2. Unter **Edge Functions → Secrets** setzen:
   - `STATUS_TOKEN`: langes Zufallsgeheimnis (mind. 16 Zeichen) für die Zahlen
   - `STATUS_POWERSYNC_URL`: die PowerSync-Adresse (prüft `/probes/liveness`)
   - optional `STATUS_GITHUB_REPO` (Standard `K0RBI02/kauz`) für die neueste App-Version
   - `STATUS_GITHUB_TOKEN`, wenn das Repo privat ist (fine-grained, nur Lesen auf Contents)
3. Adresse: `https://<projekt>.supabase.co/functions/v1/status`

**In WUNK:** Einrichten → Datenquelle verbinden → Abfrage (`GET`), URL wie oben, Intervall z. B. 60 Sekunden, Header `Authorization: Bearer <STATUS_TOKEN>` (für die Zahlen). Felder wie `status`, `database_ok`, `sync_ms`, `app_version` oder `edits_24h` freigeben; als Status-Regel eignet sich `ok` bzw. `status`.

## Links aus dem Browser (`kauz://`)

`kauz://d/<id>`, `kauz://p/<id>` und `kauz://f/<id>` öffnen Dokument, Protokoll oder Ordner direkt in der App. Unter Windows und Linux registriert sich die App beim ersten Start selbst. Läuft Kauz schon, landet der Link im offenen Fenster statt in einem zweiten.

## Builds über GitHub (Windows-Installer und Android-APK)

`.github/workflows/release.yml` baut Windows (`.msi`/`.exe`), Linux (`.AppImage`/`.deb`) und Android (`.apk`) und legt alles als Entwurf unter **Releases** ab.

Starten: Tag pushen (`git tag v0.2.0 && git push --tags`) oder unter **Actions → Release → Run workflow**.

Secrets unter **Settings → Secrets and variables → Actions**:

| Secret | Pflicht | Inhalt |
|---|---|---|
| `VITE_SUPABASE_URL` | ja | Projekt-URL aus Supabase |
| `VITE_SUPABASE_ANON_KEY` | ja | anon/public Key |
| `VITE_POWERSYNC_URL` | ja | Instanz-URL aus PowerSync |
| `ANDROID_KEYSTORE` | nein | Keystore als Base64 (`base64 -w0 kauz.jks`) |
| `ANDROID_KEYSTORE_PASSWORD` | nein | Passwort des Keystores |
| `ANDROID_KEY_ALIAS` | nein | Alias des Schlüssels |
| `ANDROID_KEY_PASSWORD` | nein | Passwort des Schlüssels |

Ohne die Android-Secrets entsteht eine Debug-APK. Die lässt sich installieren, aber spätere signierte Versionen nicht darüber. Keystore einmal anlegen:

```bash
keytool -genkey -v -keystore kauz.jks -keyalg RSA -keysize 2048 -validity 10000 -alias kauz
```

Windows zeigt beim unsignierten Installer „Der Computer wurde durch Windows geschützt" → **Weitere Informationen → Trotzdem ausführen**.

## Noch offen

- Echte Push-Benachrichtigung bei Anmelde-Anfragen, wenn die App am Handy zu ist (FCM). Bis dahin erscheint die Anfrage, sobald Kauz am Handy offen ist.
- Automatische Updates (braucht einen eigenen Signaturschlüssel).
- Vorlagen kommen nach dem ersten echten Test.

## Beteiligte und Team-Präsenz (Migration 012, optional)

Ohne diese Migration funktioniert alles wie bisher. Mit ihr bleibt dauerhaft gespeichert, wer an einem Dokument mitgearbeitet hat, und oben rechts sieht man live, wer aus dem Team gerade in Kauz ist.

1. `backend/migrations/012_contributors_presence.sql` im SQL-Editor ausführen.
2. Danach `backend/sync-config.yaml` in PowerSync neu deployen (erst die Migration, dann die Sync-Regeln).
3. Kauz neu starten.

## Kommentare schützen (Migration 013)

Bisher konnte jeder, der kommentieren darf, auch Text und Autor fremder Kommentare ändern. Mit der Migration ändern Text und Verankerung nur noch die Verfasser; „Erledigt“ kann weiterhin jeder setzen.

1. `backend/migrations/013_comment_guard.sql` im SQL-Editor ausführen. Ändert keine Daten, die App braucht kein Update dafür.

## Umstieg von Fude auf Kauz

Die App heißt jetzt Kauz, mit neuer App-Kennung (`dev.k0rbi02.kauz`) und neuem Link-Schema (`kauz://`).

- **Windows und Linux:** Beim ersten Start übernimmt Kauz die lokale Datenbank aus dem alten Fude-Ordner. Anmelden muss man sich einmal neu, und das Gerät muss bei aktiver Zwei-Faktor-Anmeldung einmal bestätigt werden. Danach Fude deinstallieren (Linux: Paket `fude` entfernen).
- **Android:** Kauz ist eine eigene App neben Fude. Vorher in Fude alles synchronisieren lassen, dann Kauz installieren, anmelden und Fude deinstallieren.
- **Server:** Die Statusfunktion meldet jetzt `"service": "kauz"`. Nach dem nächsten Deploy der Edge Function `status` ggf. die Statusseite (WUNK) anpassen. Die Namen der Realtime-Regeln in der Datenbank (`fude_…`) bleiben, wie sie sind.
