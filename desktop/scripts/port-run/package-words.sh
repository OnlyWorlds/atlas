#!/usr/bin/env bash
# The words a package shows a person, read from the run files the bundle job built (out/bundle):
#   Linux: the .deb's control file (Description, its long text, Maintainer) and its menu entry's
#          Comment, and the AppImage's own menu entry (unpacked by its runtime's --appimage-extract)
#   macOS: every string of the .app's Info.plist
# Text only, to <evidence>/package-words.txt. A read: it exits 0 whatever it finds.
#   package-words.sh <evidence folder>
set -u
OUT="$1"
mkdir -p "$OUT"
HERE="$(cd "$(dirname "$0")" && pwd)"
BUNDLE="$(cd "$HERE/../../out/bundle" && pwd)"
M="$OUT/package-words.txt"
: >"$M"
say() { echo "$*" | tee -a "$M"; }
TMP="$(mktemp -d)"
if [ "$(uname)" = Linux ]; then
  DEB="$(ls "$BUNDLE"/OnlyWorlds_*_amd64.deb)"
  IMG="$(ls "$BUNDLE"/OnlyWorlds_*_amd64.AppImage)"
  say "== the .deb ($(basename "$DEB")): control fields"
  for f in Package Maintainer Description; do say "$f: $(dpkg-deb -f "$DEB" "$f")"; done
  say "== the .deb's menu entry"
  dpkg-deb --fsys-tarfile "$DEB" | tar -xO --wildcards '*.desktop' | tee -a "$M"
  say "== the AppImage's menu entry ($(basename "$IMG"))"
  (cd "$TMP" && "$IMG" --appimage-extract >/dev/null 2>&1)
  for d in "$TMP"/squashfs-root/*.desktop; do [ -f "$d" ] && { say "-- $(basename "$d")"; tee -a "$M" <"$d"; }; done
  say "== the sources of the AppImage's libraries (the file whole, beside this one)"
  cp "$BUNDLE"/OnlyWorlds_*_linux-sources.txt "$OUT/" && ls -l "$OUT"/OnlyWorlds_*_linux-sources.txt | tee -a "$M"
else
  ZIP="$(ls "$BUNDLE"/OnlyWorlds_*_aarch64.app.zip)"
  ditto -x -k "$ZIP" "$TMP"
  say "== the .app's Info.plist ($(basename "$ZIP")), every key"
  plutil -convert json -o - "$TMP/OnlyWorlds.app/Contents/Info.plist" | tee -a "$M"
  echo | tee -a "$M"
fi
say "== the internal wording anywhere above: $(grep -c 'rung one' "$M") lines"
exit 0
