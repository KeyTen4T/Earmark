#!/usr/bin/env bash
# Packs an unpacked desktop build as one Flatpak file, for Linux phones (postmarketOS, Mobian, Fedora…).
#   tools/build/flatpak.sh aarch64 desktop/dist/linux-arm64-unpacked Earmark-1.2.3-arm64.flatpak
# Needs only flatpak. The base (zypak, which lets Chromium's sandbox work inside Flatpak's) comes from Flathub.
set -euo pipefail
arch=$1; from=$(realpath "$2"); out=$(realpath -m "$3"); here=$(cd "$(dirname "$0")/../.." && pwd)
id=app.earmark.audiobooks; branch=25.08; base=org.electronjs.Electron2.BaseApp
work=$(mktemp -d); trap 'rm -rf "$work"' EXIT
flatpak --user remote-add --if-not-exists flathub https://dl.flathub.org/repo/flathub.flatpakrepo
flatpak --user install -y --noninteractive --no-related --no-deps --arch="$arch" flathub "$base//$branch" >/dev/null

runtime=org.freedesktop.Platform
flatpak info --arch="$arch" "$runtime//$branch" >/dev/null 2>&1 ||
  flatpak --user install -y --noninteractive --no-related --arch="$arch" flathub "$runtime//$branch" >/dev/null

# Nothing is compiled, so the runtime stands in for the much larger SDK.
flatpak build-init --arch="$arch" --base=$base --base-version=$branch "$work/app" $id $runtime $runtime $branch
files=$work/app/files
mkdir -p "$files/earmark" "$files/bin" "$files/share/applications" "$files/share/icons/hicolor/512x512/apps" "$files/share/metainfo"
cp -a "$from/." "$files/earmark/"
rm -f "$files/earmark/chrome-sandbox" # zypak does its work here
cat > "$files/bin/earmark" <<'RUN'
#!/bin/sh
# The folder is shared by every start of the app, so a second one finds the first.
export TMPDIR="$XDG_RUNTIME_DIR/app/$FLATPAK_ID"
# The switches bring up a phone's on-screen keyboard.
exec zypak-wrapper /app/earmark/earmark-desktop --enable-wayland-ime --wayland-text-input-version=3 "$@"
RUN
chmod 755 "$files/bin/earmark"
install -m644 "$here/desktop/icon.png" "$files/share/icons/hicolor/512x512/apps/$id.png"
cat > "$files/share/applications/$id.desktop" <<DESK
[Desktop Entry]
Name=Earmark
Comment=Audiobook player for debrid services
Exec=earmark
Icon=$id
Type=Application
Categories=AudioVideo;Audio;Player;
StartupWMClass=$id
X-Purism-FormFactor=Workstation;Mobile;
DESK
cat > "$files/share/metainfo/$id.metainfo.xml" <<META
<?xml version="1.0" encoding="UTF-8"?>
<component type="desktop-application">
  <id>$id</id>
  <name>Earmark</name>
  <summary>Audiobook player for debrid services</summary>
  <metadata_license>CC0-1.0</metadata_license>
  <launchable type="desktop-id">$id.desktop</launchable>
  <description><p>Streams and downloads audiobooks from your own debrid account.</p></description>
  <recommends><control>touch</control><control>keyboard</control><control>pointing</control></recommends>
  <requires><display_length compare="ge">320</display_length></requires>
</component>
META
# Network, sound, a window, the keyring, the lock screen's play button, staying awake while playing, and daily backups.
flatpak build-finish "$work/app" --command=earmark --share=network --share=ipc --socket=wayland --socket=fallback-x11 \
  --socket=pulseaudio --device=dri --talk-name=org.freedesktop.secrets --own-name='org.mpris.MediaPlayer2.chromium.*' \
  --talk-name=org.gnome.SessionManager --talk-name=org.freedesktop.PowerManagement --talk-name=org.freedesktop.ScreenSaver \
  --filesystem=xdg-documents
flatpak build-export --arch="$arch" "$work/repo" "$work/app" stable >/dev/null
rm -f "$out"
flatpak build-bundle --arch="$arch" --runtime-repo=https://dl.flathub.org/repo/flathub.flatpakrepo "$work/repo" "$out" $id stable
ls -la "$out"
