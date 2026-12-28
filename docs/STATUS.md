# Earmark: status

Moved out of `CLAUDE.md` on 27 Dec 2026, so it isn't loaded on every call. Search it; the details of each release are in `HISTORY.md`.

## Releases, newest first, with the files they are about

- **Unreleased** (branch `on-device-books`): books from the device itself, no account needed, shops in Discover, and AudioBookBay no longer comes with the app
  (`src/local-books.ts`, `src/local-books-source.ts`, `desktop/local-files.js`, `src/where-to-buy.ts`, `src/scrapers/personal.ts`, `tools/build/personal.sh`).
  The Christmas theme (1.3.44) is removed. Every tap and switch ticks, and the seek bar has faint notches (`src/scroll-ticks.ts`).
- **Current release: 1.3.61** (versionCode 70): a Kindle with KOReader gets books sent from Earmark (`src/kindle/send.ts`, `tools/readalong/server/pickup.py`, `earmark_books.lua`, `earmark_watch.lua`), underlines along with the audio
  (`src/kindle/live.ts`, `follow.ts`, `earmark_follow.lua`) and accepts another copy of the same edition; on the desktop the player opens and closes in one spot.
  1.3.60: downloads resume and go on in the background, "ready" notifications, a Downloads page and downloading from the player
  (`src/background.ts`, `src/ready-watch.ts`, `EarmarkJob.kt`, `DownloadsSheet.tsx`), and books with `[` in a file name can be downloaded.
  1.3.59: the phone's player is pulled down to close and its cover flies to and from the mini player (`PullPage.kt`, `usePullDown`), and panels slide away.
  1.3.58: a download is kept once, in a folder other apps can open (`src/downloads/shared-folder.ts`).
  1.3.57: gentler vibrations and a faint tick per cover on the shelves (`src/touch.ts`, `src/scroll-ticks.ts`), and a queued read-along names the book being built.
  1.3.56: a book removed while preparing can be sent again from Discover (`src/added.ts`), and seeders show. 1.3.55: Kindle sync (`src/kindle/`), a lighter sync (`src/sync/places.ts`), several EPUB servers and sites searched
  directly for EPUBs (`src/readalong/ebook-servers.ts`), and covers that no longer get stuck on one device. 1.3.54: simpler menus and Settings, daily backups (`src/auto-backup.ts`), Earmark's own signing key, screen tests, and
  packages for Linux phones (`tools/build/flatpak.sh`). 1.3.53: seven changes for speed (`src/slices.ts`, `usePlayback`, the expo-audio patch) and four failures that were
  silent (`src/player/save-watch.ts`, `CrashScreen.tsx`, `desktop/secrets.js`). 1.3.52: 16 interface fixes and safer storage (a failed read is never taken for an empty value; read-alongs
  have one entry per book, `src/book-store.ts`). 1.3.51: a slow or failed sync no longer loses the place (`src/player/unsure.ts`).
  1.3.50: other debrid services (`src/debrid/`) and a faster start of the app and of
  playback, streamed or downloaded. 1.3.49: sources are kept off the home network, with a switch for one hosted there
  (`src/scrapers/home-network.ts`). 1.3.48: 38 fixes from a scan by opencode. 1.3.47: fixes from two checks for bugs and security, downloads on Wi-Fi only
  (`src/network.ts`), "Save files to a folder" (`src/save-files.ts`) and Electron 45. 1.3.46: late in a downloaded book the next book of its series is downloaded,
  and the ending page offers it (`src/next-in-series.ts`). 1.3.45: Ask the book, questions answered from the part heard
  so far (`src/ask-book.ts`). 1.3.44: a light Christmas theme with snow and trees, December only
  (`src/components/Festive.tsx`). 1.3.43: an optional switch to match the phone's dark mode (`resolveTheme`,
  `src/use-theme.ts`). 1.3.42: five themes picked per device (Settings → Look, `src/theme.ts`) and small
  motions (`src/components/motion.tsx`). 1.3.41: a phone call pauses the book (ExoPlayer owns audio focus, in the expo-audio
  patch), plus the fixes from a bug and security check. 1.3.40: a progress bar above the read-along text while it is still building
  (`src/readalong/build-progress.ts`). 1.3.39: chapters for a file that is one "Book" of a volume, and such files play in
  Book order (`lookupNames`, `byBookNumber`). 1.3.38: "Read now" while a read-along is still building, and an old read-along no
  longer hides a new build (`effectiveReadalong` in `src/readalong/anchors.ts`). 1.3.37: chapters for British and full-cast editions, a clearer chapter list, and
  the story stops at the listener's spot. 1.3.36: "Back to …" after a jump (`src/player/jump.ts`), The story so far
  (`src/story.ts`), and picking or changing a finish date (`src/calendar.ts`). 1.3.35: "Earlier" no longer dates a book
  today on Hardcover, and each book of a series can be marked finished from the chapter list. 1.3.34: a page when a book ends, a card between books of a series, and finishing a
  book whose glossary is still to come (`src/ending.ts`). 1.3.33: real chapters inside each book of a series, from the file's own marks or
  looked up online (`src/chapters/lookup.ts`), and clearer AI service errors. 1.3.32: stars under the covers on the Finished shelf, and "Move to Want to listen"
  for a started book, with its place kept (`src/set-aside.ts`). 1.3.31, the same day: the Library as shelves (`src/library-shelves.ts`), a new chapter list with
  tidy names (`src/chapter-names.ts`, display only), seek bars that cover the current chapter plus a strip for the whole
  book (`src/components/BookStrip.tsx`), and a sleep timer that fades out and offers "Find my place" (`src/bedtime.ts`).
  Start new work from `main`.

