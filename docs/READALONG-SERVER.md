# The read-along server (optional, experimental)

A read-along shows the book's text beside the audio and highlights the paragraph being read. To make one, a computer has to listen to the audiobook and find what it hears in the book's EPUB. A phone can't do that itself.

You can do it on your own Linux computer with the [read-along tool](../tools/readalong/README.md), which the desktop app starts for you. Or you can run this server on a computer that is always on:

- **Start a read-along from your phone.** Your own computer can stay off. A whole book took about 20 minutes in a test on two processor cores, and you can begin reading before it is finished.
- **It reaches all your devices** through [sync](SYNC.md).
- **Send to Kindle.** It can hand a book's EPUB to a [Kindle with KOReader](../KINDLE.md).

There is no public server to sign up for: you run your own. Without one, everything else in Earmark works the same.

## What it needs

- A computer that is always on, at home or rented, with [Docker](https://docs.docker.com/engine/install/). The server is limited to two processor cores and 3 GB of memory, and needs 1 to 2 GB of free disk space while it works on a book.
- A **TorBox** account. The server fetches the audiobook from there, so it can't make read-alongs for books that are only on your device, or with another debrid service.
- An **EPUB server or source** in Earmark, to find the book's text (Settings → Show advanced settings → EPUB servers).
- An `https://` address, if you want to reach it away from home or send books to a Kindle. On your home network plain `http://` works too.
- For sync, a GitHub token with only the `gist` scope.

## Set up

1. On that computer, follow the [server's own instructions](../tools/readalong/server/README.md). You make up a long secret token there, which only your devices use.
2. In Earmark, go to Settings → Show advanced settings → **Read-along server**. Enter the address, ending in `/readalong`, and the token. **Test** tells you whether it works. Do this on each device you want to start read-alongs from.
3. Open a book from your TorBox account and tap **Read** in the player. Earmark finds the EPUB, asks you to confirm it, and the server does the rest.

## What it knows

It holds your TorBox key and GitHub token in a file only that computer's administrator can read. Your devices send it which book it is and the book's text. The audio is deleted after each book, and an EPUB for a Kindle once it is collected, or after a week. The speech recognition runs on the server itself, so no audio goes to an AI service.
