# Kauz – Development

> [!CAUTION]
> Kauz is a **beta**. These are working notes for our own builds, not a guide for running Kauz in production.

- [What is there today](#what-is-there-today)
- [Stack](#stack) · [Data model](#data-model)
- [Setup (once)](#setup-once) · [Run](#run)
- [Testing the sync](#testing-the-sync) · [Known limits](#known-limits) · [Still open](#still-open)
- [Builds on GitHub](#builds-on-github)
- [Server features and migrations](#server-features-and-migrations)
- [Moving from older versions](#moving-from-older-versions)

## What is there today

- **Desktop:** start page with inbox, folders and trash; documents; minutes with decisions (`! `), tasks (`[] `), tasks for others (`@Name `) and dictation; turning minutes into a document; comments; sharing with a public link; print/PDF; settings (account, team, devices, links, data); keyboard shortcuts (Ctrl /).
- **Team:** teams are their own workspaces with roles (manages, edits, reads). People are invited by email address. Private folders stay private.
- **Phone:** a tool rather than the whole app – tasks and mentions, search, folders, documents as a zoomable reading view that matches the PDF, minutes with a dictation button, a bell with sign-in requests and codes.
- **Security:** every sign-in has to be approved. With a second factor, a new computer needs confirmation from another device. Sessions that aren't approved see nothing, neither through the database nor through sync.

The sync details open with **Ctrl+Shift+D** or from the account menu.

## Stack

| Part | Technology |
|---|---|
| App | Tauri 2 (desktop + Android), React, TypeScript, Vite |
| Editor | TipTap, content as a Yjs document |
| Local | SQLite through the PowerSync Tauri SDK (alpha), FTS5 search |
| Sync | PowerSync (download), upload via PostgREST from Rust |
| Backend | Supabase (Auth, Postgres) |

### Data model

- `workspaces` and `workspace_members`: everyone has a private workspace; teams are workspaces of their own with roles. Name and email are stored with the membership and synced along.
- `folders`: private or team. “Privat” is created on the first sign-in.
- `pages`: documents and minutes (`kind` = `doc` / `proto`) with title, folder, due date, “meeting ended” and trash (`trash_at`).
- `page_updates`: Yjs updates that are only appended, never changed. The content of a page is the sum of all its updates. That is why two devices can write on the same page offline without losing anything when they sync.
- `tasks`: tasks from minutes, one row per task line; `assignee_id` for `@Name`.
- `shares`: public links (share ID, expiry until midnight). Every share ID ever issued is kept in `used_share_ids` and never issued again.
- `comments`: comments on a page.
- `profiles`, `approved_sessions`, `session_gate`, `auth_reqs`: account, approved sign-ins and sign-in requests for the second factor. Only the server writes here (through functions).

Pages, folders and tasks have 16-character IDs made of a–z0–9 because they appear in addresses. The server rejects any other ID. Internal rows (Yjs updates, memberships) stay uuid.

Search runs locally (FTS5). Each device builds the search text itself from the Yjs updates, so everything can still be found after an offline merge.

## Setup (once)

### 1. Supabase

1. Create a new project on [supabase.com](https://supabase.com) (the free tier is enough).
2. In the **SQL Editor**, paste the content of `backend/supabase.sql` (only for a new project; for a move from phase 0 see [below](#from-phase-0-to-phase-1-migration-001)). First replace the password for `powersync_role` and make a note of it. Then **Run**. After that, run the files in `backend/migrations/` from `002_team.sql` onwards, in order.
3. For testing, switch off **Confirm email** under **Authentication → Sign In / Providers → Email**. Otherwise every test account has to be confirmed by mail.
4. Under **Authentication → URL Configuration → Redirect URLs**, add `kauz://reset`. Otherwise the link in the email for a new password doesn't lead back to Kauz.
5. Copy the **Project URL** (**Connect** at the top) and the **publishable key** (**Settings → API Keys**).

### 2. PowerSync

1. Create a project and an instance on [powersync.com](https://www.powersync.com) (free tier).
2. **Database Connection → Postgres**: in Supabase, click **Connect** at the top, choose **Direct** and paste the connection string into the **URI** field. Set **Username** to `powersync_role` and enter the password from step 1. **SSL Mode** stays on `verify-full`. Then **Test Connection** and **Save**.
3. **Client Auth**: tick **Use Supabase Auth**. The JWT secret field stays empty as long as your project uses the new signing keys (the default for new projects). Then **Save and Deploy**.
4. **Sync Streams**: paste the content of `backend/sync-config.yaml` and deploy. Only do this after step 1 including the migrations, otherwise tables are missing.
5. Copy the instance URL (`https://….powersync.journeyapps.com`).

### 3. Setup script

The script installs all dependencies, runs `npm install` and asks for the three values for `.env`.

```bash
./scripts/setup-fedora.sh             # Linux
./scripts/setup-fedora.sh --android   # Linux + Android
```

```powershell
powershell -ExecutionPolicy Bypass -File scripts\setup-windows.ps1
```

The manual steps are below if you prefer to install things yourself.

## Run

### Linux (Fedora)

```bash
sudo dnf install webkit2gtk4.1-devel openssl-devel curl wget file libappindicator-gtk3-devel librsvg2-devel libxdo-devel clang-devel
sudo dnf group install "c-development"
npm run tauri dev
```

### Android

Requirements: Android Studio with SDK and NDK; `JAVA_HOME`, `ANDROID_HOME` and `NDK_HOME` set. Details: <https://v2.tauri.app/start/prerequisites/#android>

```bash
rustup target add aarch64-linux-android armv7-linux-androideabi i686-linux-android x86_64-linux-android
npm run tauri android init     # once, creates src-tauri/gen/android
npm run tauri android dev      # phone via USB, USB debugging on, same Wi-Fi
```

An installable APK for everyday testing: `npm run tauri android build -- --apk`

### Windows

Requirements: [Build Tools for Visual Studio](https://visualstudio.microsoft.com/visual-cpp-build-tools/) with the workload “Desktop development with C++”, Rust (`rustup`) and Node 22. WebView2 is already part of Windows 10/11.

```powershell
npm install
npm run tauri dev
```

### Dictation

- **PC:** `tauri-plugin-stt` with whisper.cpp, runs locally. On the first dictation Kauz downloads the “base” model (about 140 MB). The result arrives when you stop dictating; every sentence becomes a line.
- **Android:** Android's own speech recognition (Google). Asks for the microphone the first time.
- **Building:** whisper.cpp is compiled during the first build. Fedora needs `sudo dnf install cmake clang` for that, Windows needs LLVM (e.g. `winget install LLVM.LLVM`) and CMake. The first build therefore takes considerably longer.

### Links from the browser (`kauz://`)

`kauz://d/<id>`, `kauz://p/<id>` and `kauz://f/<id>` open a document, minutes or a folder directly in the app. On Windows and Linux the app registers itself on first launch. If Kauz is already running, the link opens in the existing window instead of a second one.

## Testing the sync

1. Sign in with the same account on laptop and phone.
2. Create a document on the laptop. It should show up on the phone within a few seconds.
3. In the sync details (Ctrl+Shift+D), go offline on both devices.
4. Edit the same document in different places on both devices.
5. Go online on both devices. Both changes must now be visible on both devices.
6. Searching for a word from the other device's change should find the document.

The **debug panel** shows the connection status, the upload queue, the time of the last sync and errors. It also shows how many Yjs updates a page has. Merging updates combines them into a single one. That is safe even while another device is writing.

## Known limits

- The PowerSync Tauri SDK is **alpha**. Breaking changes are possible.
- All pages are synced completely. Loading pages on demand comes later.
- If the server refuses an upload for good (e.g. because of RLS), the change leaves the queue so it doesn't get stuck. Kauz keeps it on the device and offers to save the text as a page of its own.

## Still open

- Real push notifications for sign-in requests while the app is closed on the phone (FCM). Until then the request shows up as soon as Kauz is open on the phone.
- Automatic updates (needs its own signing key).
- Templates come after the first real test.

## Builds on GitHub

`.github/workflows/release.yml` builds Windows (`.msi`/`.exe`), Linux (`.AppImage`/`.deb`/`.rpm`) and Android (`.apk`) and stores everything as a **draft** under **Releases**. Drafts are not visible to the public.

To start: push a tag (`git tag v0.2.7.1 && git push origin v0.2.7.1`) or use **Actions → Release → Run workflow** on any branch. The draft is called after its version, publishing it sets the tag.

### Version numbers

`RELEASE.MAJOR.FEATURE.PATCH`, e.g. `0.2.7.0` for a new feature and `0.2.7.1` for the fixes after it. `RELEASE` stays 0 during the beta, `MAJOR` is a big update. When a part goes up, everything behind it starts at 0 again.

The version is in the file `VERSION` and nowhere else. The release workflow puts it into the build (`node scripts/version.mjs apply`). A release tag must match it, otherwise the build stops. Installers accept only three numbers and only install over a lower one, so they get `0.2.701` for `0.2.7.1` (the patch goes up to 99). This number exists only during the build, but the `.msi`, `.deb` and `.rpm` package details show it. Android's internal version code is separate and counts up with every build.

Every build has a version of its own. Raise it in `VERSION` on the branch before building: a feature raises FEATURE, a bug fix PATCH, also when a build is fixed after testing. A version that was built already is refused.

### Checks

`npm test` runs the tests. On every push, `.github/workflows/ci.yml` builds and tests the frontend and checks that `web/sheet.js` is up to date; `.github/workflows/rust.yml` checks the Rust part when it changes.

Printed tables use a small font with digits of equal width (`src/fonts/inter-tabular.woff2`). After updating Inter, build it again with `python3 scripts/tabular-font.py`.

Secrets under **Settings → Secrets and variables → Actions**:

| Secret | Required | Content |
|---|---|---|
| `VITE_SUPABASE_URL` | yes | Project URL from Supabase |
| `VITE_SUPABASE_ANON_KEY` | yes | Publishable key (`sb_publishable_…`), or the old anon key as long as Supabase accepts it |
| `VITE_POWERSYNC_URL` | yes | Instance URL from PowerSync |
| `VITE_SHARE_URL` | no | Address of the [reading page](#public-links) |
| `ANDROID_KEYSTORE` | no | Keystore as Base64 (`base64 -w0 kauz.jks`) |
| `ANDROID_KEYSTORE_PASSWORD` | no | Password of the keystore |
| `ANDROID_KEY_ALIAS` | no | Alias of the key |
| `ANDROID_KEY_PASSWORD` | no | Password of the key |

Without the Android secrets you get a debug APK. It can be installed, but later signed versions can't be installed over it. Create the keystore once:

```bash
keytool -genkey -v -keystore kauz.jks -keyalg RSA -keysize 2048 -validity 10000 -alias kauz
```

Windows shows “Windows protected your PC” for the unsigned installer → **More info → Run anyway**.

## Server features and migrations

Run each file from `backend/migrations/` in the Supabase **SQL Editor**, in order. Where it says so, deploy `backend/sync-config.yaml` in PowerSync again **afterwards**.

| Migration | Brings | Deploy sync config again |
|---|---|---|
| `002_team.sql` | Teams and second factor. Everyone signed in at that moment stays approved, so nobody gets locked out. | yes |
| `003_realtime.sql` | Live collaboration | – |
| `004_page_share.sql` | Sharing single pages | yes (stream `shared_pages`) |
| `005_share_rules.sql` | Only the owner shares a page; “can read” as a third permission; the owner's name on shared pages | yes |
| `006_service_read.sql` | Read access for the edge functions `share` and `status` (newer Supabase projects no longer grant it by default) | – |
| `007_teams.sql` | Managing teams, testing two-factor | – |
| `008_team_accept.sql` | Accepting or declining team invitations | – |
| `009_auth_status.sql` | The code screen notices a declined sign-in within seconds | – |
| `010_two_factor.sql` | Number matching, authenticator app, recovery codes, trusted devices | yes (`auth_reqs` gets the column `num`) |
| `011_trust_devices.sql` | Marking devices as trusted in the settings | – |
| `012_contributors_presence.sql` | Contributors and team presence (optional) | yes, then restart Kauz |
| `013_comment_guard.sql` | Protects other people's comments. Changes no data, needs no app update. | – |
| `014_page_rules.sql` | Rules for pages, teams and devices in one place. Older versions of the app keep working. | – |
| `015_companies.sql` | Companies: administration, groups, system folders, external people. Private accounts don't change. | – |
| `016_company_guests.sql` | External people are guests with an account of their own. From here on, the app shows companies. | – |
| `017_company_leaving.sql` | Leaving a company: accounts are deleted 30 days after they were blocked, groups survive every account. | – |
| `018_group_leads.sql` | The lead of a group has the rights of the owner on every page of the group. | – |
| `019_agent.sql` | Claude as a user, connected through [MCP](#agents-019-mcp) | – |
| `020_agent_trash.sql` | Claude may put pages into the trash that only it has worked on | – |
| `021_agent_chatgpt.sql` | ChatGPT as a second agent, with the same rules | – |
| `022_agent_seen.sql` | Changes of agents can be ticked off, and show up in the inbox of the others | – |
| `023_agent_comments.sql` | Agents comment, ask and wait for an answer | – |

### Agents (019, MCP)

Claude and ChatGPT are users of their own: visible, but nobody can sign in to them. Everybody connects their own account to them. Each is added on its own; the columns `agent` say who is there (`src/lib/agents.ts`).

**Setting it up**

1. Run `019_agent.sql`, `020_agent_trash.sql`, `021_agent_chatgpt.sql`, `022_agent_seen.sql` and `023_agent_comments.sql`.
2. In Supabase, under **Edge Functions → Deploy a new function → Via Editor**, create a function `mcp`, name the file `index.ts` and paste `backend/functions/mcp/index.ts`. Add a second file `tables.js` with the content of `backend/functions/mcp/tables.js`, then deploy. Switch off **Verify JWT** in its details: the function checks its own keys. (Or with the CLI: `npx supabase functions deploy mcp --no-verify-jwt`, if both files are in `supabase/functions/mcp/`.)
3. In Claude, add a custom connector with the address `https://<project>.supabase.co/functions/v1/mcp`. Kauz shows it under **Settings → Agents**. Leave the advanced fields empty. In ChatGPT, on the web, add a custom MCP server with the same address and OAuth. Whether ChatGPT may write depends on its plan.
4. Click **Connect**. The browser opens Kauz, where the question waits in the inbox. The device running Kauz has to be signed in.

Claude Code: `claude mcp add --transport http kauz https://<project>.supabase.co/functions/v1/mcp`, then `/mcp` to connect.

**What it may do**

- It reaches a page if it was added there **and** the person using it may open the page. It writes only where that person may write. Ended minutes are read-only.
- The lead adds it to a group. In a private folder, the owner opens single pages for it. In a company, the administration allows agents first; switching this off removes all of them everywhere.
- It reads, searches, edits and creates pages and ticks off tasks. There is no function for sharing, inviting, managing, moving or deleting pages for good.
- It puts a page into the trash only if it has created it for this person and nobody else has done anything on it since (`agent_own`).
- Tables and charts can't be deleted, only cells set.
- It sees what formulas come to, calculated with the same core as in the app. After changes in `src/editor/sheetEngine.ts` or `sheetStore.ts`, run `npm run build:mcp` and deploy `mcp` again.
- `@Claude` and `@ChatGPT` are ordinary tasks. They are done when somebody asks theirs for it.
- It comments in documents where that person may comment: a question, which mentions the person and so reaches the inbox, or a hint. Minutes have no comments.
- Answers count from everybody who may edit the page. It waits for them with `wait_for_reply`, which asks the database every 3 seconds for up to 45 seconds. Nothing wakes it up from outside.
- It ticks off only its own questions, and only once they are answered. What came later in the same conversation stays open.
- Every change is marked at the edge of the page with the person it was for. Everybody ticks it off for themselves, and it can be taken back for 30 days.

**How it is protected**

- The key an agent gets only works for this function, not for the API, sync or the account. The built-in OAuth server of Supabase is not used on purpose: its tokens have all rights of the person.
- Keys last an hour and are renewed. Only their hashes are stored. A renewal key that is used twice cuts the connection.
- Only Claude (claude.ai, Claude Code) and ChatGPT can connect, and they get the answer only at their own address (`known` in `mcp`). The answer names the server it comes from (RFC 9207).
- The rules are in the functions `agent_…` of the database. `mcp` can call them, the app can't.

### Public links

The reading page is a single static page in `web/`: `s.html` (and a copy as `404.html`, so hosts that serve it for unknown addresses also answer `/s/<id>`), `sheet.js` (calculation core for tables and charts, built with `npm run build:web`) and `config.js`.

1. In Supabase, under **Edge Functions → Deploy a new function → Via Editor**, create a function `share`, name the file `index.ts`, paste `backend/functions/share/index.ts` and deploy. Then switch off **Verify JWT** in its details: visitors have no account, the function checks the link itself. (Or with the CLI: `npx supabase functions deploy share --no-verify-jwt`, if the file is in `supabase/functions/share/`.)
2. Enter the function's address and the publishable key in `config.js` and publish the folder at the top level of an address.
3. Set `VITE_SHARE_URL` to that address (in `.env` and as a secret) and build Kauz. Only use an address that belongs to you: whoever owns it can read what is shared. Without it, Kauz offers no public links.

To try the page without publishing it, serve a copy of `web/` with a filled in `config.js` (`python3 -m http.server`) and open `/s.html?sid=<id>`.

Through the edge function the page only gets the current content of this one page, without anything that was deleted before, assembles the content in the browser and shows it read-only. Invalid, expired and deleted links all get the same answer.

### Live collaboration (003)

People on the same page see each other's changes while typing, and their cursors with names. This runs over Supabase Realtime (broadcast, one private channel per page). Saving still only happens through sync; the live channel is a fast extra path and may fail.

Members with write access may send, viewers only watch (their cursor is still shown). Sessions that aren't approved get nothing. In Supabase → Realtime → Settings, switch off “Allow public access” so that only private channels work.

### Sharing single pages (004)

A page can be shared with individual people (by email, or by name if they are in one of your teams) without bringing them into the team. People without an account are invited and see the page after their first sign-in. If you pick a team instead, the page moves into the team's default folder with its content.

If PowerSync reports “permission denied” for `page_members` or `page_gate`: `grant select on public.page_members, public.page_gate to <powersync-role>;`

### Managing teams (007, 008)

Settings → Team: change the name, assign roles, remove members, invite several people at once by email, withdraw invitations, leave and delete the team. Nothing is lost when a team is deleted: all pages move with their content to the manager's personal area, into a folder named after the team. The last manager can't leave.

An invited person only becomes a member after accepting. The invitation appears in the inbox, next to sign-in requests from other devices. Shares of single pages still take effect immediately.

### Two-factor sign-in (010, 011)

- **Confirm on another device:** the new device shows a number, and you tap the same one in the inbox of your phone or computer. A wrong number declines the sign-in.
- **Authenticator app** (Google Authenticator, Microsoft Authenticator, 1Password …) through Supabase Auth (TOTP). TOTP must be enabled in Supabase under Authentication → Multi-Factor (the default for new projects).
- **Recovery codes:** 10 single-use codes, created when you switch it on.
- **Trust this device:** no prompt on this device for 30 days, even after signing out and in again.

Two-factor can be tested without signing out. It can only be switched on once a second device is signed in.

**Locked out of your own test server?** Switch two-factor off for the account in the SQL Editor: `update public.profiles set mfa = 0 where email = '…';`

### Contributors and team presence (012, optional)

Without this migration everything works as before. With it, Kauz remembers who worked on a document, and shows live who from the team is currently in Kauz.

### Comments (013)

Text and anchor of a comment can only be changed by its author; anyone who may comment can still mark it as done.

### Rules for pages, teams and devices (014)

- Text, tasks, comments, links and shares always belong to the workspace of their page and move along with it.
- Only the owner takes a page to another workspace. Whoever leaves a team hands over their pages there to a manager.
- Creating and deleting needs an approved session as well.
- Whether the trash empties itself after 30 days is a setting of the workspace.

After running it, trusted devices may ask for the second factor once more. The SQL Editor tells you if public links had to be switched off; just create them again.

### Companies (015–018)

- An account belongs to at most one company, and only an empty account can join one. Nothing of a company is shared with or moved to the outside.
- The **administration** manages people, groups, system folders and rules through functions (`company_…`, `group_…`, `system_folder_add`). It gets names and numbers, never titles or content. Every call needs an authenticator app, confirmed within the last 8 hours. One administrator always remains.
- Whoever registers as a company founds it with the first sign-in and becomes its administration. The others join with a link (`kauz://join/…`, 14 days, only for the invited email address). Kauz sends no email for it.
- The authenticator app is part of Supabase Auth, **Authentication → Multi-Factor**: TOTP has to be enabled (it is by default).
- A **group** is a team of the company. Its lead (role `owner`) adds and removes colleagues and manages folders, but can't delete system folders. On every page of the group the lead has the rights of its owner: sharing, ending shares, moving. Everybody else in the group is an `editor`.
- **External people** are guests: they join with their own account, private or of another company, and keep everything that is theirs. They can be guests of several companies, only see people they share a group or a page with, and can leave a group by themselves. Only the administration puts them into groups. Pages stay in the company; a page a guest moves into a group belongs to the company from then on.
- In the trash of a group, only the lead deletes for good; otherwise pages stay for 30 days, counted by the server. Only the lead takes pages out of a group.
- Public links are off until the administration allows them, in groups only the lead creates them.
- A blocked account is signed out everywhere and can't open a session until it is unblocked. The app then takes its content off the device.
- 30 days later the account is deleted with its private folder. Shared pages from there go to the first colleague who could edit them, not to guests. This runs every night with `pg_cron`, and whenever the administration opens. Pages of groups stay; a group can be without a lead until the administration chooses one.
- The tables `companies`, `company_members`, `company_invites` and `company_log` can't be reached through the API.

### Status address (for WUNK or other monitoring)

`backend/functions/status/index.ts` answers `GET` and `POST` with JSON:

```json
{
  "service": "kauz", "status": "ok", "ok": true, "checked_at": "…",
  "app_version": "v0.2.7.1", "app_released_at": "…",
  "database_ok": true, "database_ms": 41, "login_ok": true, "login_ms": 39, "sync_ok": true, "sync_ms": 23,
  "accounts": 2, "teams": 0, "documents": 5, "protocols": 3, "devices": 2, "devices_active_24h": 2, "edits_24h": 181
}
```

All fields are flat; `?format=nested` groups components and numbers.

`status` is `ok`, `degraded` (one component down) or `down` (all of them). The numbers (`accounts` … `edits_24h`) are only included with `Authorization: Bearer <STATUS_TOKEN>`. Content, names or emails are never included.

1. In Supabase, under **Edge Functions → Deploy a new function → Via Editor**, create a function `status`, paste the file, switch off **Verify JWT**, deploy. (Or with the CLI: `npx supabase functions deploy status --no-verify-jwt`, if the file is in `supabase/functions/status/`.)
2. Under **Edge Functions → Secrets** set:
   - `STATUS_TOKEN`: long random secret (at least 16 characters) for the numbers
   - `STATUS_POWERSYNC_URL`: the PowerSync address (checks `/probes/liveness`)
   - optionally `STATUS_GITHUB_REPO` (default `K0RBI02/kauz`) for the latest app version
   - `STATUS_GITHUB_TOKEN` if the repo is private (fine-grained, read-only on Contents)
3. Address: `https://<project>.supabase.co/functions/v1/status`

**In WUNK:** Set up → connect a data source → query (`GET`), URL as above, interval e.g. 60 seconds, header `Authorization: Bearer <STATUS_TOKEN>` (for the numbers). Release fields such as `status`, `database_ok`, `sync_ms`, `app_version` or `edits_24h`; `ok` or `status` work well as the status rule.

## Moving from older versions

### From phase 0 to phase 1 (migration 001)

If your Supabase project still has `notes` and `note_updates`:

1. Let the old app go online once until the upload queue in the debug panel is 0.
2. In the **SQL Editor**, run `backend/migrations/001_phase1.sql`. Your notes become documents and keep their content. It runs in a transaction: if something goes wrong, nothing changes.
3. In the PowerSync dashboard, deploy the new content of `backend/sync-config.yaml` under **Sync Streams**.
4. Start the new app version (`git pull`, `npm install`, `npm run tauri dev`).

### From Fude or Kladde to Kauz

The app is now called Kauz, with a new app ID (`dev.k0rbi02.kauz`), database file (`kauz.db`) and link scheme (`kauz://`). Go online once before updating, so that nothing is stuck in the upload queue.

- **Windows and Linux:** on first launch Kauz takes over the local database from the old Fude folder. You have to sign in again once, and with two-factor enabled the device has to be confirmed once. Then uninstall Fude (Linux: remove the package `fude`).
- **Android:** Kauz is a separate app. Let the old app sync everything, install Kauz, sign in and uninstall the old one.
- **Server:** the status function now reports `"service": "kauz"`. After the next deploy of the edge function `status`, adjust the status page if needed. The names of the realtime rules in the database (`fude_…`) stay as they are.
