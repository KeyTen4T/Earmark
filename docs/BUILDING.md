# Earmark: testing by hand, building and releasing

Moved out of `CLAUDE.md` on 27 Dec 2026. Read the part you need before testing in the app, building or releasing.

## Testing without touching real accounts

- **App in a browser**: `npx expo export --platform web --output-dir <tmp>`, add a `<script>` before the bundle
  in `index.html` that sets `localStorage['secret:torbox_api_key']` to a dummy value and replaces `fetch` for
  `api.torbox.app` (`/torrents/mylist` returns fake torrents with `files`, `/torrents/requestdl` a local MP3,
  everything else an error), and serve it on localhost with a server that supports Range requests
  (`python3 -m http.server` does not).
- **Electron**: never `--ozone-platform=headless`: it crashes, and the crash dumps bog the computer down. Run
  one copy at a time in a minimised `Xephyr`, under `prlimit --core=1`, with a throwaway `--user-data-dir` and
  `--remote-debugging-port=0`. Windows popping up on the user's screen bother them.
- **Emulator** (`earmark-phone`): the app on it is signed in to the user's own sync. Start it with `-read-only` and uninstall that app before opening it, then install a fresh one.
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
- A build for the owner's own devices, with the sources in `private/*.json` added to theirs once: `tools/build/personal.sh npm run apk:local` (or `desktop:dist`). Never publish
  it, and build the public one afterwards from a clean tree. A device needs it only once, but before it updates past 1.3.61, or it loses the source that used to be built in.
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
`earmark-desktop_X.Y.Z_amd64.deb`): the desktop updater looks for them. Afterwards update "Now" in `CLAUDE.md` (one line), and add
the release to `docs/STATUS.md` (the index, and what is not yet seen) and `docs/HISTORY.md`.