## Known bugs

- **Large drags on the seek bar aren't smooth** (the user, 28 Dec 2026, on their Pixel 7), like pulling the player down before 1.3.59. To be fixed later, not looked into yet.
  Likely the same cause: the bar follows the finger in JavaScript (`TouchScrubber`, `src/components/Scrubber.tsx`: a `PanResponder` and a `setDrag` that redraws it on every move), and JavaScript is busy for seconds after a book opens.
  The pull was fixed by letting Android move the page (`PullPage.kt`; "1.3.59: smoother" in the history). Check first whether it also happens long after opening, and without the notches' vibrations, which are newer (`scrubTicks`).

## Ideas

**Ideas**: every earlier one is built. Offered on 24 Dec and not yet picked: a note on a clip shown on the ending
page, and sharing progress with one other person. Turned down on 22 Dec: Android Auto, shake to extend the sleep timer, a
home screen widget, skip silence/volume boost. (Broader achievements: the quiz and year in review were built instead.)

**Advertising, later** (the user, 28 Dec 2026): not to be built yet, but the app must stay able to take it. At most one small card per look at the Library.
Its place: one more `Row` kind in `src/screens/LibraryScreen.tsx`, put between two shelves where `rows` is made (as `blank` is), so it scrolls along and never covers anything or sits in the player.
Decide in one pure function whether to show it, off in personal builds, on a TV and offline. Nothing may load or be counted before the user turns this on; the choice of network, consent and a privacy text come first.

## Not yet seen for real

Take a line off once the user or a real device has shown it to work.

