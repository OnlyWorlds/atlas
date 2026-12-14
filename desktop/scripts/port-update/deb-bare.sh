#!/usr/bin/env bash
# The test build's .deb installed with `apt-get install --no-install-recommends` (the deb job, after
# run-deb.mjs remove): the web view's libraries and every GStreamer package removed from the runner
# first, so the .deb's own Depends is all that comes in; then the walk's case 1 (the first screen,
# in the app's words, read from Atlas's view) on the installed program, once per variant. A variant
# adds packages, comma-separated, with --no-install-recommends too, on top of those before it; `none`
# adds nothing. Exits with the last variant's verdict.
#   deb-bare.sh <evidence folder> <variant>...
set -u
EV="$1"
shift
mkdir -p "$EV"
M="$EV/deb-bare.txt"
: >"$M"
LOG="$EV/deb-bare-apt.log"
: >"$LOG"
say() { echo "$*" | tee -a "$M"; }
HERE="$(cd "$(dirname "$0")" && pwd)"
DESKTOP="$(cd "$HERE/../.." && pwd)"
N="${OW_PAIR_N:-1.125.51}"
DEB="$DESKTOP/out/port-update/$N/OnlyWorlds_${N}_amd64.deb"
PKG="$(dpkg-deb -f "$DEB" Package)"
gst() { dpkg-query -W -f='${Package} ${Status}\n' 'gstreamer1.0-*' 2>/dev/null | grep ' install ok installed' | cut -d' ' -f1 | tr '\n' ' '; }
apt_() { sudo DEBIAN_FRONTEND=noninteractive apt-get "$@" >>"$LOG" 2>&1; }
say "the .deb's Depends: $(dpkg-deb -f "$DEB" Depends)"
apt_ remove -y "$PKG"
apt_ purge -y libwebkit2gtk-4.1-0 libjavascriptcoregtk-4.1-0 'gstreamer1.0-*'
apt_ autoremove --purge -y
say "before: libwebkit2gtk-4.1-0 $(dpkg-query -W -f='${Status}' libwebkit2gtk-4.1-0 2>/dev/null || echo 'not installed'); GStreamer packages: $(gst)"
cp "$DEB" /tmp/bare.deb
chmod 644 /tmp/bare.deb
echo "--- apt-get install --no-install-recommends ./the.deb ---" >>"$LOG"
apt_ install -y --no-install-recommends /tmp/bare.deb
code=$?
rm -f /tmp/bare.deb
say "apt-get install --no-install-recommends ./OnlyWorlds_${N}_amd64.deb: exit $code; $PKG $(dpkg-query -W -f='${Status} ${Version}' "$PKG" 2>/dev/null)"
[ "$code" = 0 ] || exit 1
say "after the .deb alone: GStreamer packages: $(gst)"
say "the web view package's own Depends, its GStreamer names: $(apt-cache show libwebkit2gtk-4.1-0 | grep -m1 '^Depends:' | tr ',' '\n' | grep -i gstreamer | sed 's/^ *//' | tr '\n' ',' | sed 's/,$//')"
echo "--- the WebKit driver ---" >>"$LOG"
apt_ install -y --no-install-recommends webkit2gtk-driver
say "after the WebKit driver too: GStreamer packages: $(gst)"
for p in gstreamer1.0-plugins-base gstreamer1.0-plugins-good; do say "what $p asks of apt: $(apt-cache show "$p" | grep -E '^(Depends|Recommends):' | head -2 | tr '\n' ' ')"; done
BIN="$(dpkg -L "$PKG" | grep '^/usr/bin/' | head -1)"
verdict=1
for v in "$@"; do
  if [ "${v#-}" != "$v" ]; then
    # CONTROL (never merged): the plugins taken away after the install, as if nothing had brought them
    echo "--- removing ${v#-} ---" >>"$LOG"
    sudo dpkg --remove --force-depends $(echo "${v#-}" | tr ',' ' ') >>"$LOG" 2>&1
  elif [ "$v" != none ]; then
    echo "--- adding $v ---" >>"$LOG"
    # shellcheck disable=SC2046
    apt_ install -y --no-install-recommends $(echo "$v" | tr ',' ' ')
  fi
  out="$EV/bare-$v"
  mkdir -p "$out"
  OW_WALK_BIN="$BIN" OW_WALK_EVIDENCE="$out" xvfb-run -a -s "-screen 0 1600x1000x24" bash "$DESKTOP/walk/walk.sh" walk installed 1 >"$out/walk.out" 2>&1
  verdict=$?
  run="$(ls -td "${RUNNER_TEMP:-/tmp}"/walk-runs/run-* 2>/dev/null | head -1)"
  say "with ${v} added (GStreamer packages: $(gst)): case 1 $([ "$verdict" = 0 ] && echo GREEN || echo RED)"
  grep -E '^(✔|✖) 1\.|^  (Error|AssertionError)' "$out/walk.out" | head -3 | sed 's/^/    /' | tee -a "$M"
  [ -n "$run" ] && grep -aiE 'webprocess|crash|gstreamer|gst_|no element|audiosink|videosink' "$run/app.log" | sort | uniq -c | sort -rn | head -8 | sed 's/^/    app log: /' | tee -a "$M"
done
exit "$verdict"
