# Earmark

> [!IMPORTANT]
> **Earmark is entirely vibecoded by [Claude](https://claude.com/claude-code), Anthropic's AI.** Claude wrote the app, its tests and this page, and handed some of the fixes to other AI models. A person decides what gets built and tries it out.

A free audiobook player for Android and Linux. Pick the folder your audiobooks are in and press play. You don't need an account.

<p>
  <img src="docs/pictures/library.png" width="32%" alt="The library: a book to continue, books in progress and books on this device">
  <img src="docs/pictures/player.png" width="32%" alt="The player, coloured by the book's cover, with a strip showing the whole book">
  <img src="docs/pictures/discover.png" width="32%" alt="Discover: charts, and places to get audiobooks">
</p>

## Install

Get the latest version from the [Releases page](https://github.com/KeyTen4T/Earmark/releases/latest).

- **Android**: download `Earmark-x.y.z.apk` on the phone and open it. Android asks you to allow installs from your browser the first time.
- **Linux**: install `earmark-desktop_x.y.z_amd64.deb`, or make `Earmark-x.y.z.AppImage` executable and run it.
- **Android TV**: the same `.apk`. Books can't be picked from the TV itself yet, so there it needs a [debrid service](docs/DEBRID.md).
- **Linux phones** (experimental): [which file to take](docs/DEVELOPING.md#linux-desktop).

Then tap **Add audiobooks** and pick a folder. Each folder with audio in it becomes a book. Your files stay where they are and are only read, never moved or deleted. MP3, M4A, M4B, AAC, OGG, Opus, FLAC and WAV play, as long as they have no copy protection.

No audiobooks yet? **Discover** has charts and reviews, and links to shops that sell books as files. [LibriVox](https://librivox.org) has thousands for free.

Earmark checks for a new version once a day and offers it.

## What it does

- **Keeps your place.** It is saved every few seconds. After a pause it goes back a little, further after a longer one, and after a jump you can go straight back.
- **Knows you fall asleep.** The sleep timer fades out, and helps you find your place the next day.
- **Shows the whole book**, not just the chapter: a strip of all chapters, real chapter names where they can be found, and speeds from 0.75× to 3×.
- **Keeps your shelves.** In progress, Want to listen and Finished, with dates and your own ratings.
- **Saves moments.** Clip what you're hearing, with a note, and find it again later.
- **Counts, if you like that.** Listening time, streaks, a weekly goal and a year in review.
- **Looks good.** Five themes, and colours from the cover.

![Earmark on a Linux desktop, with the chapters beside the player](docs/pictures/desktop.png)

## Extras

All optional, all off until you set them up in Settings.

- **Sync** between your phone and computer, through a GitHub account of your own. [How it works](docs/SYNC.md)
- **Hardcover**: keeps your [Hardcover](https://hardcover.app) reading status, progress and rating up to date.
- **AI**, with your own free Gemini or Groq key: ask about the book, get a recap or take a quiz. Answers come only from the part you've heard. Using it sends short parts of the book's text to that service, and most of it needs a read-along.
- **Backups**: a file every day, in a folder you pick. Your keys are never in it.
- **Debrid services**: stream the audiobooks in your own TorBox account, and read along with the text. [Set-up](docs/DEBRID.md)
- **Read-along server** (experimental): run it on an always-on computer of your own (a free Oracle Cloud server will do), and it matches a TorBox audiobook to its EPUB, so you can follow the text on your phone while you listen. [How it works](docs/READALONG-SERVER.md)
- **Kindle** (experimental): share one place between listening and reading on a jailbroken Kindle. [Set-up](KINDLE.md)

## Privacy

Earmark has no server of its own and doesn't track you. Your books, places and ratings stay on your device unless you turn on sync. To find covers, details, ratings and chapters it sends a book's title and author to public services: Apple, [Open Library](https://openlibrary.org), Audible's catalogue and [Audnexus](https://audnex.us). Keys you enter are kept in the system's encrypted storage and are never synced.

## Building it yourself

See [docs/DEVELOPING.md](docs/DEVELOPING.md).
