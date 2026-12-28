# Earmark: audiobook player for Android and Linux

Plays the audiobooks on your phone or Linux computer, remembers where you stopped, and keeps what you want to listen to and what you finished. If you have a TorBox account (or Real-Debrid, AllDebrid, Premiumize or Debrid-Link), it can stream the audiobooks in that too, find more through search sources you add, and track your listening on Hardcover.

## Install and set up

You need nothing but your audiobooks. Install it, tap **Add audiobooks** and pick a folder: each folder with audio in it becomes a book. The files stay where they are and are only read. MP3, M4A, M4B, AAC, OGG, Opus, FLAC and WAV without copy protection play. Discover shows charts and reviews, and links to places that sell or give away books as files.

### With a debrid account (optional)

Settings → Connect a debrid service. Earmark is made and used with TorBox. The other four were written from the services' documentation and have not been tried with real accounts. With them there are no narrator previews, no check for seeders before a torrent is added, no EPUBs by direct download, and read-alongs can't be built; only Premiumize still says what it has cached. This page says TorBox throughout; the app names the service you picked.

1. **Install.** Get the latest version from the [Releases page](https://github.com/KeyTen4T/Earmark/releases/latest).
   - **Android**: download `Earmark-x.y.z.apk` on the phone and open it. Android will ask you to allow installs from your browser the first time.
   - **Linux**: install `earmark-desktop_x.y.z_amd64.deb`, or make `Earmark-x.y.z.AppImage` executable and run it.
   - **Linux phone** (experimental, 64-bit ARM): on Mobian or another Debian-based system, `sudo apt install ./earmark-desktop_x.y.z_arm64.deb`. On postmarketOS and others with Flatpak, `flatpak install --user ./Earmark-x.y.z-arm64.flatpak`; the first time, it also fetches what it needs from Flathub. It is the desktop app at a phone's size: it streams, but can't download books for offline listening, and the Flatpak doesn't update itself. It has been started on an ARM computer, not yet used on a real phone.
2. **Sign in.** Under Settings → Connect a debrid service, pick your service and paste its API key. For TorBox you'll find it at torbox.app → Settings → API; the app says where for the others. Every audiobook already in your TorBox account appears in the Library.
3. **Find a book.** Open **Discover** → **My sources** and search. Only LibriVox comes with the app; others you add yourself under Settings → Sources. Results marked **INSTANT** are already cached on TorBox and play straight away; others have to download to TorBox first, and the app warns you if nobody is seeding one. Tap a result to add it to your account.
4. **Listen.** Tap a book in the Library. Playback continues in the background with lock-screen controls, and your position is saved as you go.

Earmark checks for a new version once a day and offers it; you can also use Settings → Check for updates.

### Optional extras

- **More search sources**: Settings → Sources. Import a source from a `.json` file, a URL or pasted JSON, and switch each one on or off. The format is described in [SCRAPERS.md](SCRAPERS.md).
- **Sync between your own devices**: Settings → Sync, with a GitHub token of your own. See [Sync between devices](#sync-between-devices).
- **Hardcover**: Settings → Hardcover, then tap **Track** in the player to match a book.
- **Offline listening** (Android): download a book to the phone from its ⋯ menu. The files are in `Android/media/app.earmark.audiobooks`, where other apps and a computer can open them too. Uninstalling Earmark deletes that folder.
- **Read-along**: follow the book's text while it plays. This needs one or more EPUB servers (Settings → Advanced → EPUB servers; all that are on are searched at once; `scrapers/ebooks-*.json` search Knaben, TorrentCSV and Project Gutenberg directly) and something to build the read-along: the desktop tool in `tools/readalong/`, or your own read-along server. An EPUB can be a torrent or a file on a site; the app says when it is a direct download, which TorBox then fetches. It is experimental.

### Sharing one TorBox account

Several people can use the same TorBox key, each on their own device. Keep in mind:

- The Library is the account's list of audiobooks, so everyone sees every book anyone adds.
- **Remove from TorBox** removes the book for everyone. To tidy your own view, hide a book instead.
- Listening progress, ratings and settings stay on each device. Don't share a sync token between people: synced devices overwrite each other's progress.
- Check TorBox's own terms and limits before sharing an account.

## Features

- **On this device**: books from your own folders wait on a shelf of their own until you start one; then they move like the others. Pull down to look for new ones in the same folders. Removing one never deletes its files.
- **Library**: every torrent in TorBox that contains audio, on three shelves (In progress, Want to listen, Finished) under a "Continue listening" card. A book moves along by itself as you start and finish it, and books saved in Discover wait under Want to listen. Tap a shelf's name to open it. One line shows what TorBox is still preparing. Long-press a book (right-click on desktop) to edit its details, mark it finished, hide it, restart it or remove it from TorBox.
- **Finished shelf**: opening Finished lists what you've finished by year, with the date and your own half-star rating.
- **Player**: a full-screen player with a draggable scrubber, skip buttons (intervals set in Settings), speed from 0.75× to 3×, a sleep timer (minutes or end of chapter) that fades out and helps you find your place if you fell asleep, and a chapter list. On a wide desktop window the chapters sit beside the player. The bottom mini player stays up while you browse. It plays in the background and shows lock-screen/notification controls.
- **Resume**: your chapter and position are saved per book every few seconds and when you pause. After a pause it goes back 2 to 20 seconds, more after a longer one; Settings can turn that off. After a jump, "Back to …" returns you to where you were.
- **Discover**: browse a catalogue with ratings and reviews, or search all enabled sources in parallel. Results show the narrator where the source gives one, a **FULL CAST** mark for dramatised recordings, and **INSTANT** when TorBox already has them cached. One tap sends a result to TorBox. Cover and author are remembered for your library.
- **Custom sources**: import `.json` files (several at once), a URL, or pasted JSON. You can toggle each source on or off. See [SCRAPERS.md](SCRAPERS.md).
- **Hardcover**: connect your account in Settings, then tap **Track** in the player to match the book. It's marked Currently Reading, listening progress syncs about every 2 minutes and when you pause, the book is marked Read when you finish, and your rating is sent along.
- **Read-along** (experimental): the book's text beside the audio, with the current paragraph highlighted; tap a paragraph to jump there.
- **Kindle** (experimental): with a read-along and a jailbroken Kindle running KOReader, reading and listening share one place. See [KINDLE.md](KINDLE.md).
- **Clips and notes**: save the moment you're hearing with a note, and find it again under Clips.
- **Listening stats**: time per week and year, streaks, a weekly goal, and a year in review every December.
- **AI features** (optional, with your own free Gemini or Groq key): ask questions about the book, get a recap of the last part or of each chapter, take a quiz, or have a book picked for you. Answers come from the part you've heard only, and most need a read-along. Using one sends short parts of the book's text to that service.
- **Backups**: Settings → Backup can save a file every day, in a folder you pick on Android or in Documents/Earmark backups on the desktop. It keeps the last week and one for each of three earlier months. Keys are never in them.
- **Themes**: five looks, and a Christmas one in December.

## Sync between devices

Earmark can keep the phone and the desktop in step through one secret GitHub Gist of your own. "Secret" is GitHub's word for unlisted: it shows up nowhere, but anyone who has its link can read it, so don't share the link. In Settings → Sync, paste a GitHub personal access token that has **only the `gist` scope** (create one at [github.com/settings/tokens](https://github.com/settings/tokens)), then use the same token on your other device. The app finds (or creates) a single secret gist named `earmark-sync.json` and merges changes per record with last-write-wins. A second small secret gist, `earmark-places.json`, holds only where you are in each book, so that little is sent while you listen.

It syncs listening progress, cover/author overrides, hidden books, your Want to listen list, finish dates and ratings, read-along records, and the playback settings (speed, skip intervals) — never the TorBox, AI or GitHub keys, and not scraper or Hardcover link state. Disconnecting removes the token and gist ids from the device and leaves the gists themselves alone.

Chapters are the audio files inside a torrent, sorted naturally ("Chapter 2" comes before "Chapter 10"). A file that holds several chapters (a whole book as one `.m4b` or MP3, or each book of a series) is split into its real ones: the chapter marks inside the file are used, or else a list for the same recording, matched by title, author and length. That lookup sends the title and author to Audible's public catalogue and gets the times from [Audnexus](https://audnex.us).

## Build from source

You only need this to change the app; to use it, install a release as described above.

You need Node 20+ and either Android Studio (SDK + emulator) or an Android phone with USB debugging on. On Linux Mint or Ubuntu, `bash install-prereqs.sh` installs the toolchain.

```bash
npm run setup       # installs Expo and matching native modules
npm run android     # builds and installs on the connected phone/emulator
npm run apk:local   # makes a release APK in android/app/build/outputs/apk/release/
```

`android/` is generated: create it with `npx expo prebuild --platform android`. Expo Go is not supported, because background audio and secure storage need a native build.

## Linux desktop

The same app runs on Linux (built on Linux Mint 22) inside an Electron window.

```bash
npm --prefix desktop install   # once
npm run desktop                # build and open it
npm run desktop:dist           # make desktop/dist/*.deb and *.AppImage
npm --prefix desktop run dist:phone   # after that, the .deb for Linux phones; tools/build/flatpak.sh makes the Flatpak
```

The app only reads audio in folders and files you picked in its dialog. API keys are encrypted with the system keyring. The window lifts the browser's cross-site request block, because the app talks to TorBox and your sources directly; it only ever loads the bundled app.

## Moving to another computer

```bash
git clone https://github.com/KeyTen4T/Earmark.git && cd Earmark
bash new-machine.sh
```

That installs the build tools, the app's packages, the generated Android project, the `ocd` wrapper and the read-along tool. Things it can't do for you:

- **OpenCode**: install it and sign in, so `ocd` has something to run. Check with `ocd -C "$PWD" --plan "Reply with exactly: pong"`.
- **GitHub CLI**: `gh auth login`, needed for pushing and publishing releases.
- **git name and email**: `git config --global user.name ...` and `user.email ...`, or commits fail.
- **TorBox key for the read-along tool**: put it in `~/.config/earmark-readalong/config.json`.
- **In the desktop app**: paste your TorBox key, and your GitHub sync token under Settings → Sync. Listening progress, wishlist, covers and settings then arrive through sync.
- **NVIDIA driver**: the read-along tool uses the GPU when the driver is installed, and falls back to the CPU otherwise.

The build signs the APK with the stock debug key that the Android project generator creates. Released APKs are then signed with Earmark's own key (`tools/build/sign-apk.sh`), so one you build yourself doesn't install over a released Earmark; uninstall that first, after a backup.

## Read-along tool (experimental)

`tools/readalong/` samples short clips of an audiobook, transcribes them, and finds them in the book's EPUB to produce time-to-paragraph anchors. See `tools/readalong/README.md`.

## Project layout

```
App.tsx                      tabs, mini player, data loading
src/player/PlayerContext.tsx playback engine (expo-audio), resume, sleep, Hardcover sync hook
src/screens/                 Setup, Library, Discover, Settings, Player
src/components/              UI kit (covers, buttons, sheets, toasts), tab bar, scrubber
src/debrid/                  Which service the key is for, and the APIs of the ones other than TorBox
src/torbox.ts                TorBox API
src/hardcover.ts             Hardcover GraphQL client and progress sync
src/sync/                    cross-device sync: pure merge, GitHub gist client, coordinator
src/scrapers/                scraper engine, template language, .torrent → magnet (bencode + SHA-1)
scrapers/                    example scraper files
test/                        unit tests for the scraper engine (npm test)
```

## Notes

- TorBox stream links expire. Earmark requests a fresh link for each chapter, and again when you resume after a long pause.
- The progress sent to Hardcover is estimated from file sizes when chapter lengths aren't known yet. If Hardcover has an audiobook edition with a runtime, it's scaled to that.
- Your keys and tokens are stored in Android's encrypted keystore (expo-secure-store), or encrypted with the system keyring on the desktop. They are never synced.
