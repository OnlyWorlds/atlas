#!/usr/bin/env bash
# The desktop-port job's start of a built run file (`build.mjs shipped --bundle`), on macOS or
# Linux: the shipped build itself, its window shown, Atlas's first screen drawn and pictured, then
# closed as a person closes it (the close gate passes with nothing unsaved) and its exit read.
# Everything it learns goes to the evidence folder: the pictures and one text manifest per system
# (each file's size and sha256, `file`, the linked libraries, macOS's minimum version, the
# AppImage's GStreamer plugins, what a first start meets: quarantine, signature, Gatekeeper's
# answer; the start's log). It never copies the
# run file itself there: a build anyone can download from a public repository is a release.
# It reaches only what it started: the processes it reads are the app's own descendants, and a
# keystroke goes only to the app when it is in front.
# Usage: start-built.sh <evidence folder>   (Linux: run it under xvfb-run, which sets DISPLAY)
set -u
# a CI runner only: it sends keys and quits through System Events, reads processes by gdb as root
# and writes in the app's real data folder, none of which belongs on a person's machine
if [ -z "${CI:-}" ]; then
  echo "start-built.sh runs on a CI runner only (CI is not set): it types keys, quits apps and attaches gdb, which a person's own session should never get from a script" >&2
  exit 2
fi
EVIDENCE="$1"
mkdir -p "$EVIDENCE"
HERE="$(cd "$(dirname "$0")" && pwd)"
BUNDLE="$(cd "$HERE/../../out/bundle" && pwd)"
OS="$(uname -s)"
M="$EVIDENCE/manifest-$(echo "$OS" | tr '[:upper:]' '[:lower:]').txt"
: >"$M"
fail=0
say() { echo "$*" | tee -a "$M"; }
section() { printf '\n== %s\n' "$*" | tee -a "$M"; }
# a command and its whole answer, stdout and stderr, into the manifest
show() {
  printf '$ %s\n' "$*" >>"$M"
  "$@" >>"$M" 2>&1
  printf '(exit %s)\n' "$?" >>"$M"
}
sha() { if command -v sha256sum >/dev/null; then sha256sum "$1"; else shasum -a 256 "$1"; fi; }
size() { if [ "$OS" = Darwin ]; then stat -f %z "$1"; else stat -c %s "$1"; fi; }
# every process started under $1, its children's children included (never a search by name)
descendants() {
  local c
  for c in $(pgrep -P "$1"); do
    echo "$c"
    descendants "$c"
  done
}
file_facts() {
  say "$(basename "$1"): $(size "$1") bytes"
  say "sha256 $(sha "$1" | cut -d' ' -f1)"
  show file "$1"
}

section "runner"
show uname -a
[ "$OS" = Darwin ] && show sw_vers
[ "$OS" = Linux ] && show cat /etc/os-release

