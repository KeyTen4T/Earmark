# The read-along server (optional, experimental)

A read-along shows the book's text beside the audio and highlights the paragraph being read. To make one, a computer has to listen to the audiobook and find what it hears in the book's EPUB. A phone can't do that itself.

You can do it on your own Linux computer with the [read-along tool](../tools/readalong/README.md), which the desktop app starts for you. Or you can run this server on a computer that is always on:

- **Start a read-along from your phone.** Your own computer can stay off. A whole book took about 20 minutes in a test on two processor cores, and you can begin reading before it is finished.
- **It reaches all your devices** through [sync](SYNC.md).
- **Send to Kindle.** It can hand a book's EPUB to a [Kindle with KOReader](../KINDLE.md).

There is no public server to sign up for: you run your own. Without one, everything else in Earmark works the same.

## What it needs

- A computer that is always on, at home or in the cloud, with [Docker](https://docs.docker.com/engine/install/). The server is limited to two processor cores and 3 GB of memory, and needs 1 to 2 GB of free disk space while it works on a book.
- A **TorBox** account. The server fetches the audiobook from there, so it can't make read-alongs for books that are only on your device, or with another debrid service.
- An **EPUB server or source** in Earmark, to find the book's text (Settings → Show advanced settings → EPUB servers).
- An `https://` address, if you want to reach it away from home or send books to a Kindle. On your home network plain `http://` works too.
- For sync, a GitHub token with only the `gist` scope.

## Recommended: a free Oracle Cloud server

This is how Earmark's own maker runs it: an Ampere (ARM) server at [Oracle Cloud](https://www.oracle.com/cloud/free/), with Docker, [Nginx Proxy Manager](https://nginxproxymanager.com) for `https://`, and a free name from [DuckDNS](https://www.duckdns.org).

Oracle's [Always Free limits](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm) (looked up in December 2026) are 2 processor cores, 12 GB of memory and 200 GB of disk for Ampere servers, which is enough. Older guides say 4 cores and 24 GB; that is no longer free. Good to know before you start:

- Signing up takes a credit or debit card, to check who you are.
- "Out of host capacity" means there are no free servers left in your region at that moment. Try again later.
- Oracle may take back a free server that is idle for a week, and one that only makes read-alongs can count as idle. Read-alongs that are already in your sync stay.

1. Create a server (Compute → Instances) with the shape **VM.Standard.A1.Flex**, at most 2 OCPUs and 12 GB, and Ubuntu or Oracle Linux. Save the SSH key it offers.
2. In the server's network (its security list), allow incoming TCP ports **80** and **443**, from anywhere. Do the same in the system's own firewall if they stay closed. Open nothing else; port 22 for SSH is already open.
3. At DuckDNS, make a name and point it at the server's public IP address.
4. Install Docker on the server. In a folder named `nginx-proxy-manager`, save this as `docker-compose.yml` and run `sudo docker compose up -d`. The folder's name matters: the read-along server looks for that network.

   ```yaml
   services:
     app:
       image: jc21/nginx-proxy-manager:latest
       restart: unless-stopped
       ports:
         - "80:80"
         - "443:443"
         - "127.0.0.1:81:81"   # its settings page, not for the internet
       volumes:
         - ./data:/data
         - ./letsencrypt:/etc/letsencrypt
   ```

5. Reach its settings page through SSH: run `ssh -L 8181:127.0.0.1:81 <user>@<server>` on your computer, open `http://localhost:8181` there, and make your login.
6. Go on with **Set up** below. The server's own instructions say what to fill in for the proxy, with your DuckDNS name as the domain.

## Set up

1. On that computer, follow the [server's own instructions](../tools/readalong/server/README.md). You make up a long secret token there, which only your devices use.
2. In Earmark, go to Settings → Show advanced settings → **Read-along server**. Enter the address, ending in `/readalong`, and the token. **Test** tells you whether it works. Do this on each device you want to start read-alongs from.
3. Open a book from your TorBox account and tap **Read** in the player. Earmark finds the EPUB, asks you to confirm it, and the server does the rest.

## What it knows

It holds your TorBox key and GitHub token in a file only that computer's administrator can read. Your devices send it which book it is and the book's text. The audio is deleted after each book, and an EPUB for a Kindle once it is collected, or after a week. The speech recognition runs on the server itself, so no audio goes to an AI service.
