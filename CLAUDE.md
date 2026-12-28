# Earmark

Audiobook player for TorBox (and, untried, other debrid services): one Expo/React Native codebase, built as an Android app (phone and Android TV)
and as a Linux desktop app (Electron wrapping the web export). `tools/readalong/` is a separate Python tool.

This file loads on every call: keep it short. Per-release detail goes in `docs/HISTORY.md`; search that for
the feature you are changing instead of reading it whole. Read `tools/readalong/STATUS.md` only for
read-along work.

## Now (27 Dec 2026)

- **Current release: 1.3.60** (versionCode 69): downloads resume and go on in the background, "ready" notifications, a Downloads page and downloading from the player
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

**Goal, in the user's words**: better than Audible, "engaging and useful/fun but not bloated", and
completely free to run (no paid services; AI features use the user's own free key).

The feature pause of 26 Dec was lifted by the user the same day; the TV checklist waits until they are back at the TV.

**Ideas**: every earlier one is built. Offered on 24 Dec and not yet picked: a note on a clip shown on the ending
page, and sharing progress with one other person. Turned down on 22 Dec: Android Auto, shake to extend the sleep timer, a
home screen widget, skip silence/volume boost. (Broader achievements: the quiz and year in review were built instead.)

**Not yet seen for real**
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
- 1.3.55: Kindle sync (`src/kindle/`, `tools/koreader/earmark.koplugin`) on a real Kindle or with a real gist (tried in KOReader on this computer, with
  real books and a made-up GitHub). The user's Kindle is jailbroken, but they are away from it.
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

## Rules

- **Public repo.** Never put server addresses, keys, tokens, e-mail addresses or other personal details in
  tracked files; they belong in `private/` (ignored by git). The earlier history is in the private
  `KeyTen4T/Earmark-private`; the old checkout beside this one holds it too and must never be pushed.
- A Claude session must never see the read-along server's secrets, nor read the user's keys from the app.
- Pushing work-in-progress branches is fine. Ask before pushing `main`, releasing or publishing.
- Never add or delete torrents in the user's TorBox while testing.

## Code rules that are easy to break

- **Pure logic** goes in modules without react-native/expo imports, tested with Node's runner.
- **Storage** (`src/storage.ts`): every read-modify-write goes through `serial` (`src/write-queue.ts`). A queued
  function must never call another queued one: it would wait on itself.
  "Couldn't read" is not "empty": never delete or send anything because a stored value came back empty. What grows per book gets
  an entry per book (`src/book-store.ts`), as Android can't read one over about 2 MB.
- **Sync** (`src/sync/merge.ts`): stamped per entry, last write wins; a removal needs a tombstone. New data
  gets its own top-level key, because older versions carry unknown top-level keys through but drop unknown
  fields inside a record. Partial read-along records never enter the `readalong` key.
  While a book plays only the places are sent, in a gist of their own (`src/sync/places.ts`); the whole document still holds them, for versions up to 1.3.54.
- **Player** (`PlayerContext.tsx`): only what draws the position may call `usePlayerTick()`; everything else
  uses `usePlayer()`. A newer position from another device wins through `src/player/adopt.ts`.
- **Player hooks**: `PlayerScreen` itself uses `usePlayback()`; what follows the playhead is a small component of its own. A screen that only starts or stops books uses `usePlayerActions()` / `useNowPlayingId()`, which never redraw it for a
  chapter change. While `checking` is set (a sync beside playback that just began) nothing may save the position, or, once the
  sync is `late`, only with `holdingStamp` (`src/player/unsure.ts`), so it never beats newer listening elsewhere.
- **Account calls** (list, add, delete, links) come from `src/debrid`, never from `src/torbox.ts`, and texts name the service with
  `debridName()`, read while rendering.
- **Web downloads** (EPUBs TorBox fetched from a link) have negative ids (`listWebDownloads`). Look an EPUB up with `findInAccount`, never in `listTorrents` alone, and always
  tell the user when something is a direct download.
- **EPUB servers** (`src/readalong/ebook-servers.ts`): a list that syncs per address. The old single address (`ebookSearch`) stays its first entry for versions up to 1.3.54,
  so change servers only with `putEbookServer` / `removeEbookServer`. On/off is per device, in the disabled sources as `epub:<address>`.
  One with a source file (`kind: "ebook"`, SCRAPERS.md) searches a site directly and is never the first entry: an older version would ask it in the wrong format.
- **Timers** stop on Android while the phone is locked. Anything that must happen then hangs on the player's status reports,
  or on `startTimer` (`src/player/timer.ts`) when the player has failed and sends none.
- **Network**: use `fetchWithTimeout`. **AI**: `askJson` with the user's own key, per device. Text sent to it
  stops before the listener's spot, and claims are checked against the text (`src/quiz.ts`, `src/previously.ts`).
- **Files in a picked folder** (Android): write with `copyInto` (`src/surround.ts`); expo-file-system's `copy` fails there.
- **Downloads** live in a folder the user can open. Delete only files the record or its `shared.json` names, never the folder's other contents, and an original only after its
  copy is saved as the one to play. expo-file-system can't create files there: use `src/downloads/shared-folder.ts`. A file with `saved` keeps that name. Names there go through `plain` (`state.ts`): a `[` in one makes every `File` call throw. Versions up to 1.3.57 don't see moved books.
- **Unfinished downloads**: `kept` in a file's record is what is certainly on disk (`syncFile` first), and only that much is resumed from; the final size must still match. No connection means
  waiting (`hold`), never a failure. The JS loop downloads; Android's job (`EarmarkJob.kt`) only keeps it alive, or starts it again without a screen (`runDownloads`), so nothing there may need the UI.
- **Notifications** go through `src/background.ts`, and only while the app is closed; open, it is a toast. Permission is asked once, at the first download or added book.
- **Download buttons** in any menu are `DownloadControls`, and what to say after starting one is `sayStarted`.
- **Vibrations** go through `haptic` (`src/components/ui.tsx`) or `brush` (`src/touch.ts`), never `Vibration`: it is far too strong. The user picked the strengths.
- **Titles**: show them with `displayTitle` / `displayAuthor` (`src/book-name.ts`). Never overwrite a title,
  author or cover the user chose.
- **Look**: the name of a book is set with `bookFont(size)` (`src/theme.ts`; `Sheet` has a `book` prop), without a
  bold weight. Take colours from `C`, `accentWash` (accent text on it: `accentOnWash()`), `bgWash` and `tint`, never typed in, and read them while rendering: themes
  change `C` in place, so a colour copied out at load time stays in the old theme. Motion goes through
  `src/components/motion.tsx` (still on a TV and with reduced motion). Fade pictures in with `FadeInImage`.
  Nothing that moves past the status bar may sit in a `SafeAreaView`: on Android it skips every frame in which its overlap with the bar changes.
  What follows a finger must not wait for JavaScript, which is busy for seconds after a book opens: on Android the player is pulled by `PullPage.kt` (`modules/earmark-surround`), in a browser by `usePullDown`; keep their rules alike.
- **TV**: use `Tap`, `Button` and `Input` from `src/components/ui.tsx`, or a remote can't reach the control. Code
  touching native handles must sit behind `isTV`, or the web export goes blank.
- **Toasts** show above the player and any `Sheet`, which mount their own `ToastHost`. Any other full-screen `Modal` needs one too.
- **Desktop keys**: a screen that registers with `useEscape` stops space and the arrows from controlling the book, unless it passes `playbackKeys`.
- **Player reads**: an action that needs the position only when it runs uses `positionNow()`, not `usePlayerTick()`.
- **Read-along server**: the token goes only to https, or plain http on this computer or the home network
  (`insecureServerUrl`).
- **Sources** are strangers: any address one gives goes through `publicAddress` / `publicCover` (`src/scrapers/home-network.ts`).
- **AI features** are only offered while `useHasAiKey()` is true, and live on one page (`AskSheet`): add a new one there, not to the player's menu.
- **Settings**: what is set up once goes under Advanced.
- **Automatic backups** (`src/auto-backup*.ts`) delete only files this device wrote itself.
- **Kindle sync**: the app writes only `earmark-to-reader.json`, the plugin only `earmark-from-reader.json`; the plugin never touches the sync gist. Its trouble never
  fails a sync. `checkOf` and the plugin's `core.check` must count alike (`tools/koreader/checks.json`).
- **Narrator preview** may delete only a torrent its own add returned.
- **Expo upgrades**: re-check `patches/` and `modules/earmark-surround/` (1.3.18 in the history). The expo-audio patch
  also makes ExoPlayer own audio focus (`setAudioAttributes(…, true)`) and turns off expo-audio's own focus requests;
  without it a book resumed from a car, headphones or the lock screen plays muted through a phone call.

## Delegating to opencode

The delegation and round-trip rules are global, in `~/.claude/CLAUDE.md` (source:
`tools/ocd/CLAUDE.global.md`, installed by `new-machine.sh`). For this project pass
`--check "npm run typecheck && npm test"`, and never send opencode adding torrents.

## Checks

```bash
npm run typecheck
npm test
npm run test:koreader  # the Kindle plugin against a made-up KOReader, in LuaJIT
npm run test:screens   # opens every main screen in headless Chrome with a made-up account; needs a minute
```

A changed button label or menu usually needs its check in `tools/screens/run.mjs` changed too. A picture of each screen:
`node tools/screens/run.mjs <web folder> <folder for pictures>`.

Pure logic lives in modules with no react-native/expo imports so it runs under the Node test runner:
`src/sync/merge.ts`, `src/player/recovery.ts`, `src/book-math.ts`, `src/downloads/state.ts`. New test
files are registered in `test/engine.test.ts`.

## Testing without touching real accounts

- **App in a browser**: `npx expo export --platform web --output-dir <tmp>`, add a `<script>` before the bundle
  in `index.html` that sets `localStorage['secret:torbox_api_key']` to a dummy value and replaces `fetch` for
  `api.torbox.app` (`/torrents/mylist` returns fake torrents with `files`, `/torrents/requestdl` a local MP3,
  everything else an error), and serve it on localhost with a server that supports Range requests
  (`python3 -m http.server` does not).
- **Electron**: never `--ozone-platform=headless`: it crashes, and the crash dumps bog the computer down. Run
  one copy at a time in a minimised `Xephyr`, under `prlimit --core=1`, with a throwaway `--user-data-dir` and
  `--remote-debugging-port=0`. Windows popping up on the user's screen bother them.
- **TV**: an emulator can pose as one (22 Dec in the history, "Testing on a TV").
- **Phone** (Pixel 7 over adb): wrap adb in `timeout`, check nothing is playing, then `adb install -r`. Start it
  with `am start -n app.earmark.audiobooks/.MainActivity`, without `-W`; it won't start while the phone is locked.

## Building

- Desktop: `npm run desktop` (run from source), `npm run desktop:dist` (.deb and AppImage in
  `desktop/dist/`).
- Android APK: `ANDROID_HOME=~/Android/Sdk npm run apk:local` (without it the build fails and leaves the old APK) → `android/app/build/outputs/apk/release/app-release.apk`.
  Gradle needs Java 17 (the script sets it); the system default Java may lack a compiler.
  Memory limits for the build (Gradle 2 GB heap, Kotlin daemon 1.5 GB, 3 workers) come from
  `plugins/withGradleMemory.js`, which writes them into `android/gradle.properties` on prebuild; the
  laptop has 14 GB and a full build once ran it out of memory. Those do not reach the native
  (CMake/ninja) compiles, so both `apk:` scripts run through `tools/build/gentle.sh`: half the cores,
  half the memory and the lowest priority for everything the build starts. Use it for any heavy command.
- `android/`, `dist/`, `desktop/web/`, `desktop/dist/` are generated and not in git. `android/` comes
  from `npx expo prebuild --platform android`; keep `expo.version` and `expo.android.versionCode` in
  `app.json` as the source of truth, and raise `versionCode` on every release or the APK will not
  install over the previous one.
- The build signs with the stock debug key, then `tools/build/sign-apk.sh` (run by both `apk:` scripts) signs again with Earmark's own key from
  `~/.config/earmark-signing`, made once by `tools/build/signing-key.sh`. Never print, copy into the repo or replace that key: a lost one means no more
  updates without a reinstall. On a computer without it, copy the folder there first; its APKs otherwise don't install over a release from after 1.3.53.

## Releasing

Bump `version` in `package.json`, `package-lock.json`, `app.json`, `desktop/package.json` and
`versionCode` in `app.json` (and in `android/app/build.gradle` if `android/` already exists). Run `npm ci` and `npm --prefix desktop ci` first: leftovers
from an older checkout nearly shipped 1.3.59's desktop app with Electron 38 instead of 45 (compare the package sizes with the last release's). Build the
APK (it must say "Signed with Earmark's own key") and desktop packages, push, then `gh release create vX.Y.Z` with `Earmark-X.Y.Z.apk`, the `.deb`
and the AppImage attached, plus the two Linux phone files. Those come from GitHub: push a `release/X.Y.Z` branch, wait for its "Linux phone" run, look at
its pictures, and take `earmark-desktop_X.Y.Z_arm64.deb` and `Earmark-X.Y.Z-arm64.flatpak` from it (`gh run download`). Ask the user before pushing or publishing. Pushing to `main` is part of
a release the user has approved. The release files must keep those exact names (`Earmark-X.Y.Z.AppImage`,
`earmark-desktop_X.Y.Z_amd64.deb`): the desktop updater looks for them. Afterwards update "Now" above and add
the release to `docs/HISTORY.md`.
