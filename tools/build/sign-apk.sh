#!/usr/bin/env bash
# Signs the built APK with Earmark's own key:  tools/build/sign-apk.sh [apk]
#
# The build itself signs with the stock debug key. Android 9 and later get the new key, with the old one vouching for it
# (tools/build/signing-key.sh); Android 7 and 8 know no such change and keep checking the old one.
# Without the key the APK stays as it was: it runs, but does not install over a released Earmark.
set -euo pipefail
dir=${EARMARK_SIGNING:-$HOME/.config/earmark-signing}
root=$(cd "$(dirname "$0")/../.." && pwd)
apk=${1:-$root/android/app/build/outputs/apk/release/app-release.apk}
if [ ! -f "$dir/release.keystore" ]; then
  echo "NOT signed with Earmark's key: none in $dir. This APK won't install over a released Earmark; don't publish it." >&2
  exit 0
fi
tools=$(ls -d "${ANDROID_HOME:-$HOME/Android/Sdk}"/build-tools/* | sort -V | tail -1)
"$tools/apksigner" sign --lineage "$dir/lineage" --rotation-min-sdk-version 28 --v4-signing-enabled false \
  --ks "$root/android/app/debug.keystore" --ks-key-alias androiddebugkey --ks-pass pass:android \
  --next-signer --ks "$dir/release.keystore" --ks-key-alias earmark --ks-pass "file:$dir/password" \
  --out "$apk.signed" "$apk"
want=$(keytool -list -v -keystore "$dir/release.keystore" -storepass:file "$dir/password" 2>/dev/null | sed -n 's/.*SHA256: //p' | head -1 | tr -d ':' | tr 'A-F' 'a-f')
"$tools/apksigner" verify --print-certs --min-sdk-version 28 "$apk.signed" | grep -q "$want" || { rm -f "$apk.signed"; echo "The signature came out wrong; the APK is unchanged." >&2; exit 1; }
mv "$apk.signed" "$apk"
echo "Signed with Earmark's own key: $apk"
