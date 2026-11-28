# Kanji Reader — START HERE

Phone app (Android, installed from Chrome as a home-screen web app) for reading Japanese PDFs,
tapping kanji to look them up, flagging them, and learning them by drawing.

## Current state
- **Build 14** (2026-11-27): Library is a grid of covers (3 across on a phone) under the level headers. Cover = first page drawn at 240 px wide as JPEG (reader.makeThumb), made in the background one book at a time after the Library shows, saved as book.thumb (~13–19 KB each); a book that fails gets book.thumbFail and shows its name on a blank cover. Tap cover or name to open; level picker + ✕ under each cover. Tested in the browser pane on PDFs, CBZs and pictures (8 books, all covers in under 8 s) — not on Che's phone or files.
- Build 13 (2026-11-27): Tadoku levels. Che's Tadoku files are named like f0047p-ame-v4.pdf (f/w + catalog no. + p/e + slug + version) — no level in the name, and the cover badge is a picture, not text. docs/tadoku.js holds catalog no. → level for all 141 free books (scraped from tadoku.org/japanese/free-books/ data-level + cover file names, 2026-11-27); new Tadoku books need the table refreshed. f0024/f0026 are listed under Start and 0 on the site — kept as Start. New "Level Start" group sorts first. Each book row has a level picker ("Lv: auto" or Start/0–10/N5–N1/No level), saved as book.level, which beats everything. Order: hand-set → Tadoku no. → name/folder words.
- Build 12 (2026-11-27): no app change — pushed to prove build 11's one-open update works on the live site.
- **Build 11** (2026-11-27): updates arrive in one open — page reloads itself when a new service worker takes over (controllerchange, only if an old one was in control), checks for updates whenever the app comes back from the background, and the SW install fetches with cache: 'reload' (GitHub Pages' 10-min HTTP cache could otherwise be saved as the new build). Build number also shown at the bottom of the Library. Found because the browser pane showed build 4 with build 10 cached — the old cache-first SW always serves the previous build on the first open after an update.
- Build 10 (2026-11-27): Library grouped by level, read from the file name, else its folders (Che's ruling: from file names, not estimated from kanji). `levelOf()` in app.js matches Level 2 / Lv.2 / L2 / レベル２ / ﾚﾍﾞﾙ2 and JLPT N5–N1; order = numbered levels, then N5→N1, then "No level". Books sorted by name inside a level (was: most recently opened). Tap a level header to fold it (S.libClosed). Folder path saved as book.path for books added by folder. No way yet to set a level by hand.
- Build 9 (2026-11-27): Text view / Page view is remembered per book (book.textMode); every book opens on its pictures unless Text view was chosen for that book. Che saw PDFs with text only and comics stuck on "Opening…" — best guess: the old app-wide Text view was on; text view of a comic decoded every picture first. Text view of picture books no longer decodes pages. Not confirmed on his phone or files.
- Build 8 (2026-11-27): comics (CBZ/ZIP) find pages by file contents, not names — pages with odd or missing extensions, pages in dot-folders, and a zip inside the comic now open (Che's CBZs said "no pages found" on build 7). RAR/7z renamed to .cbz and comics with no pictures now say what they are. `sniff()` in reader.js. Test comics in _test/tricky/.
- Build 7 (2026-11-27): add many files at once. "Open books" takes any number of files; new "Add a whole folder" button (webkitdirectory; untested on Che's phone). Each PDF/CBZ = its own book; pictures in the same folder = one book named after the folder. One file still opens straight into the reader; several land in the Library with "Added N books". Tested: 300 files added in ~1.2 s in the browser pane. Grouping is `groupFiles()` in app.js.
- Build 6 (2026-11-27): opens CBZ/ZIP comics, picture files (several = one book) and scanned PDFs. Pages without text: tap a speech bubble (flood-fill finds its edges) or drag a box (▢ Box) → Tesseract reads it on the phone (ocr.js; jpn = tessdata_fast, jpn_vert = tessdata_best because fast drops short columns like 雨が) → tappable kanji; read text is saved per page (book.ocr) and added to the book’s kanji counts/text, so Kanji tab + stories work. "Other direction" re-reads a bubble.
- Build 5: install fix — service worker caches only the small shell before install, big data in background; manifest has id + separate any/maskable icons; in-app "Install app" button (beforeinstallprompt). Che saw "no app to install" in Chrome on build 4.
- Build 4: Study tab switch "Always draw from memory (skip tracing)" (S.noTrace), applies to every practice mode.
- Build 3: Study tab "Practice by story" — per book, Drill kanji (most-used first) or Fill in the story (sentences in order, one kanji blanked each; place saved per book+scope in S.storyPos). Scope toggle Flagged only / All.
- Build 2: kanji pages show big English meaning + Words list (JMdict common, words in the open book first). Build number lives in `docs/app.js` (`BUILD`) and `docs/sw.js` (`VERSION`) — bump both every build, or phones keep the old cached app.
- Hosting: GitHub Pages from `docs/` on `main` — repo github.com/chelizardo/kanji-reader, live at https://chelizardo.github.io/kanji-reader/ . Ship = commit + push.

## Layout
- `docs/` — the app (plain HTML/JS, no build step). `reader.js` PDF + tap, `practice.js` drawing check, `store.js` flags/SRS, `kanji.js` data.
- `docs/data/` — packed by `node tools/pack.js _data_raw docs/data` from KANJIDIC2 + KanjiVG (r20260714) + jmdict-eng-common 3.6.2 (words.json).
- `tools/serve.js` — local test server on :8765 (`node tools/serve.js`); `/_test/` serves `_test/` (git-ignored; holds Che's Kaeru reader PDF for testing — never commit or publish it).

## Rulings / defaults
- Che's PDFs are real text (not scans). Android only.
- Stroke check tolerance: a stroke passes if shifted up to ~12/109 of the box; fails at 16 (`TUNE` in practice.js). Feel is Che's call.
- SRS: perfect recall moves up a box (0,1,3,7,14,30,60,120 days); help or 2+ missed strokes resets to 10 minutes.
- New/reset kanji: trace with ghost first, then from memory. Only the from-memory pass counts.

## Known gaps
- Vertical-text PDFs: tap boxes are a guess, untested.
- Text view: map/label pages can leak stray furigana.
- "In this book" word counts for verbs match the kanji stem + any hiragana, so words sharing a stem (行く / 行う / 行い) all get the same count.
- Text reading (OCR) was tested only on generated manga-style pages (Noto Sans font), not real manga. Known slips: stray kana (っつ, か), furigana inside bubbles untested.
- Browser-pane testing trap: if the test tab is not the front tab, pages never render (no animation frames). Close stray preview tabs.
