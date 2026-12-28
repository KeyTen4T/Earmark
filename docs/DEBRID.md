# Using Earmark with a debrid account

Optional: Earmark plays the audiobooks on your device without any of this. With a TorBox account (or Real-Debrid, AllDebrid, Premiumize or Debrid-Link) it can also stream the audiobooks in that account. Only add books you have the right to.

Earmark is made and used with TorBox. The other four were written from the services' documentation and have not been tried with real accounts. With them there are no narrator previews, no check for seeders before a torrent is added, no EPUBs by direct download, and read-alongs can't be built; only Premiumize still says what it has cached. This page says TorBox throughout; the app names the service you picked.

## Set it up

1. **Sign in.** Under Settings → Connect a debrid service, pick your service and paste its API key. For TorBox you'll find it at torbox.app → Settings → API; the app says where for the others. Every audiobook already in your TorBox account appears in the Library.
2. **Find a book.** Open **Discover** → **My sources** and search. Only LibriVox comes with the app; others you add yourself under Settings → Sources ([format](../SCRAPERS.md)). Results marked **INSTANT** are already cached on TorBox and play straight away; others have to download to TorBox first, and the app warns you if nobody is seeding one. Tap a result to add it to your account.
3. **Listen.** Tap a book in the Library. Playback continues in the background with lock-screen controls, and your position is saved as you go.

What changes in the app:

- **Library**: every torrent in TorBox that contains audio, on three shelves (In progress, Want to listen, Finished) under a "Continue listening" card. A book moves along by itself as you start and finish it, and books saved in Discover wait under Want to listen. Tap a shelf's name to open it. One line shows what TorBox is still preparing. Long-press a book (right-click on desktop) to edit its details, mark it finished, hide it, restart it or remove it from TorBox.
- **Discover**: browse a catalogue with ratings and reviews, or search all enabled sources in parallel. Results show the narrator where the source gives one, a **FULL CAST** mark for dramatised recordings, and **INSTANT** when TorBox already has them cached. One tap sends a result to TorBox. Cover and author are remembered for your library.
- **Offline listening** (Android): download a book to the phone from its ⋯ menu. The files are in `Android/media/app.earmark.audiobooks`, where other apps and a computer can open them too. Uninstalling Earmark deletes that folder.

## Read-along (experimental)

<img src="pictures/read-along.png" width="300" alt="The text of Moby-Dick with the paragraph being read highlighted">

The book's text beside the audio, with the current paragraph highlighted; tap a paragraph to jump there. This needs one or more EPUB servers (Settings → Advanced → EPUB servers; all that are on are searched at once; `scrapers/ebooks-*.json` search Knaben, TorrentCSV and Project Gutenberg directly) and something to build the read-along: the desktop tool in [`tools/readalong/`](../tools/readalong/README.md), or your own [read-along server](READALONG-SERVER.md). An EPUB can be a torrent or a file on a site; the app says when it is a direct download, which TorBox then fetches. It is experimental.

## Sharing one TorBox account

Several people can use the same TorBox key, each on their own device. Keep in mind:

- The Library is the account's list of audiobooks, so everyone sees every book anyone adds.
- **Remove from TorBox** removes the book for everyone. To tidy your own view, hide a book instead.
- Listening progress, ratings and settings stay on each device. Don't share a sync token between people: synced devices overwrite each other's progress.
- Check TorBox's own terms and limits before sharing an account.

## Good to know

- TorBox stream links expire. Earmark requests a fresh link for each chapter, and again when you resume after a long pause.
