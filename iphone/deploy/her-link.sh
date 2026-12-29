#!/usr/bin/env bash
# Shows the private link and the code for the app:  her-link.sh books.example.org
#   her-link.sh books.example.org new    makes new ones first, so the old ones stop working
set -eu
cd "$(dirname "$0")"
[ -n "${1:-}" ] || { echo "Which address? For example: $0 books.example.org"; exit 1; }
if [ "${2:-}" = new ]; then rm -f data/link data/code; sudo docker compose restart >/dev/null 2>&1; sleep 3; fi
echo "Link: https://$1/in/$(cat data/link)"
if [ -f data/code ]; then echo "Code: $(cat data/code)"; else echo "Code: made once your TorBox key is on the server (torbox-key.sh)"; fi
