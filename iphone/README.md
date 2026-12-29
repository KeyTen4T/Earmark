# Earmark on an iPhone, without an Apple Developer account

A trial. It is the app's web build with a thin shell around it, opened in Safari and added to the Home Screen.
The app's own code (`src/`) is unchanged; Android and the desktop are not affected.

- `shell.js`: what Safari needs. Copies picked audio files into the phone's storage (IndexedDB), hands expo-audio the same
  audio element for every file, turns the end of a looping file into "finished", renews the lock-screen buttons, opens menus by holding.
- `server.mjs`: serves the site and passes on requests to TorBox and Audible's catalogue, which refuse browsers. It stores and logs nothing.
- `sw.js`: keeps the app itself for use without a connection.
- `build.mjs`, `check.mjs`: `npm run iphone:build`, `npm run test:iphone`.

Every phone keeps its own library, places and keys. Nothing of anyone's is built in: never build it from a tree with personal sources.

## Only to be seen on a real iPhone

1. Does a book play on for an hour with the phone locked?
2. Does the next file start by itself while locked? (WebKit bug 261858; `shell.js` works around it.)
3. Do play, pause and skip work on the lock screen and with headphones, also after ten minutes of pause?
4. Does a call or another app's sound pause the book, and can it go on after?
5. Are the books and the place still there after a week, and after a restart of the phone?

## Limits

- TorBox books stream; they can't be downloaded. Only books picked from the Files app play without a connection.
- Keys are kept in the browser's storage, not in the iPhone's keychain. The page allows no scripts but its own.
- Sources other than LibriVox mostly refuse browsers. TorBox is the only debrid service the server passes on.
- Safari and the Home Screen app store things separately: install first, then add books. A private tab can't keep files.
- The app text "Your files stay where they are" is not the whole story here: Earmark plays its own copy.
- Putting it on a server needs https. The proxy in front must not log request headers (the TorBox key is in one).
