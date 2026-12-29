# Earmark: history

What was built in each release, why, and what was and wasn't checked. Moved here unchanged from
`CLAUDE.md` on 22 Dec 2026. Don't read it whole: search it for the feature or file you are about to change
(`grep -n "hardcover" docs/HISTORY.md`). "Current" and "not released" in an entry mean at that time.

## Releases and pending work

This repository is public. Never put server addresses, keys, tokens, e-mail addresses or other
personal details in tracked files; they belong in `private/` (ignored by git), which also holds the
unedited notes from before the repo went public. The earlier history and the releases up to 1.3.5 are
in the private `KeyTen4T/Earmark-private`.

- **Not released: a page read offline goes out without its book, and short paragraphs are underlined together** (28 Dec, branch `claude/project-thread-s0rd5o`), from the user's question what audiobook.koplugin has that ours lacks. Ideas only, no code: it is AGPL-3.0.
  - A page read without a connection was kept, but with the book, so once closed it went out only when that book was opened again. `earmark_unsent.lua` keeps one page per closed book in KOReader's settings. It goes with the next sync of any book, from the file list when that starts, or within a minute by `earmark_watch.lua` there.
  - It keeps the time it was read. If the book was listened to since the last sync, it isn't sent: opening the book asks, as before. Opening it after its page was sent doesn't ask.
  - Runs of paragraphs shorter than 0.6 s as heard are one underline (`core.joined`), as an e-ink screen can't keep up. A short one alone stays as it was.
  - Not taken: refreshing only the changed strip was there already (`Follow:mark`), and checking that the page is the same before drawing isn't needed, as the boxes are worked out anew for every page drawn.
  - Checked with the plugin's tests in LuaJIT. Not yet on a Kindle.
- **Not released: a web app for an iPhone, chapter names, sources asked again** (28 Dec, branch `claude/project-thread-kc94ly`), asked for by the user, for a second person without a paid Apple account.
  - `iphone/` wraps the web export for the Home Screen and has its own small server. `iphone/README.md` says how it works and is set up; `npm test` covers the server, `iphone/check.mjs` the app in headless Chrome.
  - Two people can share one TorBox account with a library each. The labels are letters only (`earmarkother`, `earmarkshared`): TorBox silently drops a colon, so with one neither side knew its own again. A version without this shows the other person's books too.
  - Chapter names no longer come from the chapters' pictures (`src/chapters/embedded.ts`; `EMBEDDED_CACHE_VERSION` reads old ones again). Tried on the seven real files that showed it.
  - A source answering with an error of its own (500 and up) is asked up to three more times (`src/scrapers/engine.ts`): one the user has fails about one request in five.
- **Not released: the Kindle syncs by itself while you read and when it wakes up** (28 Dec, branch `claude/project-thread-dn1ueu`), asked for by the user, who wanted "Sync this book now" to be automatic.
  - Before, it synced only on opening and closing a book, going to sleep and KOReader's `NetworkConnected`. A Kindle left awake told nothing, and one that woke up asked nothing: KOReader sends that event after sleep only with its own setting to restore Wi-Fi.
  - `earmark_auto.lua`: 15 s after a page is turned, then at most every 2 minutes, and nothing while no page is turned; on waking it tries up to five times in 80 s. It runs beside KOReader like following does, uses only Wi-Fi that is on, and asks nothing asleep.
  - While pages are being turned it never moves the page. Listened and read since the last sync: the usual question. A sync that KOReader waits for ends the one beside it, so an older place is never written last.
  - Checked with the plugin's tests, also on the Kindle's own LuaJIT, then by the user on their Kindle and phone: "worked". Battery use not measured.
