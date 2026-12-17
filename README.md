# Juris Point

One workspace for every matter across courts, tribunals and authorities: MahaRERA, the State Consumer Commission, the JMFC Chikhloli criminal application, KBMC, the Bombay High Court writ and the Society disputes. Add more matters yourself with **New case**.

For each case it keeps an overview, a timeline of hearings and orders, documents you can open and download, tasks, a list of dates for synopses, and a counsel panel run by Claude for briefings and drafts.

## Run it

Needs Node.js 18 or newer. There is nothing to install.

```bash
cd ~/Projects/juris-point
cp .env.example .env        # put your Anthropic API key in ANTHROPIC_API_KEY
npm start
```

Open http://127.0.0.1:8787. The first time, it asks you to create the admin account; this works only on the computer the server runs on.

Without an AI key, everything except the counsel panel, **Add document** and **Pull data** works. Add a key in **Settings → AI provider** (Claude, ChatGPT or Gemini), or put `ANTHROPIC_API_KEY` in `.env`.

To convert Word files to PDF, install LibreOffice once (Ubuntu: `sudo apt install libreoffice-writer`). If it isn't on the PATH, set `SOFFICE_PATH` in `.env`.

To pull from portals (MahaRERA, e-Jagriti), install the browser engine once:

```bash
npm run setup-portals      # npm install + npx playwright install chromium
```

## Users and sign-in

Everyone signs in with a username and password. Passwords are stored hashed (scrypt) in `data/users.json`, and sign-ins last 12 hours. After five wrong passwords from one address, sign-in is blocked for 15 minutes.

| Role | Can |
|---|---|
| admin | Everything, plus add and remove users (Users page in the sidebar) |
| advocate | Add and change cases, entries, documents and tasks; use counsel |
| member | Same as advocate (for committee members) |
| viewer | Read only |

From the terminal:

```bash
npm run user -- add priti --role member --name "Priti Shirsath"
npm run user -- passwd devendra
npm run user -- remove priti
npm run user -- list
```

Anyone can change their own password on the Users page; only admins see the user list.

## Using it

- **Sidebar.** Dashboard, Diary and Documents at the top. Under Forums, click a forum to open it and list its cases; click a case to open it. On a phone the sidebar is behind the ☰ button.
- **Dashboard.** Next date, the coming dates (the soonest one highlighted), orders overdue, a timeline of all matters, open tasks and recent documents.
- **Diary.** Every listed date across forums, like a personal cause list. Copy it as text or print it.
- **Documents.** Every paper on file, filtered by forum, case or type, or found by search. Each one opens or downloads. Each forum page and each case's Documents tab show their own documents.
- **Add document.** Upload a PDF (typed or scanned), photo or Word .docx. Claude reads it (Marathi too), picks the case, writes a summary, flags contradictions and proposes timeline entries. You confirm before anything is saved.
- **Case tabs.** Overview (stage, issues, parties, points to check, editable number and next date), Timeline (add roznamas and orders), Documents, Tasks (with due dates and who is responsible), List of dates (copy or print for synopses and written submissions), Counsel.
- **Counsel.** Full briefing, Hearing prep note, Draft letter asking for early orders, or Synopsis for a new advocate. All of them use the case record, its documents and related orders in your other matters.
- **Document checklist.** Each case's Documents tab lists the papers it should have. Mark each one *On file*, *To upload* or *Not needed*, link it to the uploaded document, and add anything else you think matters. The case header, forum cards and dashboard show the percentage on file, or "All documents up to date". When you add a document, Claude suggests which checklist item it is.
- **Settings.** Portal connections, AI provider, users and your password.
- **Portal connections.** One per portal login, each with its own name, so two cases on the same portal with different logins stay apart (for example "MahaRERA · Society login" and "MahaRERA · Personal login"). Each one stores the portal, username, password (encrypted), and the cases it covers.
- **Pull data.** On a connection, in Settings or on the case page. Juris Point opens the portal in a hidden browser and fills in the username and password. When the portal shows a captcha it shows you the picture, and when it sends an OTP it asks for it: you type the answer and it carries on. It doesn't try to solve captchas itself. It then opens each linked case by its number, reads the case page and tabs such as Roznama or Case History, and the AI turns that into proposed timeline entries. You review them before saving, and a text copy of the pages is filed with the case's documents.
- **Chat.** Ask questions about all your matters or about one case (**Ask about this case** on any case page). Answers use the case details, timeline, document summaries, checklist and tasks. Ask about Acts, sections, rules and judgments too. Tick **Search the web for judgments and law** for current judgments and circulars with source links. Only the question is sent to search then, with names and case numbers removed. Each user's chats are saved and private to them.
- **AI usage and limits** (Settings). Requests and tokens this month and today, a 30-day chart, use by feature (chat, counsel, document reading, portal pull) and by user. Admins can set a monthly token limit, a daily request limit for everyone and for each user, and prices per million tokens for a cost estimate. When a limit is reached, AI features stop with a clear message.
- **Every upload becomes a PDF.** Only PDF, Word (.doc, .docx), JPG and PNG are accepted. Photos are combined into one A4 PDF in the browser (choose several to make a multi-page PDF), and Word files are converted on this computer with LibreOffice. The PDF is what is stored, opened and downloaded.
- **Search.** The search box (or press `/`) looks across cases, timeline, documents and tasks.