LOG="$EVIDENCE/start-$(echo "$OS" | tr '[:upper:]' '[:lower:]').log"
if [ "$OS" = Darwin ]; then
  ZIP="$(ls "$BUNDLE"/OnlyWorlds_*_aarch64.app.zip)"
  # the .app as a person gets it: unpacked from the zip (ditto, as Finder does), never quarantined here
  U="$(mktemp -d "${RUNNER_TEMP:-/tmp}/ow-app.XXXXXX")"
  ditto -x -k "$ZIP" "$U"
  APP="$U/OnlyWorlds.app"
  BIN="$APP/Contents/MacOS/OnlyWorlds"
  section "files"
  file_facts "$ZIP"
  file_facts "$BIN"
  file_facts "$APP/Contents/Info.plist"
  show ls -la "$APP/Contents" "$APP/Contents/MacOS" "$APP/Contents/Resources"
  section "linked libraries (otool -L)"
  show otool -L "$BIN"
  section "Info.plist"
  say "LSMinimumSystemVersion: $(/usr/libexec/PlistBuddy -c 'Print :LSMinimumSystemVersion' "$APP/Contents/Info.plist" 2>&1)"
  say "CFBundleIdentifier: $(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$APP/Contents/Info.plist" 2>&1)"
  say "CFBundleShortVersionString: $(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$APP/Contents/Info.plist" 2>&1)"
  show plutil -p "$APP/Contents/Info.plist"
  section "what a first start meets (built here and unpacked from its zip: never downloaded, so never quarantined)"
  show xattr -lr "$APP"
  show xattr -l "$ZIP"
  show codesign -dv --verbose=4 "$APP"
  show codesign -dv --verbose=4 "$BIN"
  show codesign --verify --verbose=2 "$APP"
  show spctl --assess --type execute --verbose=4 "$APP"
  # the same zip as a browser would leave it (quarantined), unpacked and assessed: read only, never started
  Q="$(mktemp -d "${RUNNER_TEMP:-/tmp}/ow-quarantine.XXXXXX")"
  cp "$ZIP" "$Q/"
  QZ="$Q/$(basename "$ZIP")"
  xattr -w com.apple.quarantine "0083;$(printf '%x' "$(date +%s)");Safari;" "$QZ"
  show xattr -l "$QZ"
  (cd "$Q" && ditto -x -k "$QZ" "$Q/unpacked")
  show xattr -lr "$Q/unpacked/OnlyWorlds.app"
  show spctl --assess --type execute --verbose=4 "$Q/unpacked/OnlyWorlds.app"

  section "the start"
  "$BIN" >"$LOG" 2>&1 &
  PID=$!
  say "started $BIN as pid $PID"
  # Atlas's first screen: the shipped build has no test door, so a fixed wait, and a picture at each
  # end of it as the proof
  sleep 15
  kill -0 "$PID" 2>/dev/null && say "running at 15 s" || { say "FAIL: the app ended before its first screen"; fail=1; }
  show screencapture -x "$EVIDENCE/first-screen-macos-15s.png"
  sleep 15
  show screencapture -x "$EVIDENCE/first-screen-macos-30s.png"
  # the quit: Cmd+Q pressed through System Events, only once the app (this pid) is the frontmost
  # process, so the key can reach no other app
  how=""
  osascript -e "tell application \"System Events\" to set frontmost of (first process whose unix id is $PID) to true" >>"$M" 2>&1
  sleep 1
  front="$(osascript -e 'tell application "System Events" to unix id of first process whose frontmost is true' 2>>"$M")"
  say "frontmost process: ${front:-none} (the app: $PID)"
  if [ "$front" = "$PID" ]; then
    if osascript -e 'tell application "System Events" to keystroke "q" using command down' >>"$M" 2>&1; then
      how="Cmd+Q through System Events"
    fi
  else
    say "FAIL: the app is not in front; no key sent"
    fail=1
  fi
  for _ in $(seq 1 30); do kill -0 "$PID" 2>/dev/null || break; sleep 1; done
  say "quit by: ${how:-nothing took}"
  if kill -0 "$PID" 2>/dev/null; then
    show screencapture -x "$EVIDENCE/not-quit-macos.png"
    say "FAIL: the app did not end after the quit; stopped"
    kill "$PID" 2>/dev/null
    wait "$PID" 2>/dev/null
    fail=1
  else
    wait "$PID"
    code=$?
    say "exit: $code"
    [ "$code" = 0 ] || { say "FAIL: the app ended with $code, not 0"; fail=1; }
  fi
  # a crash leaves its report here (ReportCrash writes it a few seconds after)
  if [ "$fail" != 0 ]; then
    sleep 10
    for r in "$HOME"/Library/Logs/DiagnosticReports/OnlyWorlds*; do
      [ -e "$r" ] || continue
      say "crash report: $(basename "$r")"
      cp "$r" "$EVIDENCE/crash-$(basename "$r").txt"
    done
  fi
