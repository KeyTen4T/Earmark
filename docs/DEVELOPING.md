# Developing Earmark

You only need this to change the app; to use it, install a [release](https://github.com/KeyTen4T/Earmark/releases/latest).

## Build from source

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

- **Linux phone** (experimental, 64-bit ARM): on Mobian or another Debian-based system, `sudo apt install ./earmark-desktop_x.y.z_arm64.deb`. On postmarketOS and others with Flatpak, `flatpak install --user ./Earmark-x.y.z-arm64.flatpak`; the first time, it also fetches what it needs from Flathub. It is the desktop app at a phone's size: it streams, but can't download books for offline listening, and the Flatpak doesn't update itself. It has been started on an ARM computer, not yet used on a real phone.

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

`tools/readalong/` samples short clips of an audiobook, transcribes them, and finds them in the book's EPUB to produce time-to-paragraph anchors. See [its README](../tools/readalong/README.md).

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
tools/screens/               screen checks, and the pictures in the README (readme.mjs)
test/                        unit tests for the scraper engine (npm test)
```

## How chapters are found

Chapters are the audio files inside a torrent, sorted naturally ("Chapter 2" comes before "Chapter 10"). A file that holds several chapters (a whole book as one `.m4b` or MP3, or each book of a series) is split into its real ones: the chapter marks inside the file are used, or else a list for the same recording, matched by title, author and length. That lookup sends the title and author to Audible's public catalogue and gets the times from [Audnexus](https://audnex.us).

## Notes

- The progress sent to Hardcover is estimated from file sizes when chapter lengths aren't known yet. If Hardcover has an audiobook edition with a runtime, it's scaled to that.
- Your keys and tokens are stored in Android's encrypted keystore (expo-secure-store), or encrypted with the system keyring on the desktop. They are never synced.
