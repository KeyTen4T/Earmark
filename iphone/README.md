# Earmark on an iPhone, without an Apple Developer account

A trial. It is the app's web build with a thin shell around it, opened in Safari and added to the Home Screen.
The app's own code changed in one place, for two people on one TorBox account (below).

- `shell.js`: what Safari needs. Copies picked audio files into the phone's storage (IndexedDB), hands expo-audio the same
  audio element for every file, turns the end of a looping file into "finished", renews the lock-screen buttons, opens menus by holding.
- `server.mjs`: serves the site, passes on requests to Audible's catalogue, which refuses browsers, and passes on the sound of TorBox books. It logs no requests.
- `shared-account.mjs`: a second person's library on the owner's TorBox account.
- The launch page: `EARMARK_GREETING="Hello" npm run iphone:build` opens the app on an e-reader's page with those words and a heart, and starts it in Paper.
- `sw.js`: keeps the app itself for use without a connection.
- `build.mjs`, `check.mjs`: `npm run iphone:build`, `npm run test:iphone`.

Every phone keeps its own places and books from files. Nothing of anyone's is built in: never build it from a tree with personal sources.

## One TorBox account, two libraries

The owner's TorBox key is only on the server. The other person enters a code when the app first opens, and
the server answers in TorBox's place: only their own books, and adding, playing and removing those. Nothing else of the account is reachable.

- Whose book is whose: `library.json` on the server, and a label in the TorBox account. `earmarkother` is only the other
  person's, `earmarkshared` is in both libraries. The owner's app leaves out the first (`src/debrid/index.ts`).
- Someone who adds a book the other has gets the same copy. Removing takes it out of one's own library; it leaves TorBox when neither has it.
- An owner's app from before this change shows the other's books, and removes them for good.
- TorBox puts the account's key in every link to a file. So the phone gets an address on this server instead (`/stream/…`, for one file, 12 hours),
  and the sound goes through the server: it has to be up while a TorBox book plays, and its traffic counts. A new `code` ends the old addresses.
- TorBox's terms (28 November 2026, section 5) forbid sharing an account or key without written permission.

The server runs with Node 22 and nothing else: `node server.mjs <site> 8793 0.0.0.0 <data folder>`. The data folder has to hold `torbox-key`,
put there by the owner; the server makes `code` and `library.json`. Keep the folder: without `library.json` the other's library is empty.

### One code sets everything up

The app asks for the code before anything else. It connects TorBox and brings what is in the data folder's `setup.json`: the file Earmark saves
under Settings, Backup, "Share my setup" (sources and EPUB servers, never a key). A new file reaches the phone at its next start; each source is
handed over once, so one removed on the phone stays away. The server asks those sites itself (`setup.mjs`), as they turn a web page away, and no others.

### Who can open it

Every address answers "Not found" without the private link, `https://<address>/in/<secret>` (secret in the data folder's `link`). The link leaves
a cookie, and the Home Screen icon opens the link again. The app and TorBox need the code as well. Someone with both could use the library, but not
see the TorBox key or the owner's books. `deploy/` has the Docker setup beside Nginx Proxy Manager, `torbox-key.sh` (enter the key) and
`her-link.sh` (show the link and code, or make new ones). The address itself is `nginx.conf` (no access log, as the link is in an address), with
its own certificate, which `renew-cert.sh` renews from a weekly cron job.

## Only to be seen on a real iPhone

1. Does a book play on for an hour with the phone locked?
2. Does the next file start by itself while locked? (WebKit bug 261858; `shell.js` works around it.)
3. Do play, pause and skip work on the lock screen and with headphones, also after ten minutes of pause?
4. Does a call or another app's sound pause the book, and can it go on after?
5. Are the books and the place still there after a week, and after a restart of the phone?

## Limits

- TorBox books stream; they can't be downloaded. Only books picked from the Files app play without a connection.
- Keys are kept in the browser's storage, not in the iPhone's keychain. The page allows no scripts but its own. The code can be replaced by deleting `code` and restarting.
- Sources that refuse browsers don't work here. TorBox is the only debrid service.
- Read-alongs, EPUBs from TorBox and web downloads are not offered to the second person.
- Safari and the Home Screen app store things separately: install first, then add books. A private tab can't keep files.
- The app text "Your files stay where they are" is not the whole story here: Earmark plays its own copy.
- Putting it on a server needs https. The proxy in front must not log request headers (the code is in one).
