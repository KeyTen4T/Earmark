# Earmark

Audiobook player for files on the device and, with an account, for TorBox (and, untried, other debrid services): one Expo/React Native codebase, built as an Android app (phone and Android TV)
and as a Linux desktop app (Electron wrapping the web export). `tools/readalong/` is a separate Python tool.

This file loads on every call: keep it short. Elsewhere, to be searched rather than read whole:
- `docs/STATUS.md`: which release brought what and in which files, ideas, and what is **not yet seen for real**.
- `docs/HISTORY.md`: why each thing was built as it is, and how it was tested. Search it for the feature you are changing.
- `docs/BUILDING.md`: **read it before** testing in the app, on an emulator or a phone, building or releasing.
- `tools/readalong/STATUS.md`: only for read-along work.

## Now (28 Dec 2026)

- **Current release: 1.3.63** (versionCode 72). Start new work from `main`.

**Goal, in the user's words**: better than Audible, "engaging and useful/fun but not bloated", and
completely free to run (no paid services; AI features use the user's own free key).

The feature pause of 26 Dec was lifted by the user the same day; the TV checklist waits until they are back at the TV.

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
- **No account** (`token` is `''`, `hasAccount()`): the normal state of a new installation. Nothing may call a debrid service then, and texts don't name one.
- **Books on this device** (`src/local-books.ts`, `-source.ts`, `desktop/local-files.js`) are library books with `local: true`, never in the account: their files are only read, never moved or deleted. On the desktop only what the user picked in the dialog is served.
- **Sources that ship** (`src/scrapers/builtin.ts`): only ones whose books are free to share. The owner's own come from `private/*.json` through `tools/build/personal.sh`; such a build is never published, nor `src/scrapers/personal.ts` committed filled in.
- **Advertising** may come later, at most one card between two shelves: keep the Library a list of `Row` kinds. Build none until asked (`docs/STATUS.md`, "Advertising, later").
- **Shops** in Discover (`src/where-to-buy.ts`): only places that hand over files Earmark can play.
- **Account calls** (list, add, delete, links) come from `src/debrid`, never from `src/torbox.ts`, and texts name the service with
  `debridName()`, read while rendering.
- **Purchased books** (`src/purchased.ts`): whatever deletes a listed book from the account asks `mayRemove` right before; a mark that can't be read means no.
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
- **Long menus**: `Button`s inside a `MenuGroup`, in this order: what you do with the book, Shelf, Files and devices, Details, removing it last.
- **Vibrations** go through `haptic` (`src/components/ui.tsx`) or `brush` (`src/touch.ts`), never `Vibration`: it is far too strong. The user picked the strengths. `Tap` and `FocusSwitch` tick by themselves; a press with its own vibration passes `haptic={false}`.
- **Titles**: show them with `displayTitle` / `displayAuthor` (`src/book-name.ts`). Never overwrite a title,
  author or cover the user chose.
- **Look**: the name of a book is set with `bookFont(size)` (`src/theme.ts`; `Sheet` has a `book` prop), without a
  bold weight. Take colours from `C`, `accentWash` (accent text on it: `accentOnWash()`), `bgWash` and `tint`, never typed in, and read them while rendering (on a cover's dark pill through `onPill`): themes
  change `C` in place, so a colour copied out at load time stays in the old theme. Motion goes through
  `src/components/motion.tsx` (still on a TV and with reduced motion). Fade pictures in with `FadeInImage`.
  Nothing that moves past the status bar may sit in a `SafeAreaView`: on Android it skips every frame in which its overlap with the bar changes.
  What follows a finger must not wait for JavaScript, which is busy for seconds after a book opens: on Android the player is pulled by `PullPage.kt` (`modules/earmark-surround`), in a browser by `usePullDown`; keep their rules alike.
- **Read-along styles** (`src/read-style.ts`): `ReadalongView` loads the text and finds the place for every style; Book is drawn by `BookPages`, where every line must stay equally high (`src/readalong/pages.ts`). Its leaves are turned by `PageCurl.kt` on Android and `PageBend` in a browser: keep their rules alike. On a phone one of its two pages is in sight (`side`) and the book glides between them. Text sizes come from `readText(size)`; every style must keep the place when the size changes.
- **Controls while reading along** never hide by themselves, only with their button (the user's wish).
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
- **Kindle sync**: the app writes only `earmark-to-reader.json`, `earmark-live.json` (what plays now, `src/kindle/live.ts`) and `earmark-books.json` (books to download, `src/kindle/send.ts`; never a debrid link or key in it), the plugin only `earmark-from-reader.json`; the plugin never touches the sync gist. Its trouble never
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
`node tools/screens/run.mjs <web folder> <folder for pictures>`. The README's pictures (`docs/pictures`): `node tools/screens/readme.mjs <web folder>`.
The README is for new listeners: debrid goes in `docs/DEBRID.md`, sync in `docs/SYNC.md`, building in `docs/DEVELOPING.md`.

Pure logic lives in modules with no react-native/expo imports so it runs under the Node test runner:
`src/sync/merge.ts`, `src/player/recovery.ts`, `src/book-math.ts`, `src/downloads/state.ts`. New test
files are registered in `test/engine.test.ts`.

## Testing, building, releasing

The steps are in `docs/BUILDING.md`. Even without reading it:
- Test with a made-up account, never the user's. Never start Electron with `--ozone-platform=headless`, nor put windows on the user's screen.
- Check that nothing is playing before installing on the user's phone.
- Run heavy builds through `tools/build/gentle.sh` (the `apk:` scripts do): a full one once ran the laptop out of memory.
- Never print, copy into the repo or replace the signing key in `~/.config/earmark-signing`.
- Ask before releasing or pushing `main`.
