#!/usr/bin/env bash
# Puts the TorBox key on this server. What you paste isn't shown, and goes nowhere but TorBox and the file.
set -eu
cd "$(dirname "$0")"
read -rsp "Paste your TorBox API key and press Enter (nothing will show): " key; echo
key="$(printf %s "$key" | tr -d '[:space:]')"
[[ "$key" =~ ^[A-Za-z0-9_-]{16,}$ ]] || { echo "That doesn't look like a key. Nothing was changed."; exit 1; }
status="$(printf 'header = "Authorization: Bearer %s"\n' "$key" | curl -s -m 20 -o /dev/null -w '%{http_code}' -K - https://api.torbox.app/v1/api/user/me || true)"
[ "$status" = 200 ] || { echo "TorBox did not accept it (answer: $status). Nothing was changed."; exit 1; }
umask 077
printf '%s\n' "$key" > data/torbox-key.new
mv data/torbox-key.new data/torbox-key
sudo docker compose restart >/dev/null 2>&1
echo "TorBox accepted the key, and it is saved on this server."
