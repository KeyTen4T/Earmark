#!/usr/bin/env bash
# Makes Earmark's own signing key, once:  tools/build/signing-key.sh
#
# Up to 1.3.53 the APK was signed with React Native's stock debug key, which anyone has. The "lineage" made here is that
# old key vouching for the new one, so phones with an older Earmark accept the update without a reinstall.
#
# Everything lands in ~/.config/earmark-signing (EARMARK_SIGNING for another folder). Without it no update can be made that
# installs over the app, so KEEP A COPY of the folder somewhere safe. It must never enter the repository.
set -euo pipefail
umask 077
dir=${EARMARK_SIGNING:-$HOME/.config/earmark-signing}
root=$(cd "$(dirname "$0")/../.." && pwd)
old=$root/android/app/debug.keystore
[ ! -e "$dir/release.keystore" ] || { echo "There is a key already in $dir; nothing was changed." >&2; exit 1; }
[ -f "$old" ] || { echo "No $old: run npx expo prebuild --platform android first." >&2; exit 1; }
tools=$(ls -d "${ANDROID_HOME:-$HOME/Android/Sdk}"/build-tools/* | sort -V | tail -1)
mkdir -p "$dir"
chmod 700 "$dir"
head -c 32 /dev/urandom | base64 | tr -d '\n=+/' > "$dir/password"
keytool -genkeypair -keystore "$dir/release.keystore" -storetype PKCS12 -alias earmark -keyalg RSA -keysize 4096 -validity 14600 \
  -dname "CN=Earmark" -storepass:file "$dir/password" 2>/dev/null
# The old key may hand over the app's data and the permission the app defines for itself (without that, Android refuses the
# update), and nothing else: an APK signed with it alone can't replace a new one.
"$tools/apksigner" rotate --out "$dir/lineage" \
  --old-signer --ks "$old" --ks-key-alias androiddebugkey --ks-pass pass:android \
  --set-installed-data true --set-shared-uid false --set-permission true --set-rollback false --set-auth false \
  --new-signer --ks "$dir/release.keystore" --ks-key-alias earmark --ks-pass "file:$dir/password"
echo "The key is in $dir. Keep a copy of that folder somewhere safe."