else
  IMG="$(ls "$BUNDLE"/OnlyWorlds_*_amd64.AppImage)"
  section "files"
  file_facts "$IMG"
  X="$(mktemp -d "${RUNNER_TEMP:-/tmp}/ow-appimage.XXXXXX")"
  (cd "$X" && "$IMG" --appimage-extract >/dev/null)
  ROOT="$X/squashfs-root"
  INNER="$ROOT/usr/bin/OnlyWorlds"
  file_facts "$INNER"
  show ls -la "$ROOT" "$ROOT/usr/bin"
  say "libraries carried in the AppImage: $(find "$ROOT" -name '*.so*' -type f | wc -l)"
  # GStreamer's plugins it carries (bundleMediaFramework: the build system's own), so Atlas's view
  # has an audio sink for its first screen's <video>; libav (FFmpeg's codecs) is never carried
  section "GStreamer plugins carried"
  GST="$(find "$ROOT" -path '*/gstreamer-1.0/*' -name 'libgst*.so' -type f -printf '%f\n' | sort)"
  say "$(echo "$GST" | grep -c . ) plugins: $(echo "$GST" | tr '\n' ' ')"
  echo "$GST" | grep -q '^libgstautodetect\.so$' || { say "FAIL: no autodetect plugin (autoaudiosink) carried"; fail=1; }
  echo "$GST" | grep -q '^libgstlibav\.so$' && { say "FAIL: libav is carried"; fail=1; }
  section "linked libraries (ldd, the AppImage's own library folders first, as its AppRun sets them)"
  LIBS="$(find "$ROOT" -type d \( -name lib -o -name 'x86_64-linux-gnu' \) | tr '\n' ':')"
  LD_LIBRARY_PATH="$LIBS" ldd "$INNER" >"$X/ldd.txt" 2>&1
  cat "$X/ldd.txt" >>"$M"
  section "left to the host (resolved outside the AppImage)"
  grep '=>' "$X/ldd.txt" | grep -v "$ROOT" | awk '{print $1, $3}' >>"$M"
  section "not found anywhere"
  grep 'not found' "$X/ldd.txt" >>"$M" || say "(none)"
  section "the AppImage's own runtime"
  show ldd "$IMG"
  if [ -e /dev/fuse ] && ldconfig -p | grep -q 'libfuse.so.2'; then
    FUSE="FUSE (/dev/fuse and libfuse.so.2 present): the AppImage mounted as a person's would be"
  else
    export APPIMAGE_EXTRACT_AND_RUN=1
    FUSE="APPIMAGE_EXTRACT_AND_RUN=1: no FUSE on this runner"
  fi

  section "the start"
  say "how: $FUSE"
  eval "$(dbus-launch --sh-syntax)"
  "$IMG" >"$LOG" 2>&1 &
  PID=$!
  say "started $IMG as pid $PID on $DISPLAY"
  win=""
  # the app's own window: one whose _NET_WM_PID is this pid (the AppImage's runtime execs the app
  # in its place) or one of its descendants', never a window found by its title
  for _ in $(seq 1 60); do
    for p in "$PID" $(descendants "$PID"); do
      win="$(xdotool search --onlyvisible --pid "$p" 2>/dev/null | head -1)"
      [ -n "$win" ] && break
    done
    [ -n "$win" ] && break
    kill -0 "$PID" 2>/dev/null || break
    sleep 1
  done
  say "window: ${win:-none}"
  sleep 15
  kill -0 "$PID" 2>/dev/null && say "running 15 s after its window showed" || { say "FAIL: the app ended before its first screen"; fail=1; }
  show import -window root "$EVIDENCE/first-screen-linux-15s.png"
  sleep 15
  show import -window root "$EVIDENCE/first-screen-linux-30s.png"
  section "the app's processes at the first screen"
  OURS="$PID $(descendants "$PID" | tr '\n' ' ')"
  ps -o pid,ppid,rss,args -p "$(echo $OURS | tr ' ' ',')" >>"$M" 2>&1
  # where each of the app's threads stands at the first screen (read when the screen or the close
  # goes wrong; gdb, when the runner has it): the app and its descendants only
  if command -v gdb >/dev/null; then
    for p in $OURS; do
      echo "== $(tr '\0' ' ' </proc/"$p"/cmdline 2>/dev/null)" >"$EVIDENCE/threads-linux-$p.txt"
      sudo gdb -p "$p" -batch -ex 'thread apply all bt 40' >>"$EVIDENCE/threads-linux-$p.txt" 2>&1
    done
  fi
  # the close as a window manager sends it: WM_DELETE_WINDOW to the window (the virtual display runs
  # no window manager, so the client message is sent straight to it)
  if [ -n "$win" ]; then
    python3 - "$win" <<'PY' >>"$M" 2>&1
import sys
from Xlib import X, display, protocol
d = display.Display()
w = d.create_resource_object("window", int(sys.argv[1]))
protocols = d.intern_atom("WM_PROTOCOLS")
delete = d.intern_atom("WM_DELETE_WINDOW")
w.send_event(protocol.event.ClientMessage(window=w, client_type=protocols, data=(32, [delete, X.CurrentTime, 0, 0, 0])), event_mask=0)
d.flush()
print(f"WM_DELETE_WINDOW sent to window {sys.argv[1]}")
PY
  fi
  for _ in $(seq 1 30); do kill -0 "$PID" 2>/dev/null || break; sleep 1; done
  if kill -0 "$PID" 2>/dev/null; then
    show import -window root "$EVIDENCE/not-closed-linux.png"
    say "FAIL: the app did not end after the close; stopped"
    kill "$PID" 2>/dev/null
    wait "$PID" 2>/dev/null
    fail=1
  else
    wait "$PID"
    code=$?
    say "exit: $code"
    [ "$code" = 0 ] || { say "FAIL: the app ended with $code, not 0"; fail=1; }
  fi
fi

section "the app's data folder after the start"
if [ "$OS" = Darwin ]; then DATA="$HOME/Library/Application Support/com.onlyworlds.desktop"; else DATA="${XDG_DATA_HOME:-$HOME/.local/share}/com.onlyworlds.desktop"; fi
show ls -la "$DATA"
section "the start's log"
cat "$LOG" >>"$M" 2>/dev/null || say "(none)"
[ "$fail" = 0 ] && say "PASS: started, first screen pictured, closed through the gate with exit 0"
exit "$fail"