## What is where

| Path | What it holds |
|---|---|
| `public/index.html` | The app. The built-in matters are in the `CASES` and `EVENTS` arrays in its script. |
| `public/claude-shim.js` | Connects the page's `claude.use("sample" / "db" / "assets")` to this server. |
| `server.js` | Web server: sign-in, data, uploads, Claude API calls. |
| `auth.js`, `login.js` | Users, sessions, sign-in pages. |
| `settings.js` | Portal connections and AI providers; encrypts saved passwords and keys. |
| `ai.js` | Claude, ChatGPT and Gemini behind one interface. |
| `portal.js` | Portal sign-in with captcha/OTP hand-off, and case page reading. |
| `usage.js` | AI usage log and limits. |
| `convert.js` | Word to PDF with LibreOffice. |
| `scripts/user.js` | Terminal user management. |
| `data/*.json` | Your records: `docs`, `entries`, `tasks`, `cases`, `meta` (case details and checklists), `assets` (file map), `users`, `chats` (per user), `usage` (AI calls, last 120 days) and `settings` (connections, AI and limits; secrets encrypted). |
| `data/.secret` | The encryption key for saved passwords and AI keys (unless `APP_SECRET` is set). Keep it with your backups: without it saved passwords can't be read. |
| `documents/` | The uploaded files. |

To back up, copy `data/` and `documents/`.

## Tools in the sidebar

- **Search**: finds words inside every document. Click **Make all documents searchable** once; typed PDFs take seconds, scans are read with OCR (English and Marathi, a few seconds a page, needs internet the first time to fetch the OCR engine). New uploads become searchable automatically. Devanagari digits match English ones, so 0938 finds ०९३८.
- **Drafts**: letters and applications drafted from a case's record in English, Marathi or both. Edit them on screen, then copy, download as a Word file, or print / save as PDF. Unknown facts appear as [placeholders]. Every draft needs checking before it goes out.
- **Deadlines**: pick the case, what's due (MahaRERA appeal 60 days, consumer appeal 45 days, criminal revision 90 days, RTI periods, co-op appeals and others, or a custom period) and the start date. The last day goes into the diary, the calendar and the reminders. Check the periods with your advocate.
- **Costs**: fees agreed and payments made, per case and per person, with mode, reference (UTR, cheque no.), who paid, and a screenshot or PDF as proof. Shows agreed, paid and balance; exports to CSV. Each case also has a Costs tab.
- **Hearing pack** (button on every case): one PDF with a cover page, index, case note, list of dates, points to check and your notes, then the chosen documents marked Exhibit A, B, C, with every page numbered.

## Reminders, calendar and backup (Settings)

- **Email reminders**: the evening before and the morning of every date, and some days before each deadline. For Gmail, use smtp.gmail.com, port 465 and an App Password (myaccount.google.com/apppasswords). Reminders are sent while Juris Point is running.
- **Calendar**: subscribe to the address shown (Apple Calendar, Outlook, Thunderbird on this computer), or download the .ics file and import it into Google Calendar. Google can't subscribe directly because Juris Point runs on your computer, not on the internet.
- **Backup**: set a passphrase, then turn on the nightly backup (an encrypted .jpbackup file in a folder you choose; keep the last 7 to 60) or click **Download backup** and upload the file to Google Drive. **Restore** puts a backup back; your current data is first moved to a restore-safety folder. Without the passphrase a backup can't be opened. The .env file (API keys) isn't in the backup.

## Dashboard layout

Drag a panel by its **⠿** handle to move it (or focus the handle and use the arrow keys). Drag a panel's bottom-right corner to make it wider, narrower, taller or shorter; double-click the corner to reset that panel. **Arrange panels** lets you hide panels, show them again, or reset the whole layout. The layout is saved in this browser.

**Hearings so far** lists every case with its filing date, first hearing, latest hearing, number of hearings and next date. Click a column heading to sort by it. The figures come from each case's timeline: the earliest Filing entry and the Hearing entries up to today. The same summary is at the top of each case's Overview.

## Uploading many documents at once