- Unreleased: the purchased mark (`src/purchased.ts`) reaching a second device. Versions up to 1.3.61 carry it along but don't obey it.
- Unreleased: the added vibrations (seek bar, switches, every tap), on any phone but the user's Pixel 7 (there: "it works").
- Unreleased: the shop links on a TV (the user's onn has the Downloader app for a browser).
- Unreleased: books from the device on a real phone, an SD card or the Flatpak (whose dialog hands out paths of its own), a very large folder on Android, and the desktop's real dialogs.
- 1.3.61: the player's carets in one spot and the player staying beside the read-along text, in the real desktop app (tried in headless Chrome).
- 1.3.60: its parts one by one on a real phone (the user tried test builds with their own account: "it works", without saying which parts), another service than TorBox, Android 13 and older (`DownloadService`), a TV, a restart of the phone partway, and the ready check
  at the times Android picks itself (on the emulator it was made to run). Tried on an emulated Android 15 phone with a made-up TorBox.
- 1.3.59: closing by a pull run by Android itself, on a phone (the user tried the pull up to the build before: "works great"), a pull while reading along on any device,
  and the sliding panels and the player on a TV or the desktop app.
- 1.3.58: downloads in `Android/media/<app>` (`src/downloads/shared-folder.ts`) on a TV. On the user's phone a new download and the move "both worked" (27 Dec).
- 1.3.58: the question after "Save files to a folder" whether to remove Earmark's own copy (`removableCopy`, `src/save-files.ts`), on any device.
- 1.3.57: the queue message on a TV or the desktop app, and the vibrations on any phone but the user's Pixel 7 (there: "This is great"; the queue message "works perfectly").
- 1.3.56: seeders and sending a removed book again on a TV or the desktop app (the user tried them on the phone: "it works", without saying which parts).
- 1.3.55: the lighter sync and the lost-data fixes on a TV or the desktop app (the user tried a test build on the phone: "it works", without saying which parts).
- 1.3.55: several EPUB servers syncing between two real devices, one of them on an older version.
- 1.3.55: the direct EPUB sources (`scrapers/ebooks-*.json`) on a TV or the desktop app (the user tried them on the phone: "it works", without saying which parts).
- 1.3.55: EPUBs by direct download through TorBox, with a real account (written from TorBox's documentation).
- 1.3.61: "Send to Kindle" works on real devices, downloading by itself included (43 seconds after sending, 28 Dec); what looking for books costs in battery is not yet seen.
- 1.3.61: highlighting along on a Kindle (`src/kindle/live.ts`, `follow.ts`, `earmark_follow.lua`) with the phone locked for long, and on any devices but the user's Pixel 7 and Kindle (there, 28 Dec: "it's in step"). Kindle sync itself works there too.
- 1.3.54: the Linux phone packages on a real phone (sound, on-screen keyboard, lock screen, playing with the screen off); automatic backups on Android (the folder picker, writing and thinning out; the desktop part only with a made-up bridge and unit tests),
  and an update to Earmark's own signing key on a real phone or TV (tried on an Android 15 emulator).
- A TV evening through `docs/TV-CHECKLIST.md`, which covers most of what follows.
- 1.3.53: the seven speed changes on a TV or the desktop app (the user tried a test build on the phone: "works well", without saying which parts).
- 1.3.53: the warning for a place that can't be saved, the unreadable-key page, the crash screen and safer desktop keys, on a phone, a TV or with a real keyring (tried in a browser and in Electron).
- 1.3.52 on a phone or TV: the storage change on a real library, the options button on TV shelves, TalkBack, large text (tried in a browser only). Its desktop app was only started, up to the sign-in page.
- 1.3.51's sync fix on a phone, a TV or the desktop app (tried in a browser against a fake gist).
- 1.3.50 on a TV or the desktop app, and any service but TorBox with a real account (the user tried it on the phone: "works well").
- 1.3.49's block and switch on a phone or TV, and the switch with a real source at home.
- 1.3.48's fixes on a phone, a TV, a real account or a real build on the read-along server (which runs 1.3.48's code).
- 1.3.47's fixes and Wi-Fi-only downloads on a real phone or TV (saving to a folder works on the phone: the user, 27 Dec), and
  its desktop app updating itself from Electron 38.
- The story so far and undo jump on a TV. Picking a finish date on a phone, a TV or a real Hardcover account.
- A book put back under Want to listen syncing between two real devices (1.3.32).
- The Library shelves and the bedtime timer on a TV (the shelves not even on an emulated one). On the phone the user says the sleep timer works (27 Dec),
  without saying whether the screen was locked.
- The weekly goal on a TV or syncing between devices, and old clips coming back anywhere but a browser with made-up
  data. The first real clip can come back in late January 2027 (clips began on 22 Dec and must be 30 days old).
- Who's this again? on a TV, and how often it names the wrong speaker (no tally was kept).
- The book ending page and card on a TV, and their rating reaching Hardcover.
- 1.3.46's next-in-series download on a real phone, and its Audible lookup at all (tried offline in a browser only).
- Ask the book on a TV or the desktop app, and how often its answers are wrong (seen working on the phone only).
- 1.3.42's motions on a real phone, and the Midnight, Forest and True black themes on any device; none of it on a TV.
- 1.3.41's call pause in the car (seen with a call on the phone alone). 1.3.40's progress bar on a phone, a TV or with the real read-along server, and for a build by the desktop's own tool:
  tried in a browser against a fake server only.
- 1.3.39 on a phone or a TV: tried by the user on the desktop only.
- 1.3.37 on a phone: its fixes were tried on the desktop only.
- Real chapters on a TV, and read from a downloaded book (`src/chapters/local.ts`).
- Faster Gemini (1.3.30) with a real key: tested against a fake service only.
- The new look on a real TV: checked in Electron and on an emulated TV with made-up books.
- Clips, Catch me up, the year in review and "Previously on…" on a TV; the recap's quality is only known from
  the user's "Good" on the desktop.
- The read-along server runs 1.1.0 (`/readalong/v1/health` checked 24 Dec). Reading along while it still builds works (the user, 27 Dec);
  not yet seen on a TV. Update steps under "Read-along server" in the history.
