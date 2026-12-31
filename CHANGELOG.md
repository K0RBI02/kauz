# Changelog

What changes for people using Kauz. Kauz is in beta: things can break and data can be lost.

Versions follow `RELEASE.MAJOR.FEATURE.PATCH`.

## [Unreleased]

Running your own server? Run `015_companies.sql`, `016_company_guests.sql`, `017_company_leaving.sql`, `018_group_leads.sql`, `019_agent.sql`, `020_agent_trash.sql`, `021_agent_chatgpt.sql`, `022_agent_seen.sql` and `023_agent_comments.sql` from `backend/migrations`, in this order. For Claude and ChatGPT, also deploy the function `mcp` (see `docs/DEVELOPMENT.md`). Older versions of the app keep working.

### Added

- Claude can work in Kauz, as a user of its own that everybody sees. Connect your Claude under Settings → Agents, then it reads, writes and creates pages and does tasks given to it with @Claude.
- Claude only gets where it was added: by the lead of a group, or by you for a single private page. It never sees more than you do, and it can't share, invite or delete pages for good. Only pages nobody but Claude has worked on can it put into the trash. In a company, the administration allows it first.
- ChatGPT can be connected in the same way. It is a user of its own next to Claude, with its own switch, history and cursor. Whether it may write depends on your ChatGPT plan.
- What Claude or ChatGPT changed is marked at the edge of the page, right where it is. Point at the icon to see what it was and for whom, then tick it off or take it back. Everybody ticks off for themselves.
- Claude and ChatGPT can comment in documents: they ask right where something is unclear, and point out what they notice. A question shows up in the inbox of the person they work for. Everybody who may edit the page can answer, then they go on and tick off their question.
- If an agent changes a page you take part in for somebody else, you find it in your inbox.
- Kauz for companies: when registering, choose between private person and company. A company account belongs to the company, private accounts stay as they are.
- The administration of a company has an entrance of its own on the sign-in screen, always protected by an authenticator app. It invites people, sets up groups with folders, sets the rules and blocks accounts, but sees no documents.
- People from outside join a company as guests with the account they already have, also in several companies.
- Whoever leads a group adds and removes colleagues right at its folder, on the phone as well. Folders set by the administration carry a lock.
- The lead of a group shares and moves every page of the group, like its owner.
- If somebody of the administration joins a group, its members see a notice in their inbox.
- Whoever leaves a company is blocked at once. After 30 days the account is deleted, pages of groups stay and shared ones go to a colleague.
- In the trash of a group, only its lead deletes pages for good. All others disappear after 30 days.
- Invite somebody by mail while adding them to a meeting. Whoever cannot open the minutes yet can be let in right there.
- Dictation understands "Beschluss …", "Aufgabe für Anna …" and names, also when they were written down a little differently.
- When Claude changes a page you have open, you see its cursor go through the changed places, and a frame around tables. Claude has its icon as a profile picture.
- Little drawings where there is nothing: in an empty inbox, folder or trash, when a search finds nothing, for pages that are gone, and if Kauz stumbles.
- Exports show in the footer when the page was changed last ("Stand 30.12.2026, 16:03 Uhr").
- Bar charts show euros if the table does, or if you choose so with a right click.

### Fixed

- Bar charts have round steps on the axis, and no line runs through the values any more.
- Line charts show euros like bar charts do.
- Documents on the phone show the names at tasks. Before, it said "Jemand".
- An exported PDF carries the title of the page. Before, it was always called "Kauz".
- Whoever only looks at a page made by Claude is no longer listed as having worked on it.
- Words are no longer split in the middle at the end of a line.
- A deadline is exported as a date only, without "in 3 days".
- The start page says "is in it right now" only while somebody has the page open. Before, it stayed for up to 15 minutes after the last change.
- Who is active right now is shown next to the mentions again, and disappears as soon as somebody closes Kauz.
- When somebody works in a table or chart, the others see a frame with the name around it. Before, the cursor just disappeared.
- The cursor of somebody who has left a page disappears at once.
- When two people wrote in the same line of the minutes or the same heading, the letters of one of them came out in the wrong order.
- Several people can write at the bottom of the minutes at the same time without cutting or mixing their sentences.
- The minutes have the same bar at the bottom as documents, with dictation always in reach.
- "!", "[]" and "@" count right away, known people are shown as chips everywhere, and empty points no longer stay behind.
- New minutes are called "Meeting" with the date, and writing starts right in the first line.
- On the phone, a tap on the clock stops it.

## [0.2.1.1] - 2026-12-28

Safer public links and the new keys of Supabase.

Running your own server? Replace the functions `share` and `status` with the new versions, publish the `web/` folder again, and build Kauz with the publishable key and `VITE_SHARE_URL`. Supabase retires the old keys in early 2027; versions built with them stop working then.

### Changed

- Kauz works with the new keys of Supabase.
- Public links are only offered if an address has been set up for them. Links that are still on can be switched off.