- **Not released: read-along styles, Scroll and Book** (28 Dec, branch `claude/project-thread-iwiiyo`, on top of the themes branch), asked for by the user: "a flipping page with a book opening animation when read is clicked. This would be enabled similar to app themes".
  - Settings → Look → Read-along (`src/read-style.ts`, `src/use-read-style.ts`, `ReadStylePicker.tsx`), kept per device like the theme (`read_style`). Scroll is the old look and the default. Book is `src/components/BookPages.tsx`; `ReadalongView` still loads the text and knows the place for both.
  - A page is a number of equally high lines (`src/readalong/pages.ts`): paragraphs are indented, not spaced, so turning on and back lands on the same page. Lines are counted by laying the paragraphs around the open pages out once, unseen. A page can turn in the middle of a paragraph; the line is worked out from the word being read.
  - Second version, the same day, after the user tried the first on their Pixel 7: "The page flip feels like flipping cardboard. I want it to feel like a book. When read is clicked I want to see the book with its cover open to the page were tracking", and text scaled by pinching in every style.
  - The leaf: on an Android phone `PageCurl.kt` (`modules/earmark-surround`) takes a picture of the page and draws it as a mesh rolled round a cylinder that travels to the spine; it follows the finger without JavaScript and keeps its own time, since the user's phone runs animations at half length. Its children are the open page and those before and after it, found by `nativeID`; they can arrive after the props that name them, so it looks again whenever one is added (it stayed blank otherwise). In a browser `PageBend.tsx` hinges 18 strips to one another; the pointer moves it too.
  - The opening: the whole closed book, small enough for both halves to be seen, its cover swings open, five leaves follow, then the page being read comes near. A tap skips it. Those leaves are stiff and twice as wide as a page, so that the hinge is their centre: Android turns a view about its centre and other origins come out skewed.
  - Text size (`read_size`, 70 to 200%, per device): `PinchText.kt` only draws the text larger while two fingers are down, and JavaScript sets it again when they lift, under a picture of the old text that then fades. Trackpad pinch or Ctrl and the wheel on the desktop, and buttons in Settings for a TV. Book opens again at the narrator's line (`openAt`), Scroll builds its list again round the paragraph being read, or the top one while browsing.
  - The player's controls no longer hide after 6 s while reading along, asked for by the user: "I don't want to player on the read along to disappear unless the user clicks a button". A button at the top of the text hides them and one in the bottom corner brings them back (`useChrome` in `PlayerScreen.tsx`); a failure or the sleep timer's fade shows them too. A tap or key on hidden controls no longer reveals them, so `idle-chrome.ts` is gone. The pages of a book now have the height there is, at full text size.
  - With the controls hidden the text fills the screen to its bottom edge, asked for by the user: "full screen should be full screen", "leave all icons". Scroll runs on under the system's bar; in Book the page does, and the arrows and the button that brings the controls back stand in its bottom margin, above the bar (`full` in `BookPages`, `bottomInset`).
  - No movement on a TV or with less motion: the pages just change. Two pages side by side from 600 wide.
  - Asked for next: "it turns the page reads one side, reads the other side, turns the page", smooth and not obtrusive. The book always has a left and a right page; on a phone (`folded`) one is in sight. When the narrator gets to the right one the whole book glides across (0.64 s), and when the leaf turns it glides back with it (0.8 s; both, and the opening, were a quarter longer until the user asked for 20% faster), so the eye never has to jump. A finger does either: `side` in `BookPages`, `facing` and `glide` in `PageCurl.kt`. The page out of sight is hidden from screen readers, and the screen checks don't count it either. The first pages open with the line being read on the left one.
  - Bug the user found: "when sliding to a new page, touch controls for selecting a new place to jump stop working". On every right-hand page a tap was lost as soon as the finger moved a few pixels (a perfectly still one, as `adb input tap` gives, worked). `PageCurl` slides the book by itself (`translationX`), so React Native took the paragraph to lie a page further right and the finger to have left it. `pressReach` lets a press reach that far. Test taps with `input swipe x y x+5 y+4 90`.
  - The emulator's software graphics (`-gpu swiftshader_indirect`) crash (the whole emulator, not the app) as soon as this book opens; with `-gpu host` it is fine, also on Mesa's software renderer (`__GLX_VENDOR_LIBRARY_NAME=mesa LIBGL_ALWAYS_SOFTWARE=1`). What in the drawing sets it off was not found.
  - Checked: unit tests, screen checks (turning, less motion, text size, the controls' button), and an Android 15 emulator as a phone and as a TV, where nothing moves.
- **Not released: the Kindle no longer jumps back when Earmark starts playing** (28 Dec, branch `claude/project-thread-r6zpx8`), approved by the user.
  - Playback starts from this device's place while a sync still looks for a newer one, and that old place was already sent to the reader, which followed it for some seconds. `tellReader` now waits while the place is unsure (`checking`, `isOwn`); a pause still goes through.
  - Found by GitHub's screen check after 1.3.63 (it failed twice). On two processor cores it failed 4 of 12 times before and 0 of 24 after. Not tried on the real Kindle.
- **Current release: 1.3.63** (28 Dec): the entry below.
- **1.3.63: Local and Purchased badges all over the Library** (28 Dec, branch `claude/project-thread-4uc771`), asked for by the user, who missed them: "Purchased" had no badge, and "Local" was only on Continue listening and the main page's shelves.
  - `CoverMarks` (`LibraryScreen.tsx`) puts them in the bottom right corner of a cover and the download in the top right, a finished one as only its green icon: where the user wanted them, after trying them side by side, staggered and all at the bottom. "Now playing" went to the top left for it, and a cover without a picture has its title at the top then (`marked`). Rows with a small cover say it in words (`bookMarks`).
  - A book that is both has them one above the other. The app can't mark a book from the device as bought (the mark only guards the account), so that is only prepared for.
  - A finished download shows on the main page's shelves and Continue listening too, asked for by the user after trying the badges. Since the shelves (23 Dec) only an unfinished download was marked there.
  - Checked: unit tests and every screen in headless Chrome, with a check of its own. A browser has no downloads, so the layout was also drawn on sample covers in an Android emulator, and the user looked at each version on their Pixel 7: "looks good". Merged into `main` the same day.
- **Around 1.3.63: the read-along server and the GitHub page** (28 Dec), asked for by the user.
  - The server runs `main`'s code of that day: the lock around the sync gist and keys kept out of error messages. It still calls itself 1.2.0. Its 47 tests ran inside the new image first, nothing was building, and the image before it is kept as `before-1.3.63`.
  - The GitHub description leads with playing your own books, topics were added and the empty wiki switched off. The README says what a TV can't do and where the Linux phone files are explained.
- **1.3.62: a scan of the whole code** (28 Dec, branch `claude/project-thread-rn61sm`), asked for by the user: several DeepSeek instances read it, each finding was checked against the code, and the user approved those a listener could notice.
  - The player's status listener is made once and kept the key of its first render: `tokenRef`. Without an account nothing asks for a link, and the download queue waits (`accountChanged`).
  - A purchased book's dead copy: `src/debrid` has no storage, so `storage.ts` hands it `mayRemove` (`setRemovalGuard`).
  - An import with an EPUB server on the home network asks first instead of refusing: the user's own backup may have one.
  - The read-along server holds a lock from reading the gist to writing it. That part works once the server is updated.
  - Checked: unit tests, every screen in headless Chrome, and the user on their Pixel 7 (signing out during a download, closing the player early, car mode's clips): "they all work".
- **1.3.62: a player for the books on the device** (28 Dec, branch `on-device-books`), asked for by the user, who wants to offer Earmark to others: playing local audiobooks is the main thing, their own set-up stays as it is.
  - Without an account the app opens on the Library with On this device, Want to listen and Finished, empty ones saying what goes there. With one, nothing changes but two buttons in Add a book; the new shelf shows once it has a book.
  - A local book is a `TBTorrent` with `local`, its hash made from file names and sizes, so shelves, places, sync and statistics work unchanged and the same files on two devices are one book.
    Files are played where they are: copying would take the space twice. Android's picker gives lasting access (`takePersistableUriPermission`); the desktop's main process serves only audio in what was picked.
  - AudioBookBay is gone from the code. The user first asked that their set-up stay intact, then for a version of their own with it as if they had added it: `tools/build/personal.sh`.
  - Shops: only those whose files play in Earmark, at the user's request. Libro.fm says all its books are DRM-free, Downpour's FAQ that most are.
- **1.3.62: a README for new listeners** (28 Dec, branch `on-device-books`), after a review that called it "a really good app with a bad storefront".
  - The README leads with pictures and playing your own files; debrid, sync and building moved to `docs/DEBRID.md`, `docs/SYNC.md` and `docs/DEVELOPING.md`. The pictures come from `tools/screens/readme.mjs`: books in the public domain with covers drawn there.
  - Three fixes from the same review: behind the read-along text the stand-in for a missing cover is as dark as a real cover (the accent was hard to read on it), "Surprise me" fills a phone's width,
    and the Top 10 number sits top left, where it can't cover the title of a book without a cover (`Cover`'s `ranked`). Checked in headless Chrome only.
  - The GitHub description still says "TorBox audiobook player", to change with the release.
- **1.3.62: more of the subtle vibrations** (28 Dec), asked for by the user ("expand on the subtle vibrations"). Only the three strengths they had picked, no new ones.
  - Every tap and switch now ticks, where about 70 controls (the mini player's skip, speeds, sleep times, chapters, stars) had none: `Tap` ticks unless told `haptic={false}`, for a press that gives its own.
  - The seek bar has 20 faint notches while dragged, a tick at either end and at the ring a jump came from, and one on letting go (`scrubTicks`, `src/scroll-ticks.ts`).
  - Pulling the Library down to refresh ticks; a right quiz answer and "Mark as finished" on the card in the player are the firmer bump.
  - Not chosen: anything that vibrates by itself (the sleep timer, a book's end, a finished download), as the listener may be asleep. The user tried a test build on their Pixel 7: "it works", without saying which parts.
- **1.3.62: the Christmas theme is gone** (28 Dec), asked for by the user, with all it drew (`Festive.tsx`) and the code for themes of one month. A device that had it chosen shows Paper (`storedTheme`).
- **1.3.61: "Send to Kindle"** (28 Dec, branch `kindle-live-highlight`), asked for by the user, who wanted no TorBox key on the Kindle and thought of the detour over their own server.
  - The read-along server (1.2.0, `pickup.py`) already had https and a TorBox key. It fetches the EPUB, holds it under an id and a one-time code (only the code's hash is stored), and deletes it when the reader says it has all of it,
    not when the download starts: Wi-Fi may break off. After 7 days it goes anyway. The code travels in a header, as proxies log addresses.
  - The app (`src/kindle/send.ts`) sends hash and file id and puts address, code and size in `earmark-books.json` of the Kindle's gist. The EPUB is the read-along's; any other is confirmed by name first.
  - Plugin (`earmark_books.lua`): offers it once by itself, among the files or as a book opens, downloads to `.part`, compares the size, then renames, confirms and opens it.
  - Not chosen: a TorBox link in the gist (it expires, and may hold more than it should), or the EPUB in the gist (copyrighted books on GitHub).
  - Checked: `test_pickup.py` against a made-up TorBox, the plugin in LuaJIT, the app in headless Chrome. Nothing on real devices or the live server.
  - Later that day on the live server, a Pixel 7 and a real Kindle: the book arrived and the server deleted its copy, but it was not offered by itself, as KOReader was already open and only looked when starting, waking,
    connecting, or opening a book. `earmark_watch.lua` now asks once a minute among the files and every five minutes in a book, beside KOReader like following does. The user wants the battery spared: never turn Wi-Fi on or
    keep the Kindle awake for it, and nothing is asked asleep.
  - Then, at the user's wish, no question any more and no folder of its own: it downloads by itself into KOReader's home folder, in a process beside KOReader, and doesn't open. Three tries, then only by hand. Checked in LuaJIT, then by the user on their Kindle.
  - The user saw no underline with the installed desktop app: that was the released 1.3.60, which only sends the place. With a build of this branch it underlined from the desktop too.
- **1.3.61: a Kindle highlights along with the audio** (28 Dec, branch `kindle-live-highlight`), asked for by the user: whole paragraphs, no words or sentences.
  - No constant link: `src/kindle/live.ts` puts the start of each paragraph for the next half hour in `earmark-live.json` (same gist, only Earmark writes it), with where the player was at one moment.
    The Kindle keeps the time from there. It is told again only for a pause, a skip, another speed or file, or when under 5 minutes of lines are left; at most every 4 s (`src/kindle/follow.ts`).
  - `follow` hangs on the player's status reports, as timers stop on a locked phone. It is quiet while a file or seek is on its way, and never touches playback or the sync.
  - Plugin: `earmark_follow.lua`, off until switched on. It asks every 5 s in a subprocess with the ETag (304 costs nothing of GitHub's limit), so KOReader never stands still. A Date header has whole seconds:
    `core.clock` narrows the difference between the clocks with each answer. A paragraph over two pages turns by the share of its text on the first.
  - The user tried it on their Pixel 7 and Kindle: "It works!", but late. The phone's clock was 2.2 s ahead of real time (it sets itself only now and then), so all it said was late by that. Now the phone
    narrows its difference to GitHub's clock too (`narrowAhead`, four `/rate_limit` calls as a book opens; a browser hides the Date header and trusts its clock). Also asked every 2 s instead of 5, and shown 0.3 s early for the e-ink screen.
  - Underlined, not shaded: the user's wish (KOReader's own `underscore`).
  - Pages turned while following are not reading. After a pause, `seen` is put 10 s later, so reading on isn't answered with "which place?".
  - Also fixed: KOReader saves a book's settings after `CloseDocument`, when the plugin had dropped its state, so pages read before the first successful sync were forgotten.
  - Checked: unit tests, the plugin's tests on the Kindle's own LuaJIT, the app's side in headless Chrome, and on the Kindle the real request (0.5 s) and the areas of paragraphs in a real book. Then by the user on their Pixel 7 and Kindle: "it's in step", after the clock fix. Not tried: the phone locked for long, the desktop app.
- **1.3.61: another copy of the same edition on the Kindle** (28 Dec, same branch). On the user's Kindle the very same text was refused: its paragraphs were numbered 2 further on, 7 elsewhere.
  - The plugin tries the exact paths first, then looks for each probe up to 30 paragraphs around (`core.match_near`), at least 4 of 5 found; `state.off` remembers how far on the last one was, `Earmark:locate` starts there.
  - The page sent back names its text's `check`; the app takes the nearest paragraph with it (`paragraphNear`). Versions without that land a few paragraphs off, as the numbers are corrected by `off` too.
  - An EPUB compared and refused is remembered (`not_these`) until "Sync this book now". Copies with another structure (converted by calibre, say) are still refused.
  - Tried in KOReader's engine on the Kindle with that file (recognised, the place found by its text) and the American edition (refused; 3 of 5 probes are in it); 16 ms.
- **1.3.61: one spot for the player's carets, and the player stays beside the text** (27 Dec, branch `desktop-player-consistency`), asked for by the user, for the desktop only.
  In a wide window the caret that closes the player stands exactly where the bar's caret opened it (`PLAYER_CARET_SPOT` in `Chrome.tsx`, used by both), and the page keeps that strip free.
  It comes first on the page, so the keyboard still starts on it. `Tap` puts a position on its inner view only, so the button sits in a positioned box.
  While reading along, a wide window no longer hides the player after 6 s; the phone layout (also a desktop window under 900 wide) still does. The TV is unchanged.
  Looked for the same mismatch elsewhere: no other page is opened by one caret and closed by another. Checked in headless Chrome (a new check in `tools/screens/run.mjs`), not in Electron.
- **1.3.60: the downloads set** (27 Dec), four things the user asked for, tried by them in test builds on their Pixel 7 ("it works").
  - A download resumes where it stopped and goes on with Earmark closed, with a progress notification. The download loop stays in JavaScript, as it knows all the debrid services; Android 14 and
    newer keeps it alive with a user-initiated job (4201), older versions with a foreground service. If Android ends the app, the job starts the loop again without a screen.
  - Bytes are forced to disk every 32 MB and counted as `kept` only then. After a kill it goes on from there with a Range request; a server that refuses one starts the file over.
  - "Ready to play" for a book TorBox was preparing: a job (4202) that asks every 5 minutes in the first hour, every 15 in the first day, then hourly for up to 14 days, only while a book is being prepared.
    Android may run it later than that.
  - A Downloads page (Library's "…" menu, and Settings), a download button in the player's menu, and "Use mobile data" in the "Will download on Wi-Fi" message.
  - Tried on an emulated phone (Android 15) with a made-up TorBox: swiped away, killed partway (back in a second, went on from 33.7 of 50.4 MB, the file identical in the end), a cut connection,
    Wi-Fi off and on, one book on mobile data, both notifications, removing one partway, playing from the page. Android 13 and older, a TV, and a restart partway were not tried.
  - A book whose file or folder name holds `[ ] { } ^` or a backtick never downloaded since 1.3.58 ("Illegal character in path", found by the user with a file ending "[Opus 5.1ch Encode].opus"):
    expo-file-system leaves those in a file's address and Android's `URI` refuses them. `plain` (`src/downloads/state.ts`) now writes brackets as round ones and drops the rest.
    Only the last step, the rename, had failed, and the bad name was kept in the book's record: such a file gets a new name when resumed (`sharedNames`, `keptFolder`) and isn't downloaded again.
    Checked on the emulator: failed on the old build, updated, resumed.
  - Known: the "is downloaded" notification stays if the book is removed before it is tapped or swiped away.
- **1.3.59: smoother** (27 Dec), the "smoothness set" the user picked from a list of ideas, then tuned over five test builds on their Pixel 7.
  - The phone's player closes by pulling it down, by 1/3.5 of the screen however fast the finger was (a short flick closed it by accident). Its cover flies into the mini player's,
    and grows out of it when the player opens. The page is built unseen first; building it while it moved showed as jitter.
  - A picture shown before is drawn at once (`src/seen-pictures.ts`): fading it in again flashed the placeholder at each opening.
  - `SafeAreaView` on Android skips drawing every frame in which its overlap with the status bar changed. A page on its way up froze below the bar, then jumped.
  - JavaScript is busy for 2 to 3 seconds after a book opens, by a dozen things (making the audio player, 180 ms; expo-audio's calls, which wait for Android's main thread;
    drawing the page). Whole syncs were suspected first, but with sync off it was as bad. So Android moves the page itself (`PullPage.kt`), and flies the cover through a native `Animated.event`.
    Proven by keeping JavaScript busy on purpose: the old page stood still, the new one followed the finger, closed and landed.
  - Panels slide closed (`Lingering`), long menus scroll, one book's details no longer redraw every cover, and lists load smaller covers (`src/cover-size.ts`).
  - Tried on an emulated phone (Android 15, made-up book) and by the user. A pull while reading along was not tried.
- **1.3.58: one copy of a download, in a folder other apps can open** (27 Dec), asked for by the user: "Save files to a folder"
  doubled a book's size. Downloads go to `Android/media/app.earmark.audiobooks/<Author - Title>`; Settings moves older ones there.
  - Not a folder the user picks: Android gives those as `content://` only, and playback, downloads and chapter reading need plain files.
  - The folder goes with the app when it is uninstalled: said in Settings, in the question before the move and in a READ ME.txt in the folder.
  - expo-file-system won't create a file outside the app's own storage (`canWrite` is false for one that isn't there), so the app's module makes, renames and copies.
  - `books/<hash>/shared.json` in the app's own storage names each book's files, so they are found if the list of downloads is lost.
  - Tried on an emulated phone (Android 15, made-up books): an upgrade from 1.3.57, the move while playing, a kill mid-download, a file deleted from outside,
    someone's own file in a removed book's folder, a lost list, playing offline. Then on the user's phone: a new download and the move.
  - "Save files to a folder" now offers to remove Earmark's own copy afterwards. Not seen on a device.
- **1.3.57: a read-along waiting on the server names the book being built** (27 Dec), asked for by the user: "Queued on the server (position 2). Now building “…”."
  The server doesn't say which that is, so the app asks for its own earlier builds (`titleBuildingNow`); one sent by another device isn't named.
- **1.3.57: a very faint tick for each cover that goes by** when a Library shelf or Discover's top ten is swiped (27 Dec), at 0.24 where a tap is 0.59.
  Under the finger and in the glide after a flick (without the glide a flick gave one tick, and the user missed the rest; `src/scroll-ticks.ts`), as fast as the covers go by (the user liked the slight hum better than a limit), and nothing on a phone that can't play one that soft.
- **1.3.57: gentler vibrations** (27 Dec), asked for by the user. Every tap ran the motor at full strength for 8 or 18 ms.
  - Android's own `Clock_Tick` was "very slightly too weak" on the user's Pixel 7 and the next, `Context_Click`, "slightly too strong"; they asked for 1.25 times the first, then 1.18.
    `LightTouch.kt` plays that: a Pixel 7's vibrator driver has `Clock_Tick` as the light tick at 0.5, so 0.59. Phones that can't scale a tick get the ready-made ones
    through expo-haptics (`src/touch.ts`). Nothing vibrates when touch feedback is off in the phone's settings.
  - `adb shell dumpsys vibrator_manager` shows what was played, and how strong.
- **1.3.56: a book removed while preparing can be sent again, and seeders show** (27 Dec), reported by the user.
  - Discover kept its own note that a result was added and never looked at the library again. Now one the library had and lost goes back to "Send" (`src/added.ts`).
  - An opened result whose source gives no seeders (AudioBookBay) is looked up through TorBox, once for the sheet and the add button; that takes up to 40 seconds.
    A preparing book shows `seeds` from the account's list (TorBox, Real-Debrid, AllDebrid).
- **1.3.55: EPUBs from several servers, and from sites directly** (26 Dec), asked for by the user, who wanted off a stranger's search server.
  - The one EPUB address became a list (`src/readalong/ebook-servers.ts`), synced per address, all asked at once. A server that fails is named beside the others' results.
  - A server can come as a source file (`kind: "ebook"`), run by the same engine as the audiobook sources. `scrapers/ebooks-*.json` are for Knaben, TorrentCSV
    and Project Gutenberg. None is on by default: the user wants them on their own devices only.
  - Gutenberg's list mixes in audiobooks, which have no EPUB (404). Only their picture tells them apart. Standard Ebooks was left out: its download link gives a page.
  - An EPUB that is a plain file goes through TorBox's web downloads and is always named as a direct download. TorBox takes no link that redirects, so it is followed first.
  - raw.githubusercontent.com answered 503 in 5 of 12 tries, and to the user; GitHub's API then has the file (`src/scrapers/remote-file.ts`).
- **1.3.55: covers no longer get stuck on one device** (26 Dec), reported by the user: three books had no cover on the desktop.
  - A new device saved titles guessed from the torrent names, stamped as fresh edits, before its first sync. They replaced the phone's records; the phone kept
    its covers but had the same stamp, and the tie went to the record without one, so they were never sent again.
  - A record without a cover now takes the other's (`newerMeta` in `src/sync/merge.ts`; `''`, removed by hand, stays removed), and a guess on a book nobody
    edited here gets the lowest stamp (`autoStamp`). The tie-break ignores the cover, or two devices would swap titles for ever.
  - Both devices need this version. A test build on the user's phone and desktop: "covers work now". Titles already replaced by a guess stay so.
- **1.3.55: a lighter sync, and fixes for lost data** (26 Dec), from a survey the user asked for.
  - Every minute of listening sent and fetched the whole sync document with all read-alongs in it. Now `earmark-places.json`, a small gist of its own named by
    the document's `placesGist` key, goes instead (`src/sync/places.ts`). The whole document goes on a pause, stop, finish, opening or edit, and every 15
    minutes; it is fetched only when its ETag changed. Measured with 5 made-up read-alongs, before compression: 98 to 9 MB an hour; with 12, 235 to 21.
  - Versions up to 1.3.54 never see the small file: they get a place at the pause, not each minute. A next step, once every device has this: read-alongs in a gist of their own.
  - The sync itself has tests now, between made-up devices (`test/sync-devices.test.ts`); `EARMARK_OLD=<src of an old version>` adds one that runs that version.
  - With Kindle sync: the reader's page comes in after the small file's places and before a small file is made or written, so it reaches other devices with both.
    While a book plays the reader is told its place only with the whole document, so every 15 minutes at most.
  - Books in other scripts all had the shelf id `em:|` and replaced each other; "Play from the beginning" offers the way back; failed saves say so.
- **1.3.55: a Kindle and the audiobook at one place** (26 Dec). A KOReader plugin and `src/kindle/`, for books with a read-along.
  - The app turns a spot in the audio into the paragraph's path in the EPUB as KOReader writes it, and back. The plugin checks a number for the text there,
    jumps, and sends the page it is left at. It recognises the book by five paragraphs, and allows for files being counted up to three apart.
  - A gist of its own, with one file per writer. The page counts as another device's progress, by its time on GitHub's clock (a Kindle's is often wrong).
  - Tried in KOReader 2026.07.1 for Linux: every paragraph of both read-along books and of 29 of 31 other EPUBs is where the app says; the other two never close
    their paragraphs. It showed that KOReader takes `<a/>` as closed (the app now reads files so for the paths, `placeSteps`), and that `PageUpdate` comes before
    `getLastProgress` knows the new place.
  - Not built: highlighting along with the audio. It needs a live link between phone and Kindle.
- **1.3.54: simpler, safer, better checked, and Linux phones** (26 Dec), after a critical review the user asked for.
  - "Ask the book" is the one page for the AI: a question, "Previously on…", "The story so far" and "Quiz me" (was "Catch me up"). It and the quizzes
    are only offered with an AI key (`src/use-ai-key.ts`), which now sits under Settings → Connections → AI features.
  - The player's ⋯ menu went from eight entries to four; "Change cover" moved into "Edit details and cover". Settings starts with playback, and sources,
    read-along, importing history and sharing a setup are under Advanced.
  - "Back up every day" (`src/auto-backup.ts`, `src/auto-backup-io.ts`, `desktop/backups.js`): a week, and one for each of three earlier months. Off
    until turned on, because Android needs a folder picked. Each file is read back; a failure shows in Settings, and in a toast after three days.
  - Earmark's own signing key. Tried on an Android 15 emulator: it installs over 1.3.53's signature and keeps the data, and an APK with the stock key is
    then refused. The old key needs the "permission" capability, or Android refuses the update (`INSTALL_FAILED_DUPLICATE_PERMISSION`).
    Android 7 and 8 can't change keys and still check the old one.
  - `npm run test:screens` (`tools/screens/`): nine checks in headless Chrome, at the size of a phone and of a window, also on GitHub.
  - Linux phones: the desktop app for arm64 as a .deb and a Flatpak (postmarketOS can't use a .deb). GitHub's ARM computer builds both and starts them at
    360×720 (`.github/workflows/linux-phone.yml`). The Flatpak is packed by hand, without flatpak-builder or the SDK, as nothing is compiled; its base from Flathub
    brings zypak for Chromium's sandbox. No offline downloads (the desktop app has none), and the Flatpak doesn't update itself.
  - The README was behind on resuming, clips, themes and the AI, and called the sync gist private: a secret gist can be read by anyone with its link.
- **1.3.53: seven changes for speed** (26 Dec), picked by the user from a scan by Claude and opencode.
  - Links are made ready for up to four books in progress (`src/player/likely.ts`; only the Continue book with services other than TorBox) and for
    the files before and after the one playing.
  - Android: 5 to 10 minutes are fetched ahead instead of 50 seconds, still within ExoPlayer's 13 MB for audio. Near the end of a streamed file
    the first 1 MB of the next is fetched into memory (`HeadDataSource` in the expo-audio patch). expo-audio's own `preload` takes the whole file, so
    the patch replaces it: `preload` must not be used for anything else on Android, and is not called on the web.
  - Star ratings show before they are saved, and go back with a toast if that fails. Shelf covers are memoised, with callbacks that are given the item.
  - `PlayerScreen` no longer uses `usePlayerTick`: `usePlayback()` holds what stays put while a file plays on, and the seek bar, the current
    chapter's row, the quiz and the read-along clock are small components that follow the playhead themselves.
  - Read-along text is unpacked, parsed, hashed and indexed in steps of about 8 ms (`src/slices.ts`); `parseEpub` and the others run the same steps in one go.
  - Measured on the laptop, before and after: components redrawn per second while playing 1,468 and 373, with the read-along open 2,145 and 901;
    longest freeze when a 180,000-word read-along opens 152 ms and none over 50 ms. The compiled `HeadDataSource` was checked against 4,800 random reads.
  - Tried in a browser with a made-up account, then by the user on the phone in a test build that also had the fixes below: "works well", without
    saying which parts. Not on a TV or the desktop app, and the gap between files and the time to start a book were not timed.
  - Regenerate the patch with `npx patch-package expo-audio --exclude '(^|/)(build|\.gradle|\.cxx)/|package\.json$'`: after a local Android build, the
    plain command puts megabytes of build output in it.
- **1.3.53, too: four failures that were silent** (26 Dec), found by checking the app against a post about common faults in AI-written apps.
  - A place that can't be saved is tried once more, then said in a toast, at most every 5 minutes (`src/player/save-watch.ts`). One that
    failed in the background is told when the app is opened again.
  - A key that can't be read at start gets a page with "Try again" and "Enter the key again" instead of a blank app (`readKey` in `App.tsx`,
    `src/retry.ts`). A sync token that can't be read no longer passes for sync being off: `syncNow` answers false (unknown) and tries again.
  - `CrashGuard` (`src/components/CrashScreen.tsx`) shows a page when drawing fails. The one in `App.tsx` sits below the player, so a book keeps
    playing through it; `index.js` has another around everything. Its text leaves out addresses, as a stream link holds the key.
  - Desktop keys (`desktop/secrets.js`) are written beside the file and swapped in; a damaged file is an error and is kept as `secrets.json.damaged`.
  - Tried in a browser with a made-up account (all but the desktop keys) and in Electron with a throwaway profile (keys saved, reopened, and a
    damaged file), there without a system keyring. Not on a phone or a TV, nor with a real keyring that is locked.
- **1.3.52, too: safer storage and less background work** (26 Dec), from an optimisation scan by opencode.
  - A failed read no longer counts as an empty value: a queued change started from one is not saved (`setJSON` in
    `src/storage.ts`), and sync stops instead of sending the missing records as removed. Before, an unreadable downloads list
    deleted every download at the next start; now the folders are kept (`downloads_stray`) and go back on the list when their book is in the library.
  - Read-alongs have one stored entry per book (`src/book-store.ts`; the old map is split on first use), because Android can't
    read an entry over about 2 MB. AsyncStorage's own limit goes from 6 to 50 MB (`plugins/withGradleMemory.js`).
  - Less work: download bytes are not saved and drawn at most 4 times a second, unchanged Library cards are reused, a closed player
    and car mode are not built, the highlight rests while paused and its timing data is kept, saved data is read once at start,
    an old saved EPUB is checked once, and cards do not fade in on a TV.
  - The read-along tool saves its transcripts every 10 pieces and sorts anchors in n log n. The server still runs the old tool.
  - Tried in a browser with a made-up account (the split, the text, a failing read, the player and car mode). Not on a phone, a TV
    or the desktop app; the downloads part only by its pure tests.
- **1.3.52: 16 interface fixes** (26 Dec), from a scan by Claude (screens) and opencode (code), all picked by the user.
  - Marking a book finished keeps its place, so taking the mark off brings it back (`src/finish-place.ts`). A book of several files that
    stands in its last one starts over, because older versions moved every book marked by hand there. The Library's menu asks first, as do
    "Remove from shelf", "Remove download" and "Remove source".
  - Every `Sheet` has its own `ToastHost`; one that closes hands a message still showing to the host below. Toasts are read out by TalkBack.
  - When the account's list can't be read, the Library says so with "Try again" (`listProblem` in `App.tsx`; the first miss is retried after
    5 s before it is mentioned if books are on screen). Discover has "Try again" too.
  - The player has a "⋯" button for the menu that only the cover opened. On a TV, covers on the shelves have an options button.
  - Desktop: space and the arrows rest while a sheet is open (`playbackKeysFree` in `src/escape.ts`), a switch no longer opens its row, and
    the keyboard's focus ring takes the theme's accent. A ring on text fields was tried and dropped: it drew a box inside the rounded field.
  - Settings starts with Look, Playback and Downloads; links to Sources or the AI key scroll there (`SettingsJump`).
  - Contrast: sign-in page, badges, faint text and accent text on light themes (`accentOnWash`, `badgeColor`, `src/contrast.ts`). The seek bar
    can be touched over 44 dp and moved with TalkBack; larger day cells; speed and sleep buttons make room for large text.
  - Tried in a browser with a made-up account, at phone and desktop size. Not on a phone, a TV or the desktop app, nor with TalkBack or large text.
- **1.3.51: a slow sync no longer loses the place** (25 Dec), asked for by the user. Before, a sync that took over
  2.5 s or failed counted as "nothing newer", and the next save here overwrote the other device's place. Now
  `syncNow` says whether the other devices' data was read, and `checkOtherDevices` tries again until it was. Meanwhile places are
  saved with a stamp just above the last one known (`src/player/unsure.ts`), so newer listening elsewhere still wins,
  also after the app was closed. The place here becomes the listener's own after a far move by hand (not a small skip)
  or 3 minutes of listening without an answer, as with no connection. A late jump offers "Back to …". Tried in a browser against a slow, a
  failing and a recovering fake gist; not on a phone, a TV or the desktop app.
- **1.3.50: a faster app, and other debrid services** (25 Dec), asked for by the user.
  - Debrid services: `src/debrid/` adds Real-Debrid, AllDebrid, Premiumize and Debrid-Link behind the calls `torbox.ts`
    already had. The one stored key says which service it is for (`service.ts`; a bare key is TorBox's). The others' books get ids made from the
    hash, their files ids made from the path. Premiumize names no hash, so one is made from the folder's name: covers, details
    and places from another service do not carry over to it. `progress-carry.ts` moves a book's place to its new id and finds the
    file by chapter number. Written from the official docs. Checked: bad keys against all four real services, listing with
    AllDebrid's public demo key, and signing in, listing and playing in a browser against fakes. No real account.
    Not there for them: narrator preview (it deletes a torrent, which must be told from the user's own), the seeder check and
    building read-alongs (`readalong.py` and the server fetch from TorBox). Downloads and read-alongs made under one service do not match another's files.
  - Playback starts from this device's spot at once and syncs beside it (`checkOtherDevices` in `PlayerContext.tsx`); saves are
    held back meanwhile, so an old spot is never stamped as the newest. The start position is asked for together with the file, the
    links of the Continue book and of the next file are fetched ahead (`src/player/links.ts`), and the expo-audio patch
    keeps 60 s behind the playhead and starts after 1 s of buffer.
  - The last library list is shown at start until the real one arrives (`src/library-copy.ts`). Screens are memoised, a hidden tab is not
    redrawn, Discover and Settings are made after the Library, and `usePlayerActions` / `useNowPlayingId` / `usePlayerPrefs` spare
    screens the player's changes. Shorter fades.
  - Measured in a browser slowed four times, with made-up delays, before and after: tapping a book to sound 3.0 s and 1.6 s, resuming after three
    minutes 1.2 s and 0.3 s, books on screen at a later start 1.9 s and 0.6 s. The user tried it on the phone ("works well"); not tried on a TV or
    in the desktop app.
- **1.3.49: sources stay off the home network** (25 Dec), asked for by the user. `publicAddress`
  (`src/scrapers/home-network.ts`) guards every request of a source (`request` in `engine.ts`) and its covers; odd
  spellings of an address are refused, not worked out. On the desktop `desktop/home-network.js` also stops redirects
  from a public site to a home address, and any picture from one. A source run at home needs the
  user's leave: the switch "Allow on my home network" in its editor, off by default, with a warning. It opens that one
  server (scheme, name and port of `search.url`) and nothing else at home, not even covers (they sync to devices
  elsewhere). The permission is kept on the device (`sources_home`), outside the definition and tied to its text
  (`homePermit`), so a file cannot grant it and an import that changes the source ends it. Android refuses plain http
  for the whole app, and the user chose to keep it so: there only an https:// source at home can be allowed. The switch was tried in a browser and in the packaged desktop app. Left open: a
  public name whose owner points it at a home address, and on Android a redirect is followed before its answer is refused.
  Tried in the real desktop app with stand-in servers; Android by tests only.
- **1.3.48: 38 fixes from a scan by opencode** (25 Dec), 16 by Claude and 22 by opencode. Tried in a browser with made-up
  books: the player's failures, the theme change, toasts and the server token. File blocking was tried in the real desktop
  app. The rest by tests or reading only; nothing on a phone, a TV, a real account or the real read-along server.
  - Player: `unloaded` marks a file whose link failed (the old audio is paused and its reports ignored), `aimed` a seek made
    while loading, and `retry` loads the file aimed for. Only an auto-advance keeps retrying by itself (`keepTrying`).
  - Storage: screens saved whole lists they had read earlier, over what a sync brought. Now `hideBook`, `setWanted`,
    `editReadElsewhere` and `shelfAfterImport` change only their own entry, inside `serial`. A sync cycle ends at once when
    the account is disconnected or changed.
  - Read-along: a partial is saved only while its job is still pending (`saveReadalongPartial`'s `jobId`); the one local job
    belongs to one book (`getJobBook`); an EPUB download is written beside the old one and only the newest takes its place;
    the tool ends with an error when no audio loaded, or in an app's build when nothing matched.
  - Spoilers: the quiz and "Previously on" use `storyPlace`, as the story so far did.
  - Security: the server token is deleted when the address becomes another server's (`sameServer`); sources may ask only for
    http(s), and Electron refuses `file://` to pages (home network addresses stay allowed, for sources at home); EPUBs are
    limited to 200 MB unpacked; IPv4 addresses with leading zeros are no home address.
  - Server: the worker survives database errors, finished jobs' folders are cleaned at start, and SIGTERM lets the tool
    clean up after itself. Live on the user's server since 25 Dec.
- **1.3.47** (25 Dec): the three entries below.
- **1.3.47: a full check for bugs and security** (25 Dec). Each fault below was made to happen in the old code and
  tried again after its fix, except where it says so. None of it on a real phone, TV or the real read-along server.
  - Closing the desktop app during a read-along build left the TorBox key in a plain file (`config.json`, readable by the
    user only) with the audio, and the tool running. `stopNow` on `will-quit`; `cleanAll` at start removes what a crash left.
  - Electron 38 no longer got security fixes; now 45. Data and a key saved by 38 open in it. Other libraries with known
    flaws were updated; the 11 left are in build tools and have no fix that fits yet.
  - A second desktop window could not open the saved data and looked like a new installation: one copy at a time now.
  - The Android app asked for the microphone and for drawing over other apps, and uses neither: `blockedPermissions`.
  - `insecureServerUrl` took `http://evil\@192.168.1.2` and `http:/evil` for home addresses; the token would have gone out.
  - One bad character number in a source's answer, an EPUB or a .torrent lost the whole search or file (`char`, `bencode.ts`).
  - Merging a backup brought back Hardcover links and read-elsewhere books removed since, and kept the older link.
  - A book removed from TorBox and added again kept its old number in the downloads, so every link was refused
    (`takeIds`, on each library refresh). Seen in the code, tested as a pure function only.
  - Read-along: cancelling while the text was being sent, or on the desktop while the EPUB downloaded, did not stop the
    build; and a build started while another was being checked was forgotten (`changePendingJobs`).
  - "Save files to a folder": names count bytes (`MAX_BYTES`), as a long Japanese title was refused; and a failed save
    removes only its own files. The second was a precaution, not seen.
  - Server: a tool that ended without a result left the job "running" for good and
    blocked that book; the tool's own error was replaced by the last line of its log; a clean stop failed the build
    instead of queueing it again; a silent connection is dropped after 60 s.
- **1.3.47: five more bugs, Wi-Fi-only downloads, saving a book's files** (25 Dec). Each bug was made to happen in
  the old code and tried again after its fix, with made-up books: in a browser, the last on an emulated phone, and the
  EPUB one in Node with a stand-in file system only. None on a real phone or with a real Hardcover account.
  - Restoring or saving a backup before TorBox's list had arrived left the progress out and said it had worked: progress
    is kept by torrent id. `requireLibrary` (`src/backup-io.ts`) refuses and says why.
  - "Mark as finished" was dropped by Hardcover's one-at-a-time guard while a progress push ran. `src/turns.ts` makes
    finishing and un-finishing wait their turn; a plain progress push is still dropped.
  - "Find my place" was not offered when "End of this chapter" stopped a book of several files: the player waits at the
    start of the next file, past the stop. `Bedtime.onward` marks that.
  - Android kept one EPUB per audiobook and used it for any other EPUB picked later. A note beside the copy
    (`<hash>.epub.source`) says which it is; a copy without one is judged by its text (`savedFits`).
  - A toast shown while another was up vanished at once: the first one's animation, cut short, cleared the second.
  - Wi-Fi only: on by default, device-local (`downloads_wifi_only`). `nextQueued` skips a book that may not use the
    network, `hold` puts a running one back in the queue without counting a failure (the file it was on starts again),
    and "Download now, on mobile data" sets `anyNetwork` until a pause. `src/network.ts` hears of changes from
    `EarmarkSurroundModule`; unknown never blocks. Downloads only wait while the app is alive, else until it is opened.
  - "Save files to a folder" (`src/save-files.ts`, cover menu of a downloaded book, not on a TV): audio and EPUB copied
    into a folder the user picks; the app keeps its own copy. EPUBs come from the read-along, the audiobook's own
    torrent, a quiz pick, or else one of the same name in TorBox. expo-file-system 57's `copy` into a picked folder
    deletes the target and then fails, so the module's `copyInto` writes the bytes.
- **1.3.47: five playback and download bugs** (25 Dec), from a code scan. Each was made to happen in the old code
  first and tried again after its fix, with made-up books and a fake TorBox: 1 to 3 on an emulated phone (Android 15), 4
  and 5 in a browser. Not on a real phone.
  - Every download failed: `attemptFile` read `result.size` after moving the file, when it is null. Each file was fetched
    three times and the book marked failed, with the whole file on disk.
  - A stream that failed while the phone was locked was never retried: the retry was a `setTimeout`, and a failed player
    sends no more status reports to use instead. `src/player/timer.ts` runs a native wait beside it (`wait` in
    `EarmarkSurroundModule`, with a short wake lock). Unlocking did not help either: the return to the app took the dead
    stream for a pause. Tried with an expired link and with about 30 s of failing retries, screen off; not in deep sleep.
  - Skipping back from the lock screen or headphones by more than about 15 s passed for a stall, and recovery jumped
    forward again. `movedForward` (`recovery.ts`) counts playing on from an earlier spot as progress.
  - "End of this chapter" stopped the book at once after a jump to a later chapter of the same file. Now it means the
    chapter jumped to.
  - A book closed while it was still loading started playing with no player on the screen (`stop`).
- **1.3.46, next in the series** (24 Dec). The second of the four ideas offered with Ask the book.
  - `src/next-in-series.ts` is pure: `nextInSeries` picks, among books by the same author (`authorsShareSurname`), the one
    right after the current one: by Audible's series (same series asin or name, a number above and at most one more, so a
    1.5 novella counts and a gap does not), else by `nameNumber` ("Book 2", "#2", "(Discworld 4)", "02 - ", a trailing
    number; never a year or "Part 2 of 3") between names that share a word that is not the author's. `readSeries` reads
    an Audible catalog answer (`response_groups=series`), any matching edition.
  - `src/next-in-series-source.ts`: `findNextInSeries` looks among the library's not-started books (the Want to listen
    shelf's rules), looks up the current book and up to six same-author ones on api.audible.com (kept in memory; a
    failed lookup is not), and keeps the answer per book until the app closes. `readyNextInSeries` runs from the
    player's `persist` (status reports, so also locked): at 85% of a book's files (`READY_AT`), Android only, only when
    the current book is downloaded complete on this device, it queues the next one with `queueBook` and toasts. Each book
    is got ready once per device (`series_readied`, device-local, not synced), so a removed download stays removed.
  - The ending page offers it first as "Next in the series" (`NextUp.inSeries`), not for a book inside a series download.
  - Checked: tests (`test/next-in-series.test.ts`) and a browser with a fake library, where the ending page picked "Saga 2"
    over another same-author book listed first; Audible was offline there, so it went by names. Installed on the Pixel 7
    but not yet seen downloading, and the real Audible lookup is untried.
- **1.3.45, Ask the book** (24 Dec). Picked by the user from four ideas (with getting the next book of a series ready,
  notes on clips and listening together) after they were told the app was nearly feature-complete.
  - In the cover menu under "The story so far". `src/ask-book.ts` is pure: `pickPassages` sends about 11,000 characters
    from the heard range only (`heardRange`, the quiz's margin): the latest 2,500, where the question's rarest word first
    appears, then paragraphs scored by the rarer words found in them and their neighbours (stop words, light stemming).
    A recap question (`isRecent`: "last chapter", "what just happened", "catch me up", "where was I") gets the whole latest
    stretch instead and asks for 3 to 5 sentences.
  - The answer quotes the passages; `findQuote` accepts a misnumbered passage or a quote whose first or last five words
    match. A second request checks the answer against the quoted passages, or all of them when no quote matched; then
    only an explicit "ok" lets it through. "Not settled yet" is an answer, never a guess.
  - "Hear where the book says it" plays from the first quote's paragraph (`answerPlace` in `src/ask-book-source.ts`),
    with Back to … from the jump. The place is taken like the story's (`storyPlace`: after a jump or during a clip, where
    the listener came from). Answers are kept in memory until the app closes, per heard range.
  - The first build refused "What happened in the last chapter again?" on the phone: "chapter" was a stop word, so it
    searched for "last", and any one inexact quote threw the answer out. Both fixed the same evening; the user: "it works now".
  - Checked: tests (`test/ask-book.test.ts`), a browser with a fake book, read-along and Groq (nothing past the spot was
    sent; the jump landed about 10 s earlier than the anchors alone suggest, not looked into), and the user on the Pixel 7
    with a real key. Not seen on a TV or the desktop app.
- **1.3.44, Christmas theme** (24 Dec). Asked for by the user; a first dark pine version was turned down for "a light mode
  version with animated snow falling and christmas trees", then snow that "stacks" on the player and the search bars.
  - `src/components/Festive.tsx`, drawn from plain Views (no SVG library, no generated artwork): `Snowfall` (flakes on
    native-driver loops, over the app and the player), `TreeLine` (pines with snow, stars and baubles in a snow bank
    above the bottom bars; the screens get `TREES_H` more bottom room, and the page fades out behind it), `SnowCap`
    (builds up over 30 s on the cover, pills, seek bar and the three search boxes, with a faint top edge so it shows on
    white), `SnowDome` (a crescent behind the round play button), `SnowDrift` (the player's bottom). Snow and the build-up
    stay still with `useCalm`; trees and caps still show. A theme's `festive` flag turns all of it on; colours in `FESTIVE`.
  - December only: a theme's `month` (`themeAvailable`); out of season the picker leaves it out and a choice of it shows
    as Paper, coming back the next December. The date is checked at start and on every return to the app.
  - With "Match the phone's dark mode", a light pick (Paper, Christmas) shows by day and Ember at night.
  - The read-along's unlit words had Ember's cream typed in and vanished on light themes; they take `textWash(0.62)`.
  - Checked: tests (the December edges in `test/theme.test.ts`), the browser, and the user on the Pixel 7 after two
    rounds on how the snow sits on the play button and seek bar. Not seen on a TV or the desktop app.
- **1.3.43, "Match the phone's dark mode"** (24 Dec). The user turned down an "Automatic" theme but asked for it as a
  switch: under Settings → Look, off by default (device-local key `theme_follow`). On, `resolveTheme` (`src/theme.ts`,
  tested) shows Paper while the phone is light and the chosen theme while it is dark (Ember when Paper is the choice);
  `src/use-theme.ts` keeps the choices and listens to `Appearance`. `userInterfaceStyle: "dark"` in app.json does nothing
  on Android (expo-system-ui is not installed), so `Appearance` already reports the phone's real mode. Also: switch knobs
  on the desktop (`activeThumbColor`) take `C.thumb`; they were still dark in Paper. Checked in a browser by emulating
  the system mode, and by the user on the Pixel 7 in both directions. Also seen: the Pixel's in-app update to 1.3.42.
- **1.3.42** (24 Dec): themes and motion, the entry below.
- **1.3.42, themes and motion** (24 Dec). Chosen by the user from a mockup canvas (all five themes, all six motions).
  - Themes (`src/theme.ts`): Ember (the original, default), Midnight, Paper (light), Forest, True black. `C` is one
    object that `applyTheme` changes in place, along with the colours in `T`; `accentWash`, `hcWash`, `bgWash` follow it and
    `tint(o)` is a white veil on dark themes, a black one on Paper. App loads the choice before the first screen
    (`loadThemeName`, device-local key `theme`) and Shell redraws everything under it on a change (`useThemeVersion`,
    `src/use-theme.ts`, as its key). Each theme also names a seek-bar handle (`knob`) and switch knob (`thumb`). The
    cover backdrop's veil is thicker on Paper; covers without artwork keep white titles on their gradient. Settings →
    Look picks one. Tests: `test/theme.test.ts`.
  - Motion (`src/components/motion.tsx`): a ring from the play button (`Ring`), the player rising into place on open
    (its Modal now fades), chapter names sliding (`SlideText`, player header and the seek bar's label), "Clip saved at
    m:ss" rising above the pills and "+30 s" above the skip buttons, adding up over quick taps (`RiseNote`), the seek bar
    gliding on jumps over 3 s but not across a new chapter (`useGlide`), the cover lifting on the ending page (`Lift`) and
    stars lighting one by one (`PopLater` in `Stars`). `useCalm` keeps all of it still on a TV and with reduced motion.
  - Checked: typecheck and tests; in a browser with fake books, Paper on the Library, player and Settings, and each motion
    by sampling its transforms as it ran. On the Pixel 7 the user saw Paper; its dark switch knobs and see-through tab bar
    were fixed after that (tab bar now solid). Not seen: Midnight, Forest, True black anywhere but the picker; any motion
    on a real phone; anything on a TV.
- **1.3.41, phone calls pause the book** (24 Dec, reported by the user: in the car over Bluetooth, with Google Maps on
  screen, a call left Dune playing muted and it ran on two chapters). Checked on the Pixel 7 with a real call, watched
  over adb (`dumpsys audio`, `dumpsys media_session`): after a resume from the notification Earmark held focus (`GAIN`,
  held by media3's `AudioFocusManager`), lost it to `com.android.server.telecom` (`LOSS_TRANSIENT`) and paused, and
  resumed 2 s back when the call ended. Not tried in the car itself.
  - Cause, from expo-audio 57's code: every pause released focus (`onPlaybackStateChange` → `releaseAudioFocus`), and a
    play from the car, headphones, notification or lock screen reaches ExoPlayer through the media session, never
    `AudioModule.requestAudioFocus`; ExoPlayer was built with `handleAudioFocus` false. Android 11+ mutes an app that
    plays without focus during a call instead of telling it to pause.
  - `patches/expo-audio+57.0.5.patch`: `setAudioAttributes(AudioAttributes.DEFAULT, true)` in `AudioPlayer.kt` and
    `AudioPlaylist.kt`, and `requestAudioFocus` returns at once (`PLAYERS_HANDLE_FOCUS`), since a second request from
    the module would take focus from the player and its listener would pause everything. The content type stays
    unknown, so Maps' directions still duck the book rather than pause it.
  - `PlayerContext.tsx`: a resume reported by the player (lock screen, headphones, after a call) sets `wantPlaying`, so
    stall recovery works after it.
  - Seen in the test and accepted by the user: around answering, the phone app releases focus for a moment and the book
    plays about a second before pausing again.
  - Regenerating the patch: `npx patch-package expo-audio --exclude '^package\.json$|/build/|\.gradle/|\.cxx/|/\.kotlin/'`;
    without the exclude it takes in thousands of build files from `buildFromSource`.
- **1.3.41, bug and security check** (24 Dec). Two read-only opencode reviews (bugs in 1.3.26-1.3.40, security), each
  finding checked by hand; fixes in `4fb2c23`. Typecheck and tests; toasts, clips and the http refusal seen in a browser.
  - Toasts were hidden behind the player's Modal; hosts now stack and the player mounts its own `ToastHost`.
  - `insecureServerUrl`: the read-along token goes only to https, or plain http at home (whole IPv4 addresses only).
  - `parseRelease` offers only files under Earmark's own release downloads (the APK's debug key cannot vouch for it).
  - `positionNow()`; six components that read the position only when tapped no longer subscribe to ticks.
    "Previously on…" now hides itself after `OFFER_MS` with its own timer (it never did while paused).
  - Left on purpose: set-aside under clock skew (skew already breaks progress sync), the public signing key (changing it
    means reinstalling everywhere), `webSecurity: false`, the TorBox key in `requestdl`'s query, the open health route.
- **1.3.40, build progress in the reader** (23 Dec, asked for by the user). Run in a browser at both widths against a fake
  server with made-up data; not on a phone, a TV, the real server, or with the desktop's own tool.
  - `ReadalongView` shows a bar and a percentage above the text while this book's build runs (`src/readalong/build-progress.ts`,
    shared with the build sheet). It hides with the other controls. The poll is every 15 s with the text on screen, else 60.
    With the server out of reach the last figure stays. The local job now knows its book (`getJobBook`).
  - A new part of a build no longer reloads the text: each one rebuilt the list, and could leave it at the top. Only a
    different EPUB reloads it now (`textKey`).
- **1.3.39, chapters for files that are part of a volume** (23 Dec, reported by the user: no chapters in a
  Lord of the Rings of six files, "The Two Towers Book 3" and so on, where Audible sells three volumes). All six found
  chapters in the live services, Book 1 with the file's own length and the others with Audible's. The user tried it on
  the desktop: "looks great"; Book 6, whose estimated length is 39 min over Audible's, was not mentioned by name.
  - `chapters/lookup.ts`: a name ending in "Book N" or "Part N" is matched to that part of a longer edition, by the
    edition's own "Book Three" marks. The part's length must agree within 30 s and the author must be known.
  - "Series - Title" and "Series: Title" are asked about by the last part when the whole name finds nothing.
  - `byBookNumber` (`chapter-names.ts`, used by `chapterList`): files whose names end in Book 1 to N play in that order.
    The alphabet put The Return of the King before The Two Towers. The read-along server still sorts by name.
- **1.3.38, reading while the server transcribes** (23 Dec, reported by the user: no read-along during a build, after
  updating the server). Two causes found in the code; which one the user met is not known. Run in a browser at both widths
  against a fake server with made-up data; not in Electron, on a phone, a TV or the real server.
  - The build sheet offered only Cancel. It now has "Read now" once the server has a first part (10 chunks, about 20 minutes
    of audio), says so before that, and says when the server is older than 1.1.0 (its jobs have no `partialDone`).
    The player's first check comes 3 s after opening instead of 60.
  - A finished record always beat a partial, even one for another file (book 1 of a series while book 2 builds: "No
    read-along for this file"). `effectiveReadalong` lets the partial win when it times a file the finished one doesn't.
  - A cancelled or failed build now drops its partial (`clearReadalongPartial`); before, it stayed for good.
  - Early text only reaches the device that started the build. A finished "Only this file" build still replaces the
    record of another book in the same torrent: there is one record per torrent.
- **1.3.37** (23 Dec): the three entries below. Tried by the user on the desktop only, not on a phone or a TV.
- **1.3.37, chapters for more editions** (23 Dec, reported by the user: a full-cast Harry Potter
  set had no chapters). Their seven file names, with the editions' official lengths, all find chapters in the live
  services. The user says the chapters appear to work for their Harry Potter on the desktop.
  - `chapters/lookup.ts` asks Audible's British catalogue when the American one has no match, and leaves aside ", Book 1",
    "(Full-Cast Edition)" and "(Narrated by X)" when comparing titles. Author (if known) and length must still agree.
  - `LOOKUP_RULES` is kept with each answer: raise it when the lookup learns more, and empty answers are asked again.
  - `parseBookName` took "Half-Blood Prince" for a book by "Blood Prince": a name after a bare hyphen now needs initials.
- **1.3.37, a clearer chapter list** (23 Dec, reported by the user with pictures). The fold
  said "14 finished" while they were in chapter Thirteen (two opening sections count too); it now says "Finished up to
  Twelve". No place in the list beside names that carry their own number ("16 Fourteen"), nor the year before every
  title of a series. Only the look: `src/chapter-names.ts`.
  - `fileTitle` read "1969 - Dune Messiah" as a book called "1969"; with the author known the year is now left out. A book
    already on the Finished shelf under its year stays there under it.
- **1.3.37, the story stops at your spot** (23 Dec, reported by the user: chapter 14 of
  Dune Messiah was told while they were in 13). Found by reading the code, not reproduced. A chapter told before was shown even when
  the spot was before it, and after a jump back the later spot counted. Now only chapters behind the spot show (`storyPlace` in
  `src/story.ts`); later ones stay saved and show again once finished.
- **1.3.36** (23 Dec): the three entries below.
- **1.3.36, picking the finish date** (23 Dec, asked for by the user). Run in a
  browser at both widths against a made-up Hardcover; not on a phone, a TV or a real account. A book
  of a series and a library book (without a Hardcover link) were changed that way; one gone from TorBox was not tried.
  - `DayPicker` (rules in `src/calendar.ts`) under "Earlier" in "Mark as read"; no day picked still means no date. Days are
    kept as local noon, so a nearby time zone or a clock change doesn't move them.
  - "Change finish date" in the menu of every finished book opens the same sheet (`edit` in `MarkReadSheet`).
  - On Hardcover the date goes on the read it made for the finish, or on the one `readToDate` picks: the read with the old
    date, one without a date, or the only one there; else a new read is added. A library book is changed there only through
    a link to the whole download, and one gone from TorBox not at all.
- **1.3.36, undo jump** (23 Dec, chosen by the user from mockups: "B", marker and pill). Run in a browser at both
  widths with made-up books; the user says it works on the Pixel 7. Not on a TV (there the pill takes the place of the "to seek" hint).
  - After a move of over a minute or to another chapter, "Back to …" stands between the times under the seek bar, in place
    of the chapter name, and a ring marks the old spot when it is on the bar. Rules in `src/player/jump.ts` (pure).
  - Moves less than a minute of listening apart are one search and keep the first spot. The offer ends after five minutes of
    listening, or when playback reaches the spot. It is `jump` in the player state, noted where the actions are wrapped,
    so the player's own seeks (rewind after a pause, recovery) don't count. Skips from the lock screen are not noticed.
  - `undoJump` does not go through `goChapter`: that could mark a book of a series finished, and would start a paused book.
  - After a clip the older bar offers the way back, and the pill stays away.
- **1.3.36, the story so far** (23 Dec, chosen from mockups: "C", its own timeline). In the ⋯ menu. Run in a browser
  against a fake Groq, a usage limit included; the user says it works on the Pixel 7. Not on a TV. Needs a read-along and an AI key.
  - `src/story.ts` (pure): a chapter counts once all of it lies before the spot, less the read-along's margin. Two or three
    lines each, quoted and checked like "Previously on…", but what was not checked is not kept, because these are saved
    (`stories`, device-local, 20 books). Long chapters are read in parts of 14,000 characters, at most eight.
  - "First met" is worked out from the text, not asked: the first mention of any of the person's names is in that chapter.
  - Missing chapters are written while the sheet is open, the latest first, so a long book does not use up a free key
    unasked. A 429 waits a minute, per request; `askJson`'s error now carries `status: 429`.
  - After a jump the listener's place is where they came from: jumping ahead tells nothing new, going back hides nothing
    (the second half no longer holds, see "the story stops at your spot").
- **1.3.35, finish dates and one book of a series** (23 Dec, asked for by the user). Run in a browser at both widths against
  a made-up Hardcover; the user says it works on their real one, from the Pixel 7. Not on a TV.
  - "Earlier" in "Mark as read" saved no date here, but Hardcover dates a book today when it becomes Read. `undateRead` in
    `hardcover.ts` takes that date off again: it deletes the read Hardcover just made, or clears the end of one that was
    open. Reads that had a date are left alone, and so is a book that was Read already.
  - In a series, each book in the chapter list has a button that opens the same sheet for that book, without moving the
    listener's place. The tick there now means "on the Finished shelf", not "before the current book".
  - The sheet shows its errors itself, because a toast is hidden behind the player.
- **1.3.34** (23 Dec): book endings, and finishing a book before its recording ends (entries below). The user
  says it works on the Pixel 7.
- **1.3.34, book endings** (23 Dec, chosen by the user from mockups: "B, C mid-series"). Run in a browser with a
  made-up three-book series, at desktop and phone sizes. Not on a TV, nor known to have been tried with a real Hardcover rating.
  - `src/ending.ts` (pure), `src/ending-source.ts` (the ending waiting to be seen, stored under `ending`, per device) and
    `src/components/Ending.tsx`. `noteEnding` in `PlayerContext` starts it: a page when the download is over, a card in the
    player when a series goes on to its next book. The page waits, also over a restart, until it is closed (14 days at most).
  - The page's days of listening are left out for one book of a series, because the log is kept per download, and when
    tracking missed over half of the book. Nothing starts by itself. Next is something by the same author under Want to
    listen, else the first there.
  - A rating goes to the book's entry on the Finished shelf, and to Hardcover only when the link covers just that book.
- **1.3.34, finishing a book before its recording ends** (23 Dec, reported by the user: Dune never counted as
  finished because a glossary followed). "Finished" used to need the last two seconds of the recording.
  - `FinishBar` offers it while a chapter named glossary, appendix and the like plays, and when paused in the last 5% of a
    book. The menu under the cover has "Mark as finished" at any time; in a series that is for the playing book only.
  - Dune's own chapter list does not name its glossary, so there the offer comes on pausing, not by itself.
  - Going on to the next book of a series finishes the one before from 90% on (was 97%).
  - Playing a clip from a finished book no longer makes it unfinished, unless it is listened to for ten minutes from there.
- **1.3.33** (23 Dec): real chapters, and clearer errors from the AI services (entries below).
- **1.3.33, AI service errors** (23 Dec). The user saw "Groq rejected that API key". That was said for a 401 and a 403
  alike; now only a 401 blames the key, and a 403 (a model blocked in the account, a blocked network) shows the service's
  own words. The user's was their VPN: the key was fine.
- **1.3.33, real chapters in series and long files** (23 Dec, asked for by the user: a Dune series showed each book as
  one chapter). The user says the chapters work on Dune on the Pixel 7. Run in a browser with a made-up three-book series and a read-along, at desktop
  and phone sizes; not on a TV, and chapters read from a downloaded book are not known to have been tried.
  - `embedded` in `PlayerContext` is now the chapters inside the loaded file, whichever file that is (it was one-file books
    only). Progress, sync, Hardcover and the read-along still go by file and time, so none of them changed.
  - Order: marks inside the file (`chapters/fetch.ts`, or `local.ts` for a downloaded one), then `chapters/lookup.ts`:
    Audible's catalogue for the edition, Audnexus for its times. Title, author and length must agree (30 s, allowing for
    Audible's cut-off opening and closing clips), else the plain list stays. Also asked when a file's own marks average
    over 2 h. Kept in `embedded_chapters` with `looked`; asked again after a month. Neither service is official.
  - Files under 15 MB in a set are not searched: they are chapters already.
  - The chapter list shows files as headings with the current one's chapters open (`fileRows`). In a series the strip and
    the time left are about the current book. Next and Previous cross between files.
  - Known limit, as before for one-file books: a VBR MP3 can land off a chapter's start after a seek. The read-along
    corrects for that with its seek map; the chapter list does not.
- **1.3.32** (23 Dec): the entry below. Installed on the Pixel 7 just before the release, where it opened
  without a crash. Never run on a real TV.
- **1.3.32, stars on the Finished shelf and putting a book back** (23 Dec, asked for by the user). Run in a browser with made-up books; the sync between two devices is only covered by tests.
  - `src/set-aside.ts` (pure) keeps only the moment a book was put back, by info-hash, and leaves the progress alone. The
    book is under Want to listen while that moment is not older than its progress, so playing it on any device brings it
    back. Synced as the top-level key `setAside`, the later moment winning.
  - The player saves as it stops, so a book that is loaded is stopped first and the moment taken after.
- **1.3.31** (23 Dec): the Library as shelves, bedtime mode, the chapter bar and book strip, and the new
  chapter list (entries below). Installed on the Pixel 7, where it opened without a crash; the shelves and the fade
  were not looked at there before the release. The packaged desktop app was started. Never run on a real TV.
- **1.3.31, Library shelves** (23 Dec). The user chose shelves from
  three mockups, with "not started" and "want to listen" as one. Run in a browser at phone and desktop sizes with made-up
  books; not on a phone or a TV.
  - `src/library-shelves.ts` (pure): the shelf comes from the progress record alone, so nothing is filed. A saved book
    is still hidden by `savedNotStarted` once its real copy is listed. It stays saved in Discover, so removing an
    unfinished copy from TorBox brings it back under Want to listen.
  - The shelves, an opened shelf and Hidden books are one screen (`open`), each with its own list (`key`). Back and Escape
    return. A phone and a TV scroll a shelf sideways (15 covers, then "All N"); a desktop window shows one row that fits.
  - Search covers every shelf at once, finished books included. Clips, stats, the year in review, Hidden books and (wide
    screens) Refresh are in the page's ⋯ menu. A card's own ⋯ is only on a TV; elsewhere a long press or right-click.
  - Fixed on the way: the page's title bar went missing in the October list rewrite, and with it the phone's only
    button for adding a book.
- **1.3.31, Bedtime mode** (23 Dec). The user chose "pick a spot" from a mockup (the other was
  answering "do you remember this?" to short snippets). Run in a browser with a made-up book and read-along, and on an
  emulated phone with the screen locked; not on a real phone or a TV.
  - `src/bedtime.ts` (pure), `bedtime-source.ts` (storage, sentences, where to start), `BedtimeSheet.tsx` (the fade's
    "15 more minutes", the bar, the list). Fade: 30 s, or 10 s at the end of a chapter so its last lines are heard.
  - React Native's timers freeze while the phone is locked (seen on the emulator), so the old sleep timer's `setTimeout`
    could not fire then. `checkSleep` runs on every status report as well as on a timer.
  - While a timer runs, `night` holds where it was set, the last touch and a spot every 30 s; `heard` counts book seconds,
    so distances work across files. Kept as the device-local `bedtime` key, not synced. A new timer replaces it.
  - A timer that runs out while the book is paused by hand just ends: saving then would stamp an old position as new.
  - Dolby Digital passthrough on a TV cannot be turned down, so there the timer should stop without a fade (not tried).
  - Fixed on the way: at the end of a file the browser can report "finished" twice, and the second report ended the next
    chapter too, marking a two-file book finished. Reports are ignored until the next source is in place (`awaitingSource`).
    Also the timer buttons, two to a row on a Pixel 7's width through rounding.
  - Testing it: move `Date.now` and the audio's position forward together, and the app takes it for listening.
- **1.3.31, chapter bar and book strip** (22 Dec). Seen in a browser, phone and desktop
  sizes, with a book of separate files and a one-file book with 12 chapters; dragging tried in the one-file book.
  On an emulated TV (23 Dec, made-up books, not a real one) the remote's seeking (`TVScrubber`) was right: it stops at
  the chapter's edges, and a nudge that playback overtakes into the next chapter still lands where it showed.
  - `Scrubber` draws one stretch of the file (`start`, `duration`) and seeks in file time. A drag or nudge keeps the
    stretch it began in, because playback may cross into the next chapter meanwhile. `useChapterSpan` gives the stretch
    to the player, the player bar and car mode.
  - `BookStrip` replaces the "left in book" line and tops the chapter list. Over 40 chapters it is a plain bar. It
    only opens the list, and is hidden while the phone shows read-along text or the list is beside it.
- **1.3.31, saved books under All** (23 Dec, asked for by the user): the "Want to listen" section ends All as well
  as Not started. Seen in a browser.
- **1.3.31, chapter list** (22 Dec). Seen in a browser at phone and desktop sizes and on an
  emulated TV with made-up books, one with its chapters inside one file; not with a real book's file names.
  - Found on the TV: picking a later chapter folded the ones above it and left the list scrolled past it. A pick now
    returns the list to the top; playback moving on does not.
  - `src/chapter-names.ts` (pure): `tidyChapterNames` drops a shared book title and a leading number only when every
    name has one and they count upwards. For display only (list, player, notification, car mode, clips); the quiz,
    read-along and Hardcover code still read the raw `chapterTitle`.
  - Lengths: exact for chapters inside one file, else estimated from file size and the loaded file's length, so
    they shift a little when another file loads. Finished chapters (two or more) fold into one row.
- **1.3.30** (22 Dec): a new look, saved books under Not started, the screen staying on in a
  read-along and faster Gemini (entries below). Never run on a real TV; Gemini not tried with a real key.
- **1.3.29** (22 Dec): Who's this again?, the weekly goal and old clips (entries below).
- **1.3.29, weekly goal and old clips** (22 Dec). Both run in a browser against a fake library; the user says the
  goal works on the Pixel 7. Not on a TV, and the goal's sync only in tests.
  - Weekly goal: `src/listening-goal.ts` (pure), `components/ListeningGoal.tsx`. Whole hours, Monday to Sunday,
    over all devices. It counts wall time, so playback speed doesn't fill it sooner and the pre-tracking estimate
    never counts. Set at the top of Listening stats; the Library's stats chip then shows the progress.
    `listeningChange` (`src/sync/events.ts`) redraws it about every 30 s of playback.
  - Synced as the top-level `listeningGoal` key; 0 with a stamp is a removed goal. Replacing from a backup made
    before goals keeps the device's goal.
  - Old clips: `src/clip-memory.ts` (pure), `components/ClipMemoryCard.tsx`, on the Library for one day. A clip must
    be 30 days old, one comes back at most every 7 days, and each rests 120 days. Which one was shown is kept per
    device (`clip_memory`), so two devices can show different clips.
- **1.3.30, the new look checked on desktop and TV** (22 Dec). Electron and an emulated TV,
  made-up books: Library, saved books, player, read-along, player bar, Settings; on the TV also Discover and Listening
  stats. Two fixes: the Continue listening card's button was as wide as the page (its focus outline showed as two
  amber lines), and on a TV the menu dots moved from the title to the author's row, as long words broke mid-word.
  Discover's charts and a real TV were not seen.
  - Testing on a TV: copy the phone AVD's config to a throwaway `ANDROID_AVD_HOME` at 1920x1080, density 320, and start
    it with `-writable-system -no-window -no-snapshot`. `adb root` and `remount`, reboot, both again, then push a file to
    `/system/etc/permissions/` declaring `android.software.leanback` and `android.hardware.type.television`; reboot.
    `Platform.isTV` is then true. The APK has ARM libraries only: after installing (`--no-incremental`) push its
    `lib/arm64-v8a` files into the app's `lib/arm64` folder, or it stops at launch.
  - Made-up data: `expo export:embed` with an entry file that replaces `fetch` and fills the storage, put into a copy of
    the APK and signed again with the debug key. Covers must be `file://` or `https://`: the lock screen refuses `data:`.
- **1.3.30, saved books under Not started** (22 Dec, asked for by the user). The Library's
  Not started chip ends with a "Want to listen" section (`src/saved-books.ts`), leaving out books already in the
  library, finished or read elsewhere. Nothing can play yet, so a tap opens the book's details in Discover, and
  closing them returns to the Library.
- **1.3.30, Continue listening card and read-along screen** (22 Dec). The user chose the
  bigger cover from a mockup: long titles and the time left were cut off. On a phone the title gets three lines and
  the progress its own row, time left first; desktop and TV keep the short card. The label is gone.
  Asked for by the user: `PlayerScreen` keeps the screen on while read-along text shows and the book plays, through
  `expo-keep-awake` as car mode does, under its own tag.
- **1.3.30, bookish look** (22 Dec). The user chose "serif and warm" from a mockup. Two
  weights of Literata (SIL Open Font License, `assets/fonts/`) load in `App.tsx` before anything is drawn, because
  Android does not redraw text when a font arrives later. Each weight is its own family. The background colour is also
  in `app.json` and `desktop/main.js`; the generated `android/` colours were edited to match and come from
  `app.json` on the next prebuild. The year in review keeps its own card colours.
- **1.3.30, covers that stayed hidden** (22 Dec). On the Pixel 7 the Continue listening cover was sometimes left
  as the placeholder. Likely cause: an effect reset the fade after a cached picture had already loaded. Each picture
  now has its own fade (`FadeInImage`, keyed by uri). Not yet confirmed on the phone.
- **1.3.30, colour from covers** (22 Dec). Backgrounds used a gradient picked from the
  title, which rarely suited the cover. The user chose the blurred cover from a mockup of three strengths; buttons
  stay amber. `CoverBackdrop`: a 64-unit copy is blurred once and stretched to the parent's shape (cheap, and a wide
  card shows all the colours), under a dark gradient set per place: lightest in the player, darkest behind
  read-along text. The levels were set against a nearly white cover. Without a cover the old gradient stays; the
  mini player stays plain. Android halves `blurRadius`, so it gets a larger number than the web.
- **1.3.30, faster Gemini** (22 Dec). Requests carried no thinking level, so Gemini used its default (medium or
  high on the Flash models), and checks had no light model. Now `thinkingConfig.thinkingLevel` is LOW or MEDIUM, as
  for Groq: every Gemini 3+ chat model takes both, not all take MINIMAL. A 400 is retried once without the level and
  the model remembered. Checks use `gemini-flash-lite-latest`, else the newest numbered flash-lite. No temperature is
  sent: Google advises against lowering it on Gemini 3 and newer models ignore it. Not timed with a real key.
- **1.3.28** (22 Dec): Previously on… and desktop self-updates (the two entries below).
  Installed on the Pixel 7 and the desktop PC (.deb, through the same `pkexec apt-get` command the updater
  runs); the user says it opens on both. 1.3.29 was installed by hand, so the first real self-update comes after it.
- **1.3.29, Who's this again?** (22 Dec). Run in a browser (desktop and phone size)
  against a fake Groq; then the user tried it on the desktop and the Pixel 7 (Groq) and says it works. Very slow
  with a Gemini key, not fixed. Not seen on a TV. Hold (right-click on
  desktop) a read-along paragraph, or press Who's who, for who speaks and who is there; tapping a person fetches
  a reminder. `src/whos-this.ts` (pure), `whos-this-source.ts` (spot, saved answers), `WhoSheet.tsx`.
  - Text up to and including the paragraph being read may be sent: it is on the screen, so the quiz's margins
    are not used. A paragraph further on is refused. Names must be in the text that was sent.
  - The speaker comes from about 5,700 characters around the paragraph; the smaller Groq model then picks from the
    same text without being told the answer. If they differ or it is unclear, 13,000 characters are tried once.
  - A reminder uses at most 10,000 characters of whole stretches: first, latest and busiest ones in between.
  - Answers are kept until the app closes, never shown to someone who has gone back. Resuming rewinds a little,
    so `settleSpot` keeps the spot that was already allowed.
  - Without a key it lists nearby names with their first and latest sentence.
- **1.3.28, Previously on…** (22 Dec). Run in a browser against a fake Groq;
  recap quality with a real model is not known. `src/away.ts` (when it is offered: two days or more since the
  book's saved progress, in memory only) and `src/previously.ts` are pure; `PreviouslySheet.tsx` has the
  player's bar and the sheet (also in the cover menu). It sends the last 14,000 characters before the spot,
  with the quiz's margins, drops lines whose quote is not in them, and a second request checks the rest.
  Needs a read-along for the current file.
- **1.3.28, the desktop app updates itself** (22 Dec).
  `desktop/updater.js` (main process, no electron imports) finds the release, checks GitHub's SHA-256 and
  installs: .deb through `pkexec apt-get`, AppImage in place. The page can only start, cancel and restart.
  From source it still opens the release page. A pretend 1.3.26 updated to the real 1.3.27 and restarted, the
  .deb with a stand-in for `pkexec`. The AppImage's restart was not seen. Copies up to 1.3.27 lack it, so the step to 1.3.28 is a manual install.
  - Testing Electron here: never `--ozone-platform=headless` (it crashes, and the crash dumps bog the computer
    down). One copy at a time, in a minimised `Xephyr`, under `prlimit --core=1`, with
    `--remote-debugging-port=0` (a restarted copy inherits a fixed port and cannot be reached).
- **1.3.27** (22 Dec): clips and notes, the year in review, Catch me up, books of a series
  finishing one by one, and covers on the Finished shelf (the four entries below). Installed on the
  Pixel 7, where it opens; which features the user tried there is not known. Not run on a TV.
- **1.3.27, clips and notes** (22 Dec). Run in a browser against a fake library and
  gist; not on a phone or TV. `src/clips.ts` (pure), `clip-source.ts` (saving, playing), `ClipsSheet.tsx`.
  - The player's Clip pill saves at once, then is "Add note" for 8 s (toasts are hidden behind the
    player's Modal). Also in car mode; lists in the cover menu and the Library's Clips chip. The phone's
    Chapters pill was dropped for it, as Chapters is in the header.
  - A clip plays from 12 s before the press. With a read-along the quote is filled in after saving. For a
    file with an MP3 seek map `position` is true audio time (`exact`), otherwise the player's time.
  - Playing a clip moves the saved progress; `ReturnBar` offers the way back (in memory only).
  - Synced per clip as the top-level `clips` key; a stamp without a clip is its deletion.
- **1.3.27, year in review** (22 Dec). `src/year-review.ts` (pure) works
  out the year and which cards have something to say; `year-review-source.ts` gathers the data,
  `screens/YearReview.tsx` draws it. Opened from a Library chip (December and January) and Listening stats.
  - The playful parts: `src/year-fun.ts` (pure: comparisons, listener type, the guess) and
    `src/year-inside.ts` (places and awards by the user's AI, finished books only). A second AI request
    must confirm each line; without that there is no card. Its answer is kept per year in the
    device-local `year_inside` and made again when the finished books change.
  - Biggest day and streak use the tracked log only: the estimate lumps a book's past onto one day.
  - Books in a series download finish one by one: `src/series-books.ts` (pure, stricter than
    `looksLikeSeries`: every file 100 MB or more and distinct titles without part numbers) and
    `src/series-shelf.ts`. Each becomes a `ReadElsewhere` entry: dated when its file ends in the player,
    undated (and unstamped, so other devices' data wins) when found already passed. The year in review
    counts an undated one only when all listening to that download falls in the year. One long file
    holding several books is not split.
  - Listening by hour of the day is recorded from this version on: top-level sync key `listeningHours`,
    per device and year, merged by max like `listening`.
  - The picture: `share-image.ts` (phone: react-native-view-shot and expo-sharing, two new native
    modules, so `expo prebuild` is needed) and `share-image.web.ts` (Electron `window:capture`).
- **1.3.27, Catch me up, a trial quiz** (22 Dec). Run in a browser against a
  fake Groq and a made-up EPUB; question quality with a real model is not yet known.
  - `src/quiz.ts` (pure) picks what can be asked, the passages and the prompt, and checks the answer;
    `src/quiz-source.ts` is the glue, `QuizSheet.tsx` the screen (book menu and the player's cover).
  - Text quizzes send only paragraphs before the listener's spot (60 s margin, 300 s with an MP3 seek
    map), and drop a question whose quote is not in the passage it names. An unfinished book without a
    read-along is never quizzed; finished ones are quizzed from the AI's memory and labelled so. In a
    series torrent each file is its own book, and files before the current one count as finished.
  - The AI names the right answer (`right` / `wrong`), never its number: numbered, it once marked an
    option other than the one its own recap explained. A second request (`checkPrompt`) answers every
    question afresh and drops mismatches; on Groq it uses gpt-oss-20b for text quizzes, as limits are per
    model. If it fails the quiz is still shown, with a line saying so.
  - Finished books outside TorBox ("Not in TorBox", "Read elsewhere") have it too, from memory or a found
    ebook (`loadShelfTargets`).
  - The user found the first memory quiz (Dune) shallow and the text quiz (Dune Messiah) great. So a
    finished book uses its EPUB when TorBox has it (`pickEpub`, strict on the name) or the user picks one
    from the EPUB search (confirmed before it is added). Box sets are refused and back matter is cut
    (`storyRange`), because both hold later books. The EPUB is cached under its own id, never under the
    audiobook's hash, which belongs to the read-along.
  - Groq listed llama-3.3-70b as shut down on 16 Aug 2026; `PROVIDERS` now prefers gpt-oss-120b, also for
    Surprise me. Nothing about a quiz is stored yet. The user wants the app to stay free to run: no
    paid services.
- **1.3.27, covers on the Finished shelf** (22 Dec). "Not in TorBox" and
  "Read elsewhere" books have Change cover (`CoverPicker` takes `onSave` instead of a torrent). Importing
  reading history again keeps an entry's cover. Run in a browser only.
- **1.3.26** (22 Dec): book details for books added by magnet or .torrent, a searching
  Edit details, and a readable Preparing list. Run in a browser against a fake TorBox and the real Apple
  Books and Open Library. The user tried it on the desktop (from source) and the Pixel 7 and called both
  good, without saying which parts. Not run on a TV; TorBox's reannounce and re-add are not known to
  have been used for real.
  - `src/book-name.ts` parses title, author and narrator from a torrent name and holds the display
    helpers (`displayTitle`, `displayAuthor`); use those, not `meta.title ?? prettyName(...)`.
    `src/title-match.ts` accepts a catalogue result only when its title is a whole part of the name and
    the author's surname is there too, so "Dune Messiah" is never labelled "Dune".
  - `BookMeta.detailsSource` (synced) says where a title came from. `src/details.ts` looks up books whose
    title is missing or only `parsed`, weekly; `applyDetails` in `src/meta-fill.ts` never touches a title
    someone chose, including one an older version synced without a source. `detailsChecked` is device-local.
    An author or narrator saved as `''` means cleared by the user; absent means never set.
  - Edit details (`DetailsEditor.tsx`) searches the catalogues, from the Library menu and from a tap on
    the player's cover. "Preparing in TorBox" uses `prepStatus` (`src/torbox.ts`), and its cards open the
    book menu with Try again; an unavailable torrent has Add again.
  - The fallback cover lookup (`src/covers.ts`) only takes a cover whose title and author match the book
    (`isSameBook`); before, it took Open Library's first result. Wrong covers already saved stay until
    changed by hand: they cannot be told apart from ones the user picked.
- **1.3.25** (18 Dec): read-along builds start where the listener is and arrive in
  pieces, and Hardcover progress no longer re-uploads the sync document. Details and what was run are
  in `tools/readalong/STATUS.md` (18 Dec). The tool was run for real on the laptop GPU (final anchors
  identical to a normal build); the app was run in a browser against a fake TorBox and a fake server.
  The server copy has **not** been updated: until `readalong.py` and `server/server.py` (the only
  two changed) are copied over and the container rebuilt (server 1.1.0), the phone and TV get
  today's all-at-end builds (an old server ignores `start` and sends no `partialDone`).
  - Hardcover: the push throttle (`lastSyncedAt` / `lastSyncedSeconds`) is now in memory per device
    (`lastPushed` in `src/hardcover.ts`); the link is only written when its read id or finished flag
    changes. Before, each push (every 2 min while playing) stamped the link and uploaded the sync
    document, and one device's markers throttled another's pushes.
  - Partial read-along records live under the device-local `readalong_partial` key and must never
    enter the `readalong` sync key (`stripPartial` guards `saveReadalong` and `buildLocalDoc`): older
    apps rebuild records field by field and would take a partial for a complete one.
- **1.3.24** (17 Dec): Surprise me from what the user listens to and finished, and
  listening stats that name books gone from TorBox. Run in a browser against a fake chart and a fake
  Groq; the real Groq was not called. The user confirmed on the phone (1.3.23) that ratings reach
  Hardcover for linked books.
  - Surprise me (`surprise()` in `CatalogSearch.tsx`, pure parts in `src/recommend.ts`): the taste
    list (`tasteHistory`) is library books being listened to or finished, finished books gone from
    TorBox, read-elsewhere entries and Hardcover-linked books (a range link names the book inside an
    omnibus), with the user's ratings in the prompt; not-started books are left out. Candidates that
    match any known book (`isKnownBook`: `titlesPlausiblyMatch` plus a shared author surname) are
    removed before the AI sees them; an AI answer outside the pool falls back. Without a key
    `noKeyPick` prefers authors the user rated 4+ or left unrated.
  - Listening stats: the log is keyed by TorBox torrent id, so `BookMeta` now carries `torrentIds` and
    `torrentName`, recorded once per start for every library book; `statsBookInfo` names a gone torrent
    from them. The torrent name sits in its own field because filling `title` would stop the cover
    lookup from filling the catalogue title. Torrents that left TorBox before 1.3.24 stay "Unknown".
- **1.3.23** (17 Dec): Hardcover for books inside an omnibus, Mark as read from
  Discover, and a Finished shelf that keeps books after TorBox drops them. Run in a browser against a
  fake TorBox, gist and Hardcover (a six-file "saga" torrent). On the user's Pixel 7 against the real
  Hardcover: Dune Messiah linked to chapter 2 alone showed on Currently Reading with the right time
  (first confirmed real Hardcover progress). Not yet seen for real: the next-book prompt, unlink and
  remove, Mark as read from Discover, the "Not in TorBox" shelf rows, and read-elsewhere sync.
  - The user's torrent is the six Dune books, one per file. A link can now cover a range of files
    (`fromIndex` / `toIndex` on `HcLink`, synced); the link sheet has Whole audiobook / Chapters X to
    Y / Just this chapter, and a range can be changed without unlinking. Progress is real time from the
    range's start (`rangeProgress` in `src/hardcover-math.ts`; other files estimated by bytes at the
    current file's rate), no longer the torrent's byte share scaled to the edition. Passing the range's
    end (or within 30 s of it) marks the book Read once, and the player offers "Link next book" with
    the next range and a half-star rating for the finished book (`subscribeHcRangeFinished`).
  - Linking picks an audiobook edition only if its title matches the book (`titlesPlausiblyMatch` in
    `src/hardcover-api.ts`: same title after dropping brackets, "unabridged" and similar, or the same
    before a subtitle; "Dune" does not match "Dune Messiah"). Hardcover's "Dune Saga Collection" has
    Chapterhouse's audiobook as its only audio edition, which is why the user's saga showed as
    Chapterhouse.
  - Unlink offers "Unlink only" or "Unlink and remove from Hardcover" (`delete_user_book`, after a
    confirmation).
  - Discover → a book's sheet → Mark as read (`MarkReadSheet.tsx`): Today or Earlier, optional rating;
    adds a `ReadElsewhere` entry with source `earmark` and marks it Read on Hardcover after a strict
    title + author match, otherwise lets the user pick or skip.
  - "Read elsewhere" entries sync as the top-level `readElsewhere` key (per-id stamps, null
    tombstones). Finished books whose torrent left TorBox stay on the shelf from synced meta, tagged
    "Not in TorBox" (`finishedGoneBooks` in `src/shelf.ts`); a finish now saves title and author into
    meta, and books finished before 1.3.7 get `BookMeta.finished` once per start.
- **1.3.22** (17 Dec): Hardcover progress landed where Hardcover does not show it.
  The user saw no progress on hardcover.app after 1.3.21. `syncProgress` trusted the `readId` stored
  with the link, which for links made before 1.3.21 is a read Earmark inserted itself, and never put
  the book back on Currently Reading. Now each update looks up the book's status and its read in
  progress (`bookStatus`, `findReadInProgress`), sets status 2 if needed, and updates that read.
  Typecheck and unit tests only; not run against the real API.
- **1.3.21** (17 Dec): Hardcover's Currently Reading made correct, Hardcover links
  synced between devices, and four small fixes. Run in a browser against a fake TorBox and gist; the
  Hardcover calls have never been run against the real API (they need the user's token).
  - Hardcover (`src/hardcover.ts`, pure parts in `src/hardcover-api.ts`): the mutations now follow
    Hardcover's current docs (`{ error user_book { id } }`, `{ error user_book_read { id } }`); the
    old `{ id error }` selections were from an older API. Progress goes on the read in progress (found
    by `finished_at: { _is_null: true }`); Earmark no longer inserts reads itself: setting status 2
    makes the server start one, status 3 finishes it. Library → Mark as finished / not finished now
    calls `syncFinished` (it never told Hardcover before, so finished books stayed Currently Reading).
    Once per app start `reconcileFinished` marks Read every linked book that is finished locally.
    `gql()` maps 403 `insufficient_scope` (tokens since Aug 2026 have scopes; progress needs
    `read:library` and `write:library`) and 401 to plain messages.
  - Hardcover links sync as the top-level `hcLinks` key, by info-hash, stamped per book in
    `stamps.hcLinks`, with a tombstone on unlink; links carry their `hash`. The token stays per device,
    so a device without one still sends nothing. Seen arriving from a fake gist in the browser.
  - The cover lookup fills only fields still missing at write time (`fillMissingMeta`,
    `src/meta-fill.ts`); Hardcover progress claims its per-book lock before any await and updates the
    stored link field by field, never re-creating an unlinked one; the read-along sheet ignores stale
    searches and polls the server job with a chained timeout, finishing each job once. Removed unused
    `surroundSupported`, `getHcSyncError`, `jobForHash`, `clearParagraphsCache`; the Settings text now
    says the EPUB search address syncs.
- **1.3.20** (17 Dec): a stale device no longer overwrites newer progress, plus three
  robustness fixes from a code scan. Run in a browser against a fake TorBox and a fake gist (with a test
  clock); not run on a phone or TV across two devices.
  - The cause of "skip back sometimes goes way back" (seen in the real gist history on 29 Nov and 16 Dec):
    device A paused, device B listened on, then A resumed from its in-memory spot and its next save,
    stamped now, won the last-write-wins merge. Three holes in `PlayerContext.tsx`: `open()` ran
    `persist(true)` on the same paused book before its quick sync, `toggle()` never synced before
    playing, and nothing synced on foreground. Now: `open()` persists first only for another or a
    playing book and adopts a newer saved position for the loaded one; a resume after a pause of 60 s
    or more syncs first (2.5 s limit, spinner, second tap ignored); returning to the app syncs (at most
    every 30 s) so the sync handler can move a paused book. The rule is `adoptSaved` in
    `src/player/adopt.ts` (newer than this device's last save or the user's own last seek/chapter jump,
    not finished, another file or > 5 s away; rewind by the age of the other device's save). The
    adopted spot clears the local pause so the two rewinds do not stack. While `open()` or the resume
    sync adopts, the sync-applied handler stands aside (`opening` / `resumeSyncing`), otherwise the
    old source played for a moment. Not covered: a lock-screen or headphone resume while the app is in
    the background, and a sync slower than 2.5 s (it then plays from the local spot).
  - `syncNow()` called during a running cycle now waits for the coalesced next cycle (bounded by its
    own `timeoutMs`); before, it returned at once and the "sync first" callers read old data.
  - `fetchWithTimeout` returns a wrapper whose `json()` / `text()` / `arrayBuffer()` stay under the
    timeout; before, a body that stalled after the headers hung sync for the rest of the session.
  - The `applyRemote*` writers in `storage.ts` skip an entry whose local stamp is newer than the
    incoming one (`shouldApplyRemoteStamp`), so an edit made during a sync is not erased.
  - `open()` carries an `openToken`; a quick second open wins over a slower first one.
- **1.3.19** (14 Oct): rewind after a pause and listening stats. On the user's
  Pixel 7: the rewind went back about 5 s after a pause of about a minute, the history estimate was built from the
  real gist (`source: history`, 862 revisions back to 7 Oct, Dune 11.3 h on 7 Oct then 9.1 h over
  8-13 Oct) and the listening log synced. The gist starts on 7 Oct, so listening from before that
  lands on the day sync first saw the book. Not run on a TV; the stats screen itself was not described
  by the user.
  - Rewind after a pause (`src/player/rewind.ts`): 0 s under 5 s paused, then 2 / 5 / 10 / 20 s up to
    an hour and beyond. Detected on the status listener's playing false → true, so lock-screen and
    headphone resumes (which never reach `toggle()`) are covered; seeks, chapter loads, recovery reloads
    and buffering stalls do not count as pauses. Opening a book uses the same scale from `saved.updated`,
    never less than the old 3 s. Settings → Playback → "Rewind after a pause", device-local, default on.
  - Listening log (`src/listening-log.ts`): book seconds and wall seconds per device / local day /
    book, from plausible position advances on the tick (no re-render), flushed every 30 s and on
    persist. Syncs as the top-level `listening` key, merged by max per leaf; it does not trigger a sync
    by itself. Stats screen `src/screens/ListeningStats.tsx` (Library chip and Settings row): week,
    year, 7-day bars, streaks (≥ 5 min wall time a day), finished this year, top books, average speed.
  - Pre-tracking estimate (`src/listening-estimate.ts`, top-level sync key `listeningEstimate`), made
    once: from the sync gist's revision history when sync is set up (last revision per local day,
    forward deltas per book, a jump over 16 h in a day capped, the first sighting uncapped), otherwise
    from current progress. The part history does not cover is a lump dated by `finishedAt` /
    `Progress.updated`. Estimates count in totals and bars (lighter) but never in streaks or speed. A
    `history` snapshot beats a `progress` one, then earliest `createdAt`. The user's real case: about
    20 h into Dune, 10 h in the week before 13 Oct and 10 h months earlier.
- **1.3.18** (13 Oct): 5.1 books as Dolby Digital on Android TV. Seen working on
  the user's Shield (Vizio 5.1 soundbar over the TV's eARC); not run on a phone or the onn.
  - The user's TV takes surround only as Dolby (2-channel PCM even over eARC), so Android downmixed
    5.1 Opus to stereo. `modules/earmark-surround/` (local Expo module, Android only) encodes 6-channel
    PCM16 to AC-3 at 640 kbps with aften 0.0.8 (vendored, LGPL-2.1) and passes it through:
    `Ac3PassthroughAudioSink` wraps the `DefaultAudioSink`; `patches/expo-audio+57.0.5.patch` (via
    patch-package) loads `SurroundRenderersFactory` by reflection. expo-audio ships a prebuilt AAR,
    so `package.json` sets `expo.autolinking.android.buildFromSource: ["expo-audio"]`; without it the
    patch is silently ignored. Re-check both on every Expo upgrade (the dex should contain
    `buildSurroundRenderersFactory`).
  - AC-3 is used when the input is 6-channel PCM16 at 48/44.1 kHz, the route accepts AC-3 5.1
    passthrough, the speed is 1x and the setting is Auto. The advertised PCM channel count is not
    used: the Shield claims 8 while its HAL refuses more than 2. Other speeds play the old PCM path
    (stereo on that TV); speed-adjusted surround (step D) was skipped by the user's choice.
  - Android's Opus/Vorbis decoders output Vorbis channel order; media3 passes the map in
    `configure(..., outputChannels)` and the AC-3 path applies it before encoding. A laptop round
    trip (`modules/earmark-surround/test/roundtrip.sh`) cannot catch an order bug; play a 5.1 Opus
    channel-test file through the app (see `private/SURROUND-HANDOVER.md`).
  - Settings → Playback → Surround sound (TV only, device-local): Auto / Stereo; a change re-opens
    the chapter at the live position. The player shows "Dolby Digital 5.1" only while AC-3 is sent
    (`src/surround.ts` → `outputMode()`).
  - Success on a device: `EarmarkSurround: passthrough ac3 5.1 48000 map ...` in logcat and
    `pass-thru: 1` in `dumpsys media.audio_flinger`. NVIDIA's HAL still logs `Sink does not support
    multichannel` for the first open; that line is not a failure.
- **1.3.17** (13 Oct): no new feature; four robustness and speed changes found by an
  audit, and a desktop fix. Run in a browser against a fake 120-book library; not run on Android or a TV.
  - Player state is two contexts in `PlayerContext.tsx`: `usePlayer()` (does not change per tick) and
    `usePlayerTick()` (the `TICK_FIELDS` of `src/player/visibility.ts`). Only what draws the position
    may call `usePlayerTick()`; a screen that does redraws several times a second. The actions are
    permanent wrappers that call the current render's copy. `isPlaying()` reads the state on demand.
  - The Library is one `FlatList` of rows (`src/library-rows.ts`: `cardRows`, `finishedRows`,
    `bookMetrics`), cards are `React.memo`. The filter is in each row's key, not on the list, so a
    filter change leaves the header (search field, a remote's focus on a chip) alone. The Finished
    shelf's year grouping was not opened after the change.
  - Every read-modify-write in `storage.ts` and the Hardcover links goes through `serial` in
    `src/write-queue.ts`. A queued function must never call another queued function (it would wait on
    itself); split it into an unqueued inner helper. `applyRemoteProgress` skips a record older than
    the one stored (`src/remote-progress.ts`). Not queued: the "read elsewhere" list and the pending
    read-along jobs, whose callers load and save themselves.
  - `fetchWithTimeout` (`src/fetch-timeout.ts`): 20 s for the JSON APIs, 30 s for the read-along
    server, 50 s for the seeder check, 60 s for recommendations. File downloads and the audio Range
    reads have none. Unit-tested with a fake fetch only. `submitJob` posts the whole book text under
    the 30 s limit.
  - Desktop: the sidebar called `findNodeHandle` on every platform and react-native-web throws there,
    so the web export of 1.3.16 was blank in the wide layout. TV-only code that touches native handles
    must sit behind `isTV`.
- **1.3.16** (12 Oct): a round of Android TV work done on the user's onn 4K Plus, plus
  cleaner titles and one more synced setting. Seen working on the onn unless noted.
  - Player on a short screen (`shortPane` in `PlayerScreen.tsx`, height < 640): the two-pane player's left
    column measured its title and controls (`paneRest`) and gives the cover what is left; the transport
    goes compact and the chapter-name line is dropped. Before, the transport and pills were off-screen.
  - Seek bar with a remote (`TVScrubber` in `Scrubber.tsx`). RN passes no arrow keys to JS inside a Modal
    and `view.focus()` is a no-op (`enableImperativeFocus` is off), so three stacked focus targets are
    linked in a ring with `nextFocusLeft/Right`; the direction the focus moved is the key pressed. Step is
    `seekStep` (Settings → Playback → Seek bar step, TV only, default 5 s, device-local). Tried with adb
    key events, not a held button on a physical remote.
  - Sidebar items are chained with `nextFocusUp/Down` (`Tap`/`Button` are now `forwardRef`). Left from the
    content still lands on the nearest sidebar item; it cannot be redirected without imperative focus.
  - Library on TV: covers about 132 wide (112 with the player bar), no `StickyBar`; the grid card has a
    4 px inset so the focus ring does not cover its text. Discover on TV: one scrolling chip row with
    "Surprise me" at its end, and the chart grid fills the width. `PlayerBar` is 64 tall on TV.
  - Titles: `src/titles.ts` (`prettyName`, `audioTags`; tests in `test/titles.test.ts`) strips codec,
    channel and encode tags and shows them as badges (`AudioBadges`). The badge reads the torrent name; it
    is not the decoded channel count. Chapter names are not cleaned.
  - `Cover` shows its title placeholder until the image has loaded; not seen on a slow load.
  - The EPUB search address syncs as a new top-level `ebookSearch` key (older versions carry unknown
    top-level keys through). Unit-tested only; not seen crossing between two devices.
  - Surround: on the user's Shield a 5.1 Opus book is decoded to six channels but the HDMI sink refuses
    multichannel PCM (`nvaudio_hw: Sink does not support multichannel`), so Android downmixes to stereo.
    Not an app fault; an in-app Dolby Digital encode would be the fix and is not built.
  - Seen once and not reproduced: a book restarted from 0:00 after an `adb install -r` over a running
    player. Two deliberate force-stop tests afterwards resumed correctly.
- **1.3.15** (12 Oct): Android TV made usable with a remote, after trying 1.3.14 on
  the user's onn 4K Plus (driven over adb: `adb connect` to its address, `input keyevent DPAD_*`,
  `uiautomator dump` to see which node is focused).
  - On Android `accessible` alone makes a view focusable (`ReactViewManager.setAccessible`), so a view
    that must not take the remote's focus needs `focusable={false}` and `accessible={false}`: the
    `Sheet` backdrop, the `Scrubber`, and a disabled `Tap`.
  - React Native's `ReactEditText` refuses focus from a D-pad. On TV `Input` in `ui.tsx` is a button
    showing the value; selecting it mounts the real field with `autoFocus`. The on-screen keyboard
    needs a second press of OK (RN only opens it by itself in touch mode).
  - The focus ring is an overlay inside the control (`TVFocusRing`), white; an outline was clipped.
  - `apk:local` builds `armeabi-v7a,arm64-v8a`: the onn is 32-bit only. The APK is about 44 MB.
  - Seen working on the onn: sidebar, Library grid and options sheet, player, Settings list, the
    read-along server sheet (typing), the source editor. Not checked: Discover search, the Hardcover
    and sync sheets, the Shield, and the in-app installer (first real use is the update to 1.3.15).
- **1.3.14** (12 Oct): on Android TV the read-along's fade-away reading screen is
  off (`chromeActive` in `PlayerScreen.tsx`); a remote could not bring the controls back. Worked out
  from the code, not seen on a TV.
- **1.3.13** (12 Oct): Android TV, the in-app installer, and dense read-along timing (see
  `tools/readalong/STATUS.md`). The read-along timing was confirmed by the user on the laptop from
  source (Harry Potter rebuilt); the other two have not been run on a device.
  - Android TV: the phone APK also installs on a TV. `plugins/withAndroidTV.js` adds the leanback
    launcher entry, the banner (`assets/icon/tv-banner.svg`) and moves the phone's portrait lock from
    the manifest into `MainActivity`; `isTV` in `src/layout.ts` forces the wide layout, `Tap` and
    `Input` in `src/components/ui.tsx` draw the focus ring, and the file pickers, Backup, Share and car
    mode are hidden on TV. The portrait lock has not been re-checked on a phone.
  - In-app installer: on Android "Update" downloads the APK into the cache, checks it against the
    release asset's size and the ZIP magic, and opens the system installer through
    `expo-intent-launcher` (`src/update-install.ts` pure logic and controller, glue in `src/update.ts`;
    needs `REQUEST_INSTALL_PACKAGES`). It replaces handing the APK link to a browser, which downloaded
    the file and never installed it (cause inferred from the code, not reproduced). Versions up to
    1.3.12 still have the old button, so the step to 1.3.13 is a manual install.
  - `npm run apk:local` needs `ANDROID_HOME` (e.g. `~/Android/Sdk`) when `android/local.properties`
    is absent.
- **1.3.12** (11 Oct): Discover → All audiobooks has a "Full cast" shelf
  (`fullCastShelf`/`mergeFullCast` in `src/catalog.ts`; `cleanFullCastTitle` in `src/scrapers/cast.ts`
  for "Search my sources"), and the sources search has a "Full cast" filter chip. The shelf was run in
  a browser against Apple's real catalogue (164 books); the filter chip is covered by tests only.
- **1.3.11** (11 Oct), six additions, all run only in a browser with a fake library
  unless noted:
  - Chapters inside a one-file book (`src/chapters/embedded.ts` pure parser for m4b `chpl` /
    QuickTime chapter track and MP3 ID3 `CHAP`; `src/chapters/fetch.ts` reads it with Range requests
    in 128 KB blocks; `embedded` in `PlayerContext`). Saved `Progress` stays file-based. Checked on
    ffmpeg-made files, never on a real audiobook from TorBox. The Library's Continue card still says
    "Chapter 1 of 1" for such a book.
  - Car mode (`src/screens/CarMode.tsx`), phone layout only; keeps the screen awake with
    `expo-keep-awake`, which Expo already ships. Not seen on a phone.
  - Follow a narrator (`src/narrators.ts`; list is device-local and in backups).
  - Import reading history (`src/reading-history.ts`, `src/goodreads.ts`): Hardcover or a Goodreads
    CSV. Unmatched books become device-local "read elsewhere" shelf rows. The Hardcover query
    (`HC_HISTORY_QUERY`) has never been run; the Goodreads path was not run in the browser either.
  - Share my setup (a `kind: "setup"` file: sources and the EPUB search address only) and What's new
    (release notes once per new version; `whatsNewDecision` in `src/update-check.ts`). Neither was
    opened in the browser.
- **1.3.10** (11 Oct): narrator preview. A cached source result's detail sheet has
  "Preview narrator" (`src/preview.ts`: pure decisions plus a controller with injected TorBox calls;
  wiring in `DiscoverScreen.tsx`). It adds the torrent, plays up to 75 s, and deletes it unless the
  user taps Send to TorBox. It may delete only a torrent its own add returned, after an account
  listing that did not contain the hash; keep that rule when changing it. Run in a browser against a
  fake TorBox (add/stream/delete counted); never against the real one, and not on a phone.
- **1.3.9** (11 Oct): Settings → Backup. Export writes one JSON file (`src/backup.ts`
  pure, `src/backup-io.ts` platform glue): the sync document plus the user's sources, the two
  addresses and the Hardcover links, never a secret. Import merges or replaces; Replace re-stamps
  restored records so the next sync pushes them. Progress has no tombstone in the sync format, so a
  progress record Replace removes locally can come back from the gist. Export, the import sheet and
  Replace were run in a browser with a fake library; saving on Android (Storage Access Framework
  folder picker) and the Electron download have not been run.
- **1.3.8** (11 Oct): after a book is added, the Library re-reads TorBox every 4 s
  until that book is listed, for up to 3 min (`src/library-poll.ts`). The user had reported new books
  taking minutes to appear; the cause was inferred from the code, not reproduced, and the fix has not
  been tried against TorBox.
- **1.3.7** (11 Oct): the finished shelf. The Library's Finished filter lists books by
  year with the date finished and the user's own half-star rating (`src/shelf.ts`; `finishedAt` and
  `rating` live in `BookMeta` and sync with it). A rating on a book linked to Hardcover is pushed by
  `syncRating` in `src/hardcover.ts`; that mutation has never been run against Hardcover. Versions
  before 1.3.7 drop both fields when they sync. Seen working in a browser with a fake library only.
- **1.3.6** (11 Oct) was the first from the public repo. It adds the in-app update
  check (`src/update.ts`, `src/update-check.ts`), the app icon (`assets/icon/`, drawn to Delta Icons'
  template), and takes the third-party search addresses out of the code: a previously fetched
  audiobook source is migrated once into the user's own sources, and the read-along EPUB search
  address is a per-device setting (Settings → Read-along). None of 1.3.6 has been run on a device;
  only typecheck and the unit tests.
- **Earlier**: 1.3.5 narrators and full-cast marks in the sources search (`src/scrapers/cast.ts`) and
  Cancel during the wait for a read-along EPUB; 1.3.4 five failures made visible (seeder check when
  TorBox is unreachable, synced settings without a restart, full-disk downloads, unreadable saved
  data, Hardcover update failures), not run in the app; 1.3.3 ratings and reviews in Discover; 1.3.2
  the two-pane desktop player (two panes from 900px, no chapters sheet on desktop, Read puts the text
  on the right) and the fade-away reading screen.
- **Read-along server**: `tools/readalong/server/` runs on the user's own server behind a reverse
  proxy; its address and deployment details are in `private/`. To update the tool there, copy the
  changed files from `tools/readalong/` (`readalong.py`, `server/server.py`, `server/gist.py`) over
  the server's copies and rebuild the container (`sudo docker compose -f server/docker-compose.yml up -d
  --build`; without `sudo` it cannot read the env file). A restart starts a running build over: check `running` in
  `/readalong/v1/health` first. The fixes of 1.3.48 went live there on 25 Dec; the version it reports is still 1.1.0. A Claude session must never see the server's secrets.
- **The desktop PC** was brought up to date on 22 Dec (1.3.25 installed, source re-cloned). Its old
  checkout is kept beside the new one and must never be pushed: it holds the private history. Still unchecked in the desktop app since 1.3.1: the
  grid filling the window, Escape closing dialogs then the player, the player bar's speed / sleep /
  chapters buttons, and the two confirmations (Remove from TorBox, Sign out).
- **Looking at the app without touching TorBox**: `npx expo export --platform web --output-dir <tmp>`,
  add a `<script>` before the bundle in `index.html` that sets `localStorage['secret:torbox_api_key']`
  to a dummy value and replaces `fetch` for `api.torbox.app` (`/torrents/mylist` returns fake
  torrents with `files`, `/torrents/requestdl` a local MP3, everything else an error), and serve the
  folder on localhost with a server that supports Range requests (`python3 -m http.server` does not).

## Discover ratings and reviews (1.3.3, 10 Oct)

A book's page in Discover (the detail sheet in `src/screens/CatalogSearch.tsx`) shows a rating row
under the title and, with a Hardcover token set, up to five reviews under the description. Lookup
and cache are in `src/ratings.ts`; the pure matching, formatting and review parsing are in
`src/ratings-match.ts` (tests: `test/ratings.test.ts`).

- **Rating**: Open Library search by cleaned title and author, shown only on a clear match (same
  title, an author surname in common) with at least 3 ratings; otherwise nothing is shown. A
  translated book can come up empty because Open Library keeps its ratings under the original title
  (*The Girl with the Dragon Tattoo*). Hardcover's rating is the fallback when a token is set.
- **Reviews**: Hardcover `user_books` with a review, spoilers excluded, most liked first. The query
  was written from Hardcover's published schema and never run by a Claude session (it needs the
  user's token); the user confirmed the feature on the Pixel 7 without saying which parts they saw.
- **Not done**: no ratings on the browse grid (deliberate: one lookup per opened book only). Ratings
  are of the book, not the narration. Not run in the packaged desktop app.

## Not verified on a physical phone as of 1.3.1

Offline downloads and stream recovery. New in 1.3.1 and not yet confirmed on the phone: the two
confirmations, Edit details, Mark as finished, and the accessibility labels under TalkBack. (Phone-side gist sync is in use: read-along records reach the phone through it.)
