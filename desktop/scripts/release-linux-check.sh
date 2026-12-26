#!/usr/bin/env bash
# The Linux release read back from its own files (out/bundle, `build.mjs shipped --bundle --release`),
# before it is handed over, as the Windows release hand reads OnlyWorlds.exe: in the program inside
# the AppImage and inside the .deb, the release line's public key (release/update.pub) and the real
# feed's address occur, and nothing of a test build or of the machine that built it does; the
# .deb's control fields; SHA256SUMS.txt matches both files. Text to <evidence>/release-linux.txt.
#   release-linux-check.sh <evidence folder>
set -u
OUT="$1"
mkdir -p "$OUT"
HERE="$(cd "$(dirname "$0")" && pwd)"
DESKTOP="$(cd "$HERE/.." && pwd)"
BUNDLE="$DESKTOP/out/bundle"
M="$OUT/release-linux.txt"
: >"$M"
say() { echo "$*" | tee -a "$M"; }
fail=0
check() { if [ "$1" = ok ]; then say "ok: $2"; else say "FAIL: $2"; fail=1; fi; }
IMG="$(ls "$BUNDLE"/OnlyWorlds_*_amd64.AppImage)"
DEB="$(ls "$BUNDLE"/OnlyWorlds_*_amd64.deb)"
KEY="$(tr -d '\r\n' <"$DESKTOP/release/update.pub")"
FEED="https://static.onlyworlds.com/desktop/latest.json"
TMP="$(mktemp -d)"
(cd "$TMP" && "$IMG" --appimage-extract >/dev/null 2>&1)
mkdir -p "$TMP/deb"
dpkg-deb -x "$DEB" "$TMP/deb"
say "the AppImage: $(basename "$IMG"), $(stat -c %s "$IMG") bytes; the .deb: $(basename "$DEB"), $(stat -c %s "$DEB") bytes"
for pair in "AppImage:$TMP/squashfs-root/usr/bin/OnlyWorlds" "deb:$TMP/deb/usr/bin/OnlyWorlds"; do
  name="${pair%%:*}"
  prog="${pair#*:}"
  if [ ! -f "$prog" ]; then check fail "$name: its program at usr/bin/OnlyWorlds"; continue; fi
  say "$name: the program usr/bin/OnlyWorlds, $(stat -c %s "$prog") bytes, sha256 $(sha256sum "$prog" | cut -c1-64)"
  n="$(grep -c -a -F -- "$KEY" "$prog")"
  check "$([ "$n" -ge 1 ] && echo ok || echo fail)" "$name: the release line's public key (release/update.pub) occurs in the program ($n)"
  n="$(grep -c -a -F -- "$FEED" "$prog")"
  check "$([ "$n" -ge 1 ] && echo ok || echo fail)" "$name: the real feed's address ($FEED) occurs in the program ($n)"
  for t in /home/runner desktop-test OnlyWorlds-test keel-staging.onrender.com OW_DESKTOP_TEST_GRANT; do
    n="$(grep -c -a -F -- "$t" "$prog")"
    check "$([ "$n" = 0 ] && echo ok || echo fail)" "$name: no \"$t\" in the program ($n)"
  done
  # the bare word, read and said, never asserted: it can be part of a library's own words
  say "$name: the bare word \"runner\": $(grep -o -a -F -- runner "$prog" | wc -l) times$( [ "$(grep -c -a -F -- runner "$prog")" != 0 ] && echo "; in: $(grep -o -a -E -- '[[:print:]]{0,24}runner[[:print:]]{0,24}' "$prog" | sort -u | head -5 | tr '\n' '|')")"
done
say "the .deb's control fields:"
for f in Package Version Architecture Maintainer Depends Description; do say "  $f: $(dpkg-deb -f "$DEB" "$f")"; done
check "$([ "$(dpkg-deb -f "$DEB" Maintainer)" = OnlyWorlds ] && echo ok || echo fail)" "the .deb's Maintainer is OnlyWorlds"
check "$(dpkg-deb -f "$DEB" Description | head -1 | grep -qx 'Run Atlas as a desktop app, with your worlds saved as plain folders on your computer.' && echo ok || echo fail)" "the .deb's Description is the desktop page's sentence"
say "SHA256SUMS.txt:"
tee -a "$M" <"$BUNDLE/SHA256SUMS.txt"
check "$( (cd "$BUNDLE" && sha256sum -c SHA256SUMS.txt >/dev/null 2>&1) && echo ok || echo fail)" "SHA256SUMS.txt matches both files"
check "$([ "$(wc -l <"$BUNDLE/SHA256SUMS.txt")" = 2 ] && echo ok || echo fail)" "SHA256SUMS.txt holds two lines"
# the sources of the libraries in the AppImage, in a file of their own beside it, at the address the app's list names
VERSION="$(basename "$IMG" | cut -d_ -f2)"
SOURCES="$BUNDLE/OnlyWorlds_${VERSION}_linux-sources.txt"
check "$([ -s "$SOURCES" ] && echo ok || echo fail)" "$(basename "$SOURCES") lies beside the AppImage ($(grep -c '^  https://launchpad.net/ubuntu/+source/' "$SOURCES") sources)"
for p in webkit2gtk gtk+3.0 glib2.0 gstreamer1.0; do
  check "$(grep -q "^  https://launchpad.net/ubuntu/+source/$p/" "$SOURCES" && echo ok || echo fail)" "the sources name $p"
done
check "$(grep -q 'GNU LESSER GENERAL PUBLIC LICENSE' "$SOURCES" && echo ok || echo fail)" "the sources bring the LGPL's text"
exit "$fail"