### Security

- Public links no longer send along text that was deleted from the document.

## [0.2.1.0] - 2026-12-28

Mostly fixes: tables, sync, sharing, meeting minutes and dictation.

Running your own server? Run `backend/migrations/014_page_rules.sql`, add `kauz://reset` to the redirect URLs in Supabase and publish the `web/` folder again. Older versions of the app keep working.

### Added

- "Forgot password": the link in the email opens Kauz, where you choose a new password.
- If the server refuses a change, Kauz says so and offers to save your text as a page of its own. Until now it was gone without a word.
- An ended meeting can be opened again.

### Changed

- Only the owner of a page can move it to another team or out of a team, and Kauz asks before. Pages of someone who leaves a team go to a manager.
- Signing out only affects this device. Kauz asks before if something has not been uploaded yet.
- Whether the trash empties itself after 30 days is now a setting of the team, no longer of each device.
- The share menu shows the roles in a team, changing them is only possible in the team settings.
- The total row of a table leaves out dates and text.
- Tasks appear in the inbox of the person right away, also with a later date.

### Fixed

- Tables: several people can work in the same table without overwriting each other.
- Tables: percentages, thousands separators, brackets inside functions and empty cells are calculated correctly, and row totals stay right after sorting.
- Tables: wide ones fit on the page in print and PDF, without an empty source below them. Pages with tables take up much less space.
- Tables: dates are sorted by date.
- Charts and graphs: "show in table" finds the right table and scrolls to the row.
- Links in documents look like links and open in the browser.
- PDF on Linux: numbers in tables can be copied and searched.
- Undo takes back the last change of the document, also right after deleting a row or a table.
- Title and sources are saved if you leave the page right after typing.
- Comments stay with their paragraph when its text changes. If the paragraph is deleted, they are listed at the top of the page. A started reply stays with its comment.
- Checklists: web addresses stay complete, and names with accents or hyphens are recognized after the @.
- Dictation on a PC: the text arrives however long writing it down takes, also if you have left the page. Long dictations no longer stop after ten minutes.
- Dictation on the phone goes on after the first sentence.
- Dictation keeps dates like "3. Mai" in one line.
- Meeting minutes: Enter at the start of a task keeps the task, Enter in the title moves on to the text.
- Working out minutes as a document keeps who does what, and a double click no longer creates two documents.
- Inbox: finished tasks stay finished, copied tasks are saved on both pages, and mentions of names starting with Ä, Ö or Ü arrive.
- Public links without a time limit no longer expire at midnight.
- The public page shows links, underlined and highlighted text and the alignment.
- Kauz starts without a connection even after a long break, and syncs again by itself as soon as there is one.
- Changes made offline arrive even if the page was moved to a team in the meantime.
- Pages shared with single people no longer grow while they are open.
- Search still finds the text of a page after it was renamed on another device.
- "Trust this device" also works after a code from the authenticator app, and signing out a device ends its trust.
- The trash also empties itself if Kauz stays open for weeks.
- New folders can be named right away, and people who can only read no longer see "New page".
- Phone: a link to a page that no longer exists says so instead of showing a blank screen, and tasks show the folder of their page.

## [0.2.0.0] - 2026-12-28

The first version with a changelog. The features are the same as in test build 0.1.105.

### Changed

- New version numbers. Updates from any 0.1 test build are recognized as newer.
- Android: the app is now signed with a permanent key and much smaller. Uninstall the old test build once before installing, after it has synced everything. Later updates install over it.

## 0.1.x – test builds (November 25 to December 28, 2026)

Up to 0.1.105 the last number was only a build counter. The most important steps:

### December 24 to 28

- Footnotes, and dividers that split a document into sections. Sections can be selected for printing.
- Graphs as a new module next to tables and charts. All three are edited in place and by right-click.
- Tables: references to other tables, text in formulas, `WENN`, `MIN`, `MAX`, `MITTELWERT` and `ANZAHL`, accounting format.
- Formulas follow when rows and columns are sorted, inserted, deleted or renamed.
- Large documents are much faster.
- The phone respects read and comment rights, and wide tables fit the page.

### December 12 to 13

- The app is now called Kauz, with a new logo and a paper tone.
- Print and save as PDF on desktop and phone.
- Meeting minutes: mention guests and everyone, pause the clock.

### December 6 to 11

- Tables with formulas, bar charts and checklists with people and dates.
- Share single pages with people or teams, manage teams, accept or decline invitations.
- Two-factor sign-in with number matching, authenticator app, recovery codes and trusted devices.
- Own window, tray icon, shortcuts and notifications. Dictation uses the speech input on Android.
- See who is active and who worked on a page.

### December 5

- Start page, documents and meeting minutes in their current form, with folders, trash and search.
- Teams, comments, public links and live collaboration.
- Dictation and a separate view for phones.

### November 25 to 26

- First prototype: notes that work offline and sync between desktop and Android.
