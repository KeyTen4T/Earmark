# Kindle with KOReader (experimental)

Stop listening in Earmark, open the book on a jailbroken Kindle, and it is at the same paragraph. Read on there, and the audiobook continues from that page.

It has been tried in KOReader 2026.07.1 on a Linux computer, with real books and a made-up GitHub account, not yet on a real Kindle. In 31 of 33 EPUBs every paragraph was found; the other two are badly made files, where the Kindle stays put at a place it can't be sure of.

## What it needs

- A jailbroken Kindle (or another e-reader) with [KOReader](https://koreader.rocks). Kindle's own reader can't do this.
- **Sync** connected in Earmark (Settings → Sync).
- A finished **read-along** for the book, and **the same EPUB** it was made from on the Kindle, without DRM. It is the one in your debrid account. Another edition is recognised as different and left alone.

## Set up

1. In Earmark: Settings → Show advanced settings → Kindle with KOReader → **Turn on**. Do this on every device you listen on.
2. At [github.com/settings/tokens](https://github.com/settings/tokens), signed in to the account Earmark syncs with, make a second classic token with only the `gist` scope. A Kindle can't store it safely, and with a token of its own you can cancel it without disturbing Earmark. Anyone who gets it can read and change all your gists, Earmark's sync included.
3. Connect the Kindle by USB. Copy the folder `tools/koreader/earmark.koplugin` into `koreader/plugins/`.
4. Put the token, and nothing else, in a file named `koreader/settings/earmark-token.txt`. (Or type it in KOReader: Tools → Earmark → Add a GitHub token.)
5. Eject the Kindle, restart KOReader and turn on Wi-Fi.

## Use

- Listen for a moment and pause. Then open the book on the Kindle: it finds out by itself which book it is, and goes to your place. KOReader's "Go back" returns to the page you were on.
- Your page is sent when you close the book or the Kindle goes to sleep with Wi-Fi on. Without a connection it is kept until there is one.
- If you both listened and read since the last sync, the Kindle asks which place to keep.
- Tools → Earmark → **Sync this book now** does it at once, and says what is wrong if something is.

## What is stored where

Earmark and the Kindle share one secret gist with two small files. It holds titles and places in the book, and no text of the book. Anyone with the gist's link can read it.
