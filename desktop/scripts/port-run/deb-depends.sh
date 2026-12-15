#!/usr/bin/env bash
# The shipped .deb read (the bundle job, beside the AppImage from the same build): its control file,
# its size beside the AppImage's, and whether a stock Ubuntu 22.04 and 24.04 install it from their
# own archives: each in a fresh container of the official image (docker), `apt-get install
# ./the.deb` as a person would, then the program's libraries all found. Text only to the evidence.
#   deb-depends.sh <evidence folder>
set -u
OUT="$1"
mkdir -p "$OUT"
HERE="$(cd "$(dirname "$0")" && pwd)"
BUNDLE="$(cd "$HERE/../../out/bundle" && pwd)"
DEB="$(ls "$BUNDLE"/OnlyWorlds_*_amd64.deb)"
IMG="$(ls "$BUNDLE"/OnlyWorlds_*_amd64.AppImage)"
M="$OUT/deb.txt"
: >"$M"
say() { echo "$*" | tee -a "$M"; }
say "the .deb: $(basename "$DEB"), $(stat -c %s "$DEB") bytes; the AppImage beside it: $(basename "$IMG"), $(stat -c %s "$IMG") bytes"
say "its control file (dpkg-deb -I):"
dpkg-deb -I "$DEB" | tee -a "$M"
say "its files (dpkg-deb -c):"
dpkg-deb -c "$DEB" | tee -a "$M"
PKG="$(dpkg-deb -f "$DEB" Package)"
BIN="$(dpkg-deb -c "$DEB" | awk '{print $6}' | grep '^\./usr/bin/' | head -1 | sed 's/^\.//')"
fail=0
for image in ubuntu:22.04 ubuntu:24.04; do
  log="$OUT/deb-install-${image/:/-}.log"
  docker run --rm -v "$DEB:/tmp/the.deb:ro" -e PKG="$PKG" -e BIN="$BIN" "$image" bash -c '
    export DEBIAN_FRONTEND=noninteractive
    apt-get update -qq >/dev/null
    cp /tmp/the.deb /root/the.deb
    apt-get install -y /root/the.deb >/root/apt.log 2>&1; code=$?
    cat /root/apt.log
    echo "== install exit $code"
    echo "== dpkg: $(dpkg-query -W -f="\${Status} \${Version}" "$PKG" 2>&1)"
    echo "== packages set up: $(grep -c "^Setting up" /root/apt.log)"
    for p in gstreamer1.0-plugins-base gstreamer1.0-plugins-good; do echo "== $p: $(dpkg-query -W -f="\${Status}" "$p" 2>/dev/null || echo not installed) (not named by the .deb)"; done
    echo "== the web view package asks: $(apt-cache show libwebkit2gtk-4.1-0 | grep -E "^(Recommends|Suggests):" | head -2 | tr "\n" " ")"
    echo "== the web view package ($(apt-cache show libwebkit2gtk-4.1-0 | grep -m1 "^Version:")) depends on, of GStreamer: $(apt-cache show libwebkit2gtk-4.1-0 | grep -m1 "^Depends:" | tr "," "\n" | grep -i gstreamer | sed "s/^ *//" | tr "\n" "," | sed "s/,\$//")"
    echo "== libraries not found: $(ldd "$BIN" 2>&1 | grep -c "not found")"
    ldd "$BIN" | grep "not found"
    [ "$code" = 0 ] && [ "$(ldd "$BIN" 2>&1 | grep -c "not found")" = 0 ]
  ' >"$log" 2>&1
  code=$?
  say "$image: $(grep '^== ' "$log" | sed 's/^== //' | tr '\n' ';') verdict: $([ "$code" = 0 ] && echo installs, every library found || echo DOES NOT INSTALL CLEANLY)"
  [ "$code" = 0 ] || fail=1
done
exit "$fail"
