# Kindle with KOReader (experimental)

Stop listening in Earmark, open the book on a jailbroken Kindle, and it is at the same paragraph. Read on there, and the audiobook continues from that page.

It has been tried in KOReader 2026.07.1 on a Linux computer, with real books and a made-up GitHub account, and works on one real Kindle (11th generation, KOReader 2026.07.2). In 31 of 33 EPUBs every paragraph was found; the other two are badly made files, where the Kindle stays put at a place it can't be sure of.

## What it needs

- A jailbroken Kindle (or another e-reader) with [KOReader](https://koreader.rocks). Kindle's own reader can't do this.
- **Sync** connected in Earmark (Settings → Sync).
- A finished **read-along** for the book, and an EPUB of **the same edition** on the Kindle, without DRM. The one it was made from, in your debrid account, always fits. Another copy of that edition does too when only the numbering of its paragraphs differs a little. Another edition, such as the American one for a British audiobook, is recognised as different and left alone.

## Set up

1. In Earmark: Settings → Show advanced settings → Kindle with KOReader → **Turn on**. Do this on every device you listen on.
2. At [github.com/settings/tokens](https://github.com/settings/tokens), signed in to the account Earmark syncs with, make a second classic token with only the `gist` scope. A Kindle can't store it safely, and with a token of its own you can cancel it without disturbing Earmark. Anyone who gets it can read and change all your gists, Earmark's sync included.
3. Connect the Kindle by USB. Copy the folder `tools/koreader/earmark.koplugin` into `koreader/plugins/`.
4. Put the token, and nothing else, in a file named `koreader/settings/earmark-token.txt`. (Or type it in KOReader: Tools → Earmark → Add a GitHub token.)
5. Eject the Kindle, restart KOReader and turn on Wi-Fi.

To update the plugin later, copy the folder over the old one and restart KOReader. The token stays.

## Use

- Listen for a moment and pause. Then open the book on the Kindle: it finds out by itself which book it is, and goes to your place. KOReader's "Go back" returns to the page you were on.
- Leave the book open and listen on: when the Kindle wakes up with Wi-Fi on, it goes to your new place, usually within half a minute.
- Your page is sent by itself while you read, 15 seconds after you turn one and then at most every two minutes, and when you close the book or the Kindle goes to sleep. Without a connection it is kept until there is one, also when you have closed the book by then: it goes once KOReader is open with Wi-Fi on, usually within a minute. The Kindle never turns Wi-Fi on for this.
- If you both listened and read since the last sync, the Kindle asks which place to keep.
- You should rarely need it, but Tools → Earmark → **Sync this book now** does it at once, and says what is wrong if something is.

## Getting the book onto the Kindle

With your own [read-along server](docs/READALONG-SERVER.md) (version 1.2.0 or later, on https) Earmark can put the right EPUB on the Kindle. This needs Earmark 1.3.61 or later, and `earmark.koplugin` copied to the Kindle again.

1. In Earmark, hold a book and choose **Send to Kindle**. The server fetches the EPUB its read-along was made from out of TorBox. A book without a read-along has its EPUB picked by name, and Earmark asks first whether it is the right one.
2. Open KOReader with Wi-Fi on. The book downloads by itself, next to your other books (in KOReader's home folder), and a line on the screen says so. If KOReader was open already, that takes up to a minute in the file list and up to five with a book open.
3. When the Kindle has all of it, the server deletes its copy. A book nobody collects is deleted after a week.

A download that breaks off is tried three times; Tools → Earmark → **Get books from Earmark** looks at once, and tries again. The Kindle never gets your TorBox key or the server's token, only a code for that one book.

## Underlining along with the audio

While a book plays in Earmark, on a phone or a computer, the Kindle can underline the paragraph being read out and turn the pages. This needs Earmark 1.3.61 or later, and `earmark.koplugin` copied to the Kindle again.

1. On the Kindle, with the book open and Wi-Fi on: Tools → Earmark → **Follow the audiobook**.
2. Play the book in Earmark. The Kindle joins in within about ten seconds, and hears of a pause or a skip about three seconds after it.

- Turn a page yourself and it stays there; turn back to where the reading is, or pause and play, and the pages go along again.
- Wi-Fi and the screen stay on while it plays, which costs battery. Ten minutes after the last playing it asks less often, and the Kindle may go to sleep. Turn it off in the same menu.
- Phone and Kindle both compare their clocks with GitHub's, so it doesn't matter when one is some seconds off. On a computer, Earmark trusts the computer's clock.

## What is stored where

Earmark and the Kindle share one secret gist with four small files. It holds titles, places in the book, when each paragraph is read out, and for a book on its way to the Kindle its address on your server and the code for it, and no text of the book. Anyone with the gist's link can read it, and could download a book that is still waiting.