**Documents → Upload many** (or **Upload many** on a case's Documents tab, which ticks that case for every file).

1. Choose files, choose a whole folder, or drop them on the page. PDF, Word, JPG and PNG; up to 300 at a time. Each file becomes one PDF.
2. Each file is checked against everything already on file:
   - **The same file** (same bytes, whatever its name) or **the same text** (another copy of a typed PDF) is recognised. By default it's not stored again; instead the copy on file is linked to the cases you tick.
   - **Two copies in the same upload**: the second is skipped.
   - With Claude reading, a **different scan of the same paper** is flagged too ("Claude thinks it's the same paper"), so check those before saving.
3. Cases are matched from case numbers (583/2026, CC12501710, SC/27/CC/165/2024, the CNR, the MahaRERA project number), flat numbers, party names, and forum words in the file name (for example "KBMC"). With **Let Claude read each document** ticked, Claude confirms the cases and fills in the title, date, type and summary. Tick or untick cases on any row; a document can belong to several.
4. Click **Save**. Rows with no case ticked wait until you pick one.

The first time the page opens, Juris Point fingerprints the documents already on file. If it finds older duplicates, they're listed at the bottom with **Merge**, which keeps one copy linked to all their cases.

The single **Add document** button also checks for duplicates: if the file is already on file, it offers to link that copy to another case instead.

## Connecting to MahaRERA and e-Jagriti (captcha)

Both portals ask for a captcha at every sign-in, so connecting is a step you do yourself:

1. **Settings → Portal connections → Edit** (or **Add connection**). Type the username and password, then click **Save and connect**. A connection you've already saved has a **Connect** button.
2. Juris Point opens the portal's sign-in page in its own browser and fills in your username and password. The portal's captcha picture appears in the dialog.
3. Type the characters and click **Connect**. If the picture is hard to read, click **Refresh picture**. If the portal says the captcha was wrong, you get a new picture to try again.
4. The card now shows **● Signed in**. **Pull data** uses that sign-in and asks for no captcha, until the portal ends the session (usually after a few hours of inactivity, or when you sign in somewhere else). After that, the card shows **○ Not signed in**, and the next Connect or Pull shows a new captcha.

Type the captcha from Juris Point's dialog, not from the portal open in your own browser: each captcha picture belongs to one sign-in, so one copied from Chrome won't work.

Juris Point never tries to read or solve the captcha itself. The saved sign-in (the portal's cookies) is encrypted like the passwords. **Sign out** on the card deletes it. Changing the username or password deletes it too.

### eCourts (district courts: JMFC Chikhloli)

eCourts has no sign-in, so its connection needs only the case's **CNR number** (4 letters and 12 digits, for example MHTH320136712026). Tick the case under "Cases this login covers" and the CNR fills in from the case. **Pull data** opens eCourts, enters the CNR, and shows you eCourts' captcha picture: type it and click **Search**. You type a captcha on every pull, because eCourts asks for one on every search. Juris Point then reads the case status and hearing history.

## Settings (`.env`)

| Name | Default | Meaning |
|---|---|---|
| `ANTHROPIC_API_KEY` | (empty) | Needed for counsel and document reading. Usage is billed to this key. |
| `PORT` | `8787` | Port. |
| `HOST` | `127.0.0.1` | Only this computer can open it. |
| `SECURE_COOKIE` | `0` | Set `1` when served over HTTPS. |
| `SESSION_HOURS` | `12` | How long a sign-in lasts. |
| `CLAUDE_MODEL` | `claude-sonnet-5-5` | Model for ordinary calls. |
| `CLAUDE_MODEL_COMPLEX` | `claude-opus-5-5` | Model for briefings and reading documents. |
| `APP_SECRET` | (empty) | Encryption key for saved secrets. If empty, a random key is kept in `data/.secret`. |
| `SOFFICE_PATH` | (empty) | Path to LibreOffice's `soffice`, if it isn't on the PATH. |
| `ANTHROPIC_BASE_URL` | (empty) | Send Claude calls through a proxy or gateway instead of api.anthropic.com. |
| `PORTAL_HEADFUL` | `0` | Set `1` to watch the browser while it signs in to a portal (handy if a portal changes its page). |

## Sharing with your committee or advocate

Sign-in protects the app, but it is plain HTTP. Before letting others reach it from outside your computer, put it behind HTTPS: for example Caddy or nginx as a reverse proxy, or a Cloudflare Tunnel. Then set `HOST=0.0.0.0` (or keep 127.0.0.1 behind a local proxy) and `SECURE_COOKIE=1`. Don't expose it over plain HTTP.

## Notes

- `.gitignore` keeps `.env`, `data/` and `documents/` out of git. They hold private case papers and password hashes.
- Old Word `.doc` files can't be read in the browser. Save them as `.docx` or PDF first.
- PDF and Word reading load pdf.js and mammoth from public CDNs on first use, so they need an internet connection.
- The claude.ai version (the "Juris Point" artifact) keeps its own copy of the data. Pick one as the main record.
- Saved portal passwords are encrypted, but anyone who can read both `data/settings.json` and `data/.secret` on this computer can decrypt them. Keep the folder private. To keep the key out of the folder, set `APP_SECRET` in `.env` instead.
- Portals change their pages from time to time. If a pull stops at sign-in, set `PORTAL_HEADFUL=1`, try again, and tell Claude what you see. The sign-in steps are in `portal.js`.
- Pull reads text pages only. Roznama and order PDFs linked from a portal still need **Add document**.
