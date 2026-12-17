#!/usr/bin/env bash
# The desktop-port job's start of a built run file (`build.mjs shipped --bundle`), on macOS or
# Linux: the shipped build itself, its window shown, Atlas's first screen drawn and pictured, then
# closed as a person closes it (the close gate passes with nothing unsaved) and its exit read. On
# Linux it is started twice: in the first, Explore is pressed (found in the picture, clicked), its
# question for a home folder answered with a fresh folder through the system's folder dialog, and
# its world made (browser storage first, then moved into that folder, as the app keeps every new
# world), the window's title naming it, a close made while the world moves (the question that asks
# answered Wait) and another once it has moved; the second must open with that world there.
# Then twice more, with a data folder of their own (a first start's landing): in the third the
# tour's link, its Start and its create icon are found in pictures and clicked and its dialog's
# Create pressed, so the tour makes its world, which it keeps in browser storage (never in a
# folder); the fourth must open with that world there, read from browser storage itself (its
# registry entry not marked cleared, the one world folder it names: read-tour-world.py); then the
# world's folder is removed and a fifth start must read red.
# Everything it learns goes to the evidence folder: the pictures and one text manifest per system
# (each file's size and sha256, `file`, the linked libraries, macOS's minimum version, the
# AppImage's GStreamer plugins against their allowlist and its AppRun's GStreamer hook, GStreamer's
# registry before and after each start, what a first start meets: quarantine, signature,
# Gatekeeper's answer; each start's log). It never copies the
# run file itself there: a build anyone can download from a public repository is a release.
# It reaches only what it started: the processes it reads are the app's own descendants, and a
# keystroke or click goes only to the app's own window.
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
  # GStreamer's plugins it carries (bundleMediaFramework, from build.mjs's allowlist), so Atlas's
  # view has an audio sink for its first screen's <video>; libav (FFmpeg's codecs) is never carried
  section "GStreamer plugins carried, against the allowlist"
  GST="$(find "$ROOT" -path '*/gstreamer-1.0/*' -name 'libgst*.so' -type f -printf '%f\n' | sort)"
  say "$(echo "$GST" | grep -c . ) plugins: $(echo "$GST" | tr '\n' ' ')"
  echo "$GST" | grep -q '^libgstautodetect\.so$' || { say "FAIL: no autodetect plugin (autoaudiosink) carried"; fail=1; }
  echo "$GST" | grep -q '^libgstlibav\.so$' && { say "FAIL: libav is carried"; fail=1; }
  # the allowlist: the plugin files of GStreamer's core, base and good packages on this system,
  # nothing else (build.mjs, GSTREAMER_PACKAGES)
  PKGS="libgstreamer1.0-0 gstreamer1.0-plugins-base gstreamer1.0-plugins-good"
  ALLOW="$(dpkg -L $PKGS 2>/dev/null | grep -E '/gstreamer-1\.0/libgst[^/]*\.so$' | xargs -r -n1 basename | sort -u)"
  say "allowlist (dpkg -L $PKGS): $(echo "$ALLOW" | grep -c .) plugins"
  if [ -z "$ALLOW" ]; then
    say "FAIL: no allowlist (dpkg -L listed no plugin of the two packages)"
    fail=1
  else
    EXTRA="$(comm -23 <(echo "$GST") <(echo "$ALLOW") | grep . || true)"
    if [ -n "$EXTRA" ]; then
      say "FAIL: carried but not on the allowlist: $(echo "$EXTRA" | tr '\n' ' ')"
      fail=1
    else
      say "every carried plugin is on the allowlist"
    fi
    say "on the allowlist, not carried: $(comm -13 <(echo "$GST") <(echo "$ALLOW") | tr '\n' ' ')"
  fi
  # and exactly the plugins build.mjs names (GSTREAMER_PLUGINS: what Atlas's first screen loads, measured)
  WANT="$(OW_BUILD_MJS="$HERE/../build.mjs" node --input-type=module -e "import { pathToFileURL } from 'node:url'; const m = await import(pathToFileURL(process.env.OW_BUILD_MJS).href); console.log(m.GSTREAMER_PLUGINS.map(n => 'libgst' + n + '.so').sort().join('\\n'))" | sort)"
  if [ -n "$WANT" ] && [ "$WANT" = "$GST" ]; then
    say "carried: exactly build.mjs's GSTREAMER_PLUGINS ($(echo "$WANT" | grep -c .))"
  else
    say "FAIL: carried plugins differ from build.mjs's GSTREAMER_PLUGINS: carried only $(comm -23 <(echo "$GST") <(echo "$WANT") | tr '\n' ' '); named only $(comm -13 <(echo "$GST") <(echo "$WANT") | tr '\n' ' ')"
    fail=1
  fi
  # the AppRun and its hooks, as they set GStreamer up for the app's process and its children
  section "the AppRun and its GStreamer hook"
  show cat "$ROOT/AppRun"
  for h in "$ROOT"/apprun-hooks/*; do
    [ -f "$h" ] && show cat "$h"
  done
  say "GST_ variables the hooks set: $(cat "$ROOT"/apprun-hooks/* 2>/dev/null | grep -oE 'GST_[A-Z0-9_]+=' | tr -d '=' | sort -u | tr '\n' ' ')"
  if cat "$ROOT"/apprun-hooks/* 2>/dev/null | grep -qE 'GST_REGISTRY(_1_0)?='; then
    say "the hooks set the registry's path"
  else
    say "the hooks set no registry path: GStreamer keeps its registry in GST_REGISTRY_1_0 when the app's process sets it, else in ~/.cache/gstreamer-1.0"
  fi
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

  DATA_LINUX="${XDG_DATA_HOME:-$HOME/.local/share}/com.onlyworlds.desktop"
  # GStreamer's registry files, the shared one in the user's cache and the app's own: size, time
  # and hash, read before and after each start (is one written at every start?)
  # REG_DATA: the data folder the starts use now (the tour's own for starts 3 to 5)
  REG_DATA="$DATA_LINUX"
  registries() {
    local f any=""
    for f in "${XDG_CACHE_HOME:-$HOME/.cache}"/gstreamer-1.0/registry.*.bin "$REG_DATA"/gstreamer-1.0/registry.*.bin; do
      [ -e "$f" ] || continue
      any=1
      say "  $f: $(stat -c '%s bytes, written %y' "$f"), sha256 $(sha256sum "$f" | cut -c1-16)"
    done
    [ -n "$any" ] || say "  (no registry file)"
  }
  eval "$(dbus-launch --sh-syntax)"
  # the home folder Explore will ask for, fresh; GTK's file chooser opens browsing the working
  # folder rather than Recent (its startup-mode, from a GSettings keyfile of the runner's own, read
  # by these starts only through GSETTINGS_BACKEND)
  mkdir -p "$HOME/ow-home" "${XDG_CONFIG_HOME:-$HOME/.config}/glib-2.0/settings"
  printf '[org/gtk/settings/file-chooser]\nstartup-mode=%s\n' "'cwd'" >"${XDG_CONFIG_HOME:-$HOME/.config}/glib-2.0/settings/keyfile"
  section "GStreamer's registry before the first start"
  registries

  # the close as a window manager sends it: WM_DELETE_WINDOW to the window (the virtual display runs
  # no window manager, so the client message is sent straight to it)
  close_window() {
    python3 - "$1" <<'PY' >>"$M" 2>&1
import sys
from Xlib import X, display, protocol
d = display.Display()
w = d.create_resource_object("window", int(sys.argv[1]))
protocols = d.intern_atom("WM_PROTOCOLS")
delete = d.intern_atom("WM_DELETE_WINDOW")
w.send_event(protocol.event.ClientMessage(window=w, client_type=protocols, data=(32, [delete, X.CurrentTime, 0, 0, 0])), event_mask=0)
# a round trip, not flush(): a busy X server drops what it has not read from a client that is gone
d.sync()
print(f"WM_DELETE_WINDOW sent to window {sys.argv[1]}")
PY
  }

  # Explore, pressed as a person presses it: the button found in a picture of the window
  # (find-explore.py reads the column through its middle) and clicked there
  explore() {
    local shot="$1" X=0 Y=0 WIDTH=0 HEIGHT=0 SCREEN=0 WINDOW=0 at
    eval "$(xdotool getwindowgeometry --shell "$win")"
    at="$(convert "$shot" -crop "1x${HEIGHT}+$((X + WIDTH / 2))+${Y}" +repage -depth 8 txt:- | python3 "$HERE/find-explore.py")"
    if [ -z "$at" ]; then
      say "FAIL: no Explore on the first screen"
      fail=1
      return 1
    fi
    say "Explore found at ($((WIDTH / 2)), $at) in the window (${WIDTH}x${HEIGHT} at $X,$Y): clicked"
    xdotool mousemove --window "$win" $((WIDTH / 2)) "$at" click 1
    # the app keeps every new world in its home folder (Atlas's P13), so Explore asks for one first:
    # its question opens with "Choose a folder" focused, and Return presses it (the keyboard goes to
    # the window under the pointer: the virtual display runs no window manager)
    sleep 4
    show import -window root "$EVIDENCE/explore-where-linux.png"
    key_to "$win" Return
    choose_folder "$HOME/ow-home"
  }

  # A key (or typed text) for one of the app's own windows. xdotool's --window sends a synthetic
  # event, which WebKitGTK's view ignores (measured: probe run 49046064578, Return sent so to the
  # tour's dialog did nothing), so keys go through XTEST to whichever window holds X's keyboard
  # focus. The guard checks one thing: that the top-level window under the pointer is the one
  # named (the caller puts the pointer there first). On this display that also settles where keys
  # go: no window manager runs, so focus follows the pointer unless set, and where the script sets
  # it (`windowfocus` on the folder dialog) it sets it to the window the pointer is in. Under a
  # reparenting window manager the pointer's top-level window is a frame, so the guard refuses.
  under_pointer_is() {
    python3 - "$1" <<'PY'
import sys
from Xlib import display
d = display.Display()
p = d.screen().root.query_pointer()
sys.exit(0 if p.child and p.child.id == int(sys.argv[1]) else 1)
PY
  }
  key_to() {
    local w="$1"
    shift
    if under_pointer_is "$w"; then
      xdotool key "$@"
    else
      say "FAIL: the pointer is not in window $w; the keys $* were not sent"
      fail=1
      return 1
    fi
  }
  type_to() {
    local w="$1"
    shift
    if under_pointer_is "$w"; then
      xdotool type --delay 30 "$@"
    else
      say "FAIL: the pointer is not in window $w; nothing typed"
      fail=1
      return 1
    fi
  }

  # the system's folder dialog (rfd's GTK chooser): a second window of the app's own process, its
  # location typed after Ctrl+L, Return until it closes
  app_windows() {
    local p
    for p in "$PID" $(descendants "$PID"); do
      xdotool search --onlyvisible --pid "$p" 2>/dev/null
    done
  }
  choose_folder() {
    local dir="$1" dlg="" w
    mkdir -p "$dir"
    for _ in $(seq 1 20); do
      for w in $(app_windows); do
        [ "$w" != "$win" ] && dlg="$w"
      done
      [ -n "$dlg" ] && break
      sleep 1
    done
    if [ -z "$dlg" ]; then
      show import -window root "$EVIDENCE/explore-no-dialog-linux.png"
      say "FAIL: no folder dialog came after the question was answered"
      fail=1
      return 1
    fi
    say "the folder dialog: window $dlg, titled $(xdotool getwindowname "$dlg" 2>/dev/null)"
    show import -window root "$EVIDENCE/explore-folder-dialog-linux.png"
    xdotool mousemove --window "$dlg" 20 20
    xdotool windowfocus "$dlg" 2>/dev/null
    sleep 1
    # it opens browsing the app's working folder (startup-mode cwd), where Open is sensitive (in
    # Recent, GTK's first view, a typed location left Open insensitive and Return did nothing); that
    # folder is the AppImage's own `usr` (its AppRun changes into it), so the location is typed:
    # Ctrl+L, the folder's path, Return
    key_to "$dlg" ctrl+l
    sleep 1
    type_to "$dlg" "$dir"
    sleep 1
    show import -window root "$EVIDENCE/explore-folder-typed-linux.png"
    key_to "$dlg" Return
    for attempt in 1 2 3 4; do
      sleep 2
      app_windows | grep -qx "$dlg" || { say "the folder dialog closed after Return $attempt: $dir chosen"; return 0; }
      [ "$attempt" = 1 ] && show import -window root "$EVIDENCE/explore-folder-dialog-after-return-linux.png"
      key_to "$dlg" Return
    done
    show import -window root "$EVIDENCE/explore-dialog-stuck-linux.png"
    say "FAIL: the folder dialog did not close after its location was typed"
    fail=1
    return 1
  }

  # the close while Explore's world moves into the home folder: the gate waits for the move up to
  # 5 s, then asks in the move's words (rfd's GTK dialog, a second window of the app's process),
  # answered Wait: Escape, which GTK answers as a dialog closed and the shell takes as its no, the
  # answer that keeps the window. Fails (1) when the app ended at the close instead, its exit read:
  # with no question, that is a move the gate did not wait for, or one that committed inside the wait.
  # Explore's world most often moves inside the gate's 5 s wait, so the app closes with no question;
  # the question path (the dialog found, Escape, Wait) has run once on a runner (run 48898582896)
  close_mid_move() {
    local t0 dlg="" w code
    section "a close mid-move"
    close_window "$win"
    t0=$(date +%s)
    for _ in $(seq 1 20); do
      kill -0 "$PID" 2>/dev/null || break
      for w in $(app_windows); do
        [ "$w" != "$win" ] && dlg="$w"
      done
      [ -n "$dlg" ] && break
      sleep 1
    done
    if ! kill -0 "$PID" 2>/dev/null; then
      wait "$PID"
      code=$?
      say "the close mid-move: the app ended $(( $(date +%s) - t0 )) s after it, with $code, and asked nothing"
      [ "$code" = 0 ] || { say "FAIL: the app ended with $code, not 0"; fail=1; }
      return 1
    fi
    if [ -z "$dlg" ]; then
      show import -window root "$EVIDENCE/mid-move-no-question-linux.png"
      say "FAIL: the close mid-move: no question within 20 s, and the app still runs"
      fail=1
      return 0
    fi
    say "the close mid-move: a question $(( $(date +%s) - t0 )) s after it: window $dlg, titled $(xdotool getwindowname "$dlg" 2>/dev/null)"
    show import -window root "$EVIDENCE/mid-move-question-linux.png"
    xdotool mousemove --window "$dlg" 20 20
    sleep 1
    for attempt in 1 2 3; do
      key_to "$dlg" Escape
      sleep 2
      app_windows | grep -qx "$dlg" || break
    done
    if app_windows | grep -qx "$dlg"; then
      show import -window root "$EVIDENCE/mid-move-question-stuck-linux.png"
      say "FAIL: the question did not close after Escape"
      fail=1
    elif kill -0 "$PID" 2>/dev/null; then
      say "answered Wait (Escape, attempt $attempt): the app still runs"
    else
      say "FAIL: the app ended after the question was answered Wait"
      fail=1
    fi
    return 0
  }

  # The tour, pressed as a person presses it, each control found in a picture of the window
  # (find-tinted.py): "Watch how it works" in the band under Explore, left of the middle; its Start,
  # the first button down the middle column of its opener; the create icon at the top left of the
  # tour's first step (below the Worlds tab's line); then Return in its dialog, whose name field
  # holds Hyperion, focused. The tour keeps its world in browser storage ("The tour world is kept
  # inside the app, not in a folder on your drive"), never in a folder.
  tour() {
    local shot="$1" X=0 Y=0 WIDTH=0 HEIGHT=0 SCREEN=0 WINDOW=0 erow at srow lx ly
    eval "$(xdotool getwindowgeometry --shell "$win")"
    erow="$(convert "$shot" -crop "1x${HEIGHT}+$((X + WIDTH / 2))+${Y}" +repage -depth 8 txt:- | python3 "$HERE/find-explore.py")"
    [ -n "$erow" ] || { say "FAIL: no landing (no Explore) to find the tour's link under"; fail=1; return 1; }
    at="$(convert "$shot" -crop "155x70+$((X + WIDTH / 2 - 160))+$((Y + erow + 40))" +repage -depth 8 txt:- | python3 "$HERE/find-tinted.py" box)"
    [ -n "$at" ] || { say "FAIL: no tour link under Explore"; fail=1; return 1; }
    lx=$((WIDTH / 2 - 160 + ${at% *}))
    ly=$((erow + 40 + ${at#* }))
    say "the tour's link found at ($lx, $ly) in the window: clicked"
    xdotool mousemove --window "$win" "$lx" "$ly" click 1
    sleep 5
    show import -window root "$EVIDENCE/tour-opener-linux.png"
    srow="$(convert "$EVIDENCE/tour-opener-linux.png" -crop "1x${HEIGHT}+$((X + WIDTH / 2))+${Y}" +repage -depth 8 txt:- | python3 "$HERE/find-tinted.py" first-button)"
    [ -n "$srow" ] || { say "FAIL: no Start on the tour's opener"; fail=1; return 1; }
    say "the tour's Start found at ($((WIDTH / 2)), $srow): clicked"
    xdotool mousemove --window "$win" $((WIDTH / 2)) "$srow" click 1
    # the icon pulses: up to three pictures, a second apart, until its frame is tinted in one
    at=""
    for i in 1 2 3; do
      sleep 2
      show import -window root "$EVIDENCE/tour-step-linux.png"
      at="$(convert "$EVIDENCE/tour-step-linux.png" -crop "70x48+${X}+$((Y + 112))" +repage -depth 8 txt:- | python3 "$HERE/find-tinted.py" box)"
      [ -n "$at" ] && break
    done
    [ -n "$at" ] || { say "FAIL: no create icon at the top left of the tour's first step"; fail=1; return 1; }
    lx=${at% *}
    ly=$((112 + ${at#* }))
    say "the tour's create icon found at ($lx, $ly): clicked"
    xdotool mousemove --window "$win" "$lx" "$ly" click 1
    sleep 4
    show import -window root "$EVIDENCE/tour-dialog-linux.png"
    key_to "$win" Return
  }

  logo_check() {
    local shot="$1" X=0 Y=0 WIDTH=0 HEIGHT=0 SCREEN=0 WINDOW=0 erow at
    eval "$(xdotool getwindowgeometry --shell "$win")"
    erow="$(convert "$shot" -crop "1x${HEIGHT}+$((X + WIDTH / 2))+${Y}" +repage -depth 8 txt:- | python3 "$HERE/find-explore.py")"
    [ -n "$erow" ] || { say "FAIL: no landing (no Explore) to find the logo above"; fail=1; return 1; }
    at="$(convert "$shot" -crop "240x240+$((X + WIDTH / 2 - 120))+$((Y + erow - 481))" +repage -depth 8 txt:- | python3 "$HERE/find-tinted.py" box)"
    convert "$shot" -crop "240x240+$((X + WIDTH / 2 - 120))+$((Y + erow - 481))" +repage "$EVIDENCE/first-screen-logo-linux.png" 2>/dev/null
    if [ -n "$at" ]; then
      say "the logo is drawn on the first screen (its still; the mark's middle at $at of the 240-pixel square): first-screen-logo-linux.png"
    else
      say "FAIL: no logo on the first screen (the square above Atlas is empty): first-screen-logo-linux.png"
      fail=1
    fi
  }

  # one start of the AppImage: found, pictured, `$2` done in it (explore, tour, or nothing), its title read,
  # then closed through the gate and its exit read. Sets TITLE.
  START_LOGS=""
  START_ENV=""
  linux_start() {
    local n="$1" act="$2" log="$EVIDENCE/start-linux-$1.log" t
    START_LOGS="$START_LOGS $log"
    section "start $n ($act)"
    say "how: $FUSE; GSettings from the runner's keyfile${START_ENV:+; $START_ENV}"
    env $START_ENV GSETTINGS_BACKEND=keyfile "$IMG" >"$log" 2>&1 &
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
    if [ "$n" = 1 ]; then
      show import -window root "$EVIDENCE/first-screen-linux-15s.png"
      sleep 15
      show import -window root "$EVIDENCE/first-screen-linux-30s.png"
      # the logo: WebKitGTK cannot play Atlas's video from the app's scheme, so the sigil rests on
      # its still (welcome-panel.ts, the poster set on the video's error): the 240-pixel square above
      # "Atlas", 361 rows above Explore's middle, holds the mark's cyan
      logo_check "$EVIDENCE/first-screen-linux-30s.png"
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
    elif [ "$act" = tour ]; then
      sleep 15
      show import -window root "$EVIDENCE/tour-first-screen-linux.png"
    else
      sleep 15
      show import -window root "$EVIDENCE/restart-linux$([ "$n" = 2 ] || echo "-$n").png"
    fi
    if [ "$act" = tour ] && [ -n "$win" ] && tour "$EVIDENCE/tour-first-screen-linux.png"; then
      # the tour's world made and opened: the window's title becomes its name
      for _ in $(seq 1 30); do
        t="$(xdotool getwindowname "$win" 2>/dev/null)"
        [ -n "$t" ] && [ "$t" != OnlyWorlds ] && break
        sleep 1
      done
      sleep 3
      show import -window root "$EVIDENCE/tour-made-linux.png"
    fi
    if [ "$act" = explore ] && [ -n "$win" ] && explore "$EVIDENCE/first-screen-linux-30s.png"; then
      # the world made and opened: the window's title becomes its name
      for _ in $(seq 1 60); do
        t="$(xdotool getwindowname "$win" 2>/dev/null)"
        [ -n "$t" ] && [ "$t" != OnlyWorlds ] && break
        sleep 1
      done
      # the world opens from browser storage, then Atlas moves it into the home folder (504 files
      # copied, checked, then removed from browser storage): pictured during the move, closed two
      # seconds in, mid-move (before the gate knew of a move, a close ten seconds in exited at once,
      # and the next start undid the move and listed no world: run 48839259503; with the gate's wait,
      # a move ten seconds in commits inside the wait and nothing asks), the question answered Wait,
      # then given a minute to finish before the close
      sleep 2
      show import -window root "$EVIDENCE/explored-linux.png"
      if ! close_mid_move; then
        # the app ended at that close: the next start says whether the world was kept
        TITLE="$t"
        say "the window's title before the close: ${TITLE:-none}"
        section "GStreamer's registry after start $n"
        registries
        return
      fi
      sleep 60
      show import -window root "$EVIDENCE/explored-moved-linux.png"
    fi
    TITLE="$( [ -n "$win" ] && xdotool getwindowname "$win" 2>/dev/null)"
    say "the window's title: ${TITLE:-none}"
    [ -n "$win" ] && close_window "$win"
    for _ in $(seq 1 30); do kill -0 "$PID" 2>/dev/null || break; sleep 1; done
    if kill -0 "$PID" 2>/dev/null; then
      show import -window root "$EVIDENCE/not-closed-linux-$n.png"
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
    section "GStreamer's registry after start $n"
    registries
  }

  # the first start: Atlas's first screen, Explore pressed, a home folder chosen, Moppetopia brought
  # down (into browser storage, then its folder) and opened; the close through the gate
  linux_start 1 explore
  MADE="$TITLE"
  if [ -z "$MADE" ] || [ "$MADE" = OnlyWorlds ]; then
    say "FAIL: Explore opened no world (the window's title stayed ${MADE:-empty})"
    fail=1
  fi
  section "the home folder after start 1"
  find "$HOME/ow-home" -maxdepth 3 2>/dev/null | head -30 >>"$M"
  # the second: the app started again, Atlas back at the world it had open
  linux_start 2 none
  if [ -n "$MADE" ] && [ "$MADE" != OnlyWorlds ] && [ "$TITLE" = "$MADE" ]; then
    say "Explore's world is there after a restart: $TITLE"
  else
    say "FAIL: after the restart the window's title is ${TITLE:-empty}, not ${MADE:-the name of a world}"
    fail=1
  fi
  # and its folder on disk, after the start that undoes a move that never committed: one world.json
  # under the home folder naming the world (the title alone could pass on a close made before the
  # move began, on either build)
  NAME="${MADE% · OnlyWorlds}"
  KEPT="$(find "$HOME/ow-home/onlyworlds-atlas" -mindepth 2 -maxdepth 2 -name world.json 2>/dev/null | while read -r f; do grep -qF "\"$NAME\"" "$f" && echo "$f"; done)"
  if [ -n "$NAME" ] && [ "$(echo "$KEPT" | grep -c .)" = 1 ]; then
    say "Explore's world is on disk after a restart: $KEPT"
  else
    say "FAIL: after the restart, world.json files naming ${NAME:-the world} under ow-home/onlyworlds-atlas: $(echo "$KEPT" | grep -c .) (want 1)"
    show find "$HOME/ow-home" -maxdepth 3
    fail=1
  fi
  section "browser storage in the app's data folder"
  find "$DATA_LINUX" -maxdepth 6 -path '*storage*' 2>/dev/null | head -40 >>"$M"
  # GStreamer's registry is the app's own (main.rs, gstreamer_registry): the person's shared cache
  # is never written by the app (it was, at every start, before)
  if ls "${XDG_CACHE_HOME:-$HOME/.cache}"/gstreamer-1.0/registry.*.bin >/dev/null 2>&1; then
    say "FAIL: the app wrote GStreamer's registry in the shared cache (~/.cache/gstreamer-1.0)"
    fail=1
  else
    say "GStreamer's shared cache untouched; the registry is the app's own: $(ls "$DATA_LINUX"/gstreamer-1.0/ 2>/dev/null | tr '\n' ' ')"
  fi

  # SHOULD-2: a world kept in browser storage itself survives a restart. The tour's road keeps its
  # world there (Explore's, above, moves into the home folder); its own data folder, so its first
  # screen is a first start's landing, with no home folder chosen
  TOUR_DATA="$HOME/ow-tour-data"
  START_ENV="XDG_DATA_HOME=$TOUR_DATA"
  REG_DATA="$TOUR_DATA/com.onlyworlds.desktop"
  linux_start 3 tour
  TOURED="$TITLE"
  if [ -z "$TOURED" ] || [ "$TOURED" = OnlyWorlds ] || [ "${TOURED#Hyperion}" = "$TOURED" ]; then
    say "FAIL: the tour made no world (the window's title was ${TOURED:-empty})"
    fail=1
  fi
  # the world start 3 made, by its folder's name: the later reads must find that very folder
  section "the tour's world as start 3 left it"
  MADE_READ="$(python3 "$HERE/read-tour-world.py" "$TOUR_DATA/com.onlyworlds.desktop" Hyperion 2>&1)"
  echo "$MADE_READ" >>"$M"
  MADE_DIR="$(echo "$MADE_READ" | sed -n 's/^entry: .* folder=\([^ ]*\) .*/\1/p')"
  say "the tour's world folder made at start 3: ${MADE_DIR:-none}"
  [ -n "$MADE_DIR" ] || { say "FAIL: start 3 left no tour world in browser storage"; fail=1; }
  linux_start 4 none
  if [ -n "$TOURED" ] && [ "$TOURED" != OnlyWorlds ] && [ "$TITLE" = "$TOURED" ]; then
    say "the window's title after the restart: $TITLE"
  else
    say "FAIL: after the restart the window's title is ${TITLE:-empty}, not ${TOURED:-the name of the tour world}"
    fail=1
  fi
  # the title comes from Atlas's registry in localStorage, which can name a world whose files
  # browser storage lost: what start 4 read is read from the data folder it left (read-tour-world.py:
  # the registry entry, not marked cleared, and the one origin and world folder it names)
  section "the tour's world as start 4 read it"
  if [ -n "$MADE_DIR" ] && python3 "$HERE/read-tour-world.py" "$TOUR_DATA/com.onlyworlds.desktop" Hyperion "$MADE_DIR" >>"$M" 2>&1; then
    say "the tour's world, kept in browser storage, is there after a restart, read from it: $MADE_DIR"
  else
    say "FAIL: the tour's world is not in browser storage as start 4 left it (read-tour-world.py, above)"
    fail=1
  fi
  # the check's own proof: the world's folder taken out of browser storage, as if WebKit lost it,
  # then a fifth start; the same read must now say that world is not there (whatever the title
  # says: the tour makes its world again under the same name, in a new folder)
  section "planted: the tour's world folder removed from browser storage, then a fifth start"
  python3 - "$TOUR_DATA/com.onlyworlds.desktop/storage" <<'PY' >>"$M" 2>&1
import glob, os, shutil, sys
for d in glob.glob(os.path.join(sys.argv[1], "*", "*", "FileSystem", "browser-worlds", "hyperion-*")):
    shutil.rmtree(d)
    print(f"removed {d}")
PY
  linux_start 5 none
  say "the window's title at the fifth start: ${TITLE:-empty}"
  if python3 "$HERE/read-tour-world.py" "$TOUR_DATA/com.onlyworlds.desktop" Hyperion "$MADE_DIR" >>"$M" 2>&1; then
    say "FAIL: the read found the tour's world after its folder was removed: it proves nothing"
    fail=1
  else
    say "the read sees the planted loss: red without the world's folder, as it must be"
  fi
  section "the tour's data folder after the planted loss"
  find "$TOUR_DATA/com.onlyworlds.desktop" -maxdepth 6 -path '*storage*' 2>/dev/null | head -20 >>"$M"
  # and never in a folder: no world.json naming it anywhere else in the home folder (the checkout
  # under ~/work aside)
  OUTSIDE="$(find "$HOME" -path "$HOME/work" -prune -o -name world.json -not -path '*/storage/*' -print 2>/dev/null | xargs -r grep -l '"Hyperion"' 2>/dev/null)"
  if [ -z "$OUTSIDE" ]; then
    say "the tour's world was never written to a folder"
  else
    say "FAIL: a world.json naming the tour's world outside browser storage: $OUTSIDE"
    fail=1
  fi
  # and GStreamer's shared cache still untouched after the tour's starts
  if ls "${XDG_CACHE_HOME:-$HOME/.cache}"/gstreamer-1.0/registry.*.bin >/dev/null 2>&1; then
    say "FAIL: the tour's starts wrote GStreamer's registry in the shared cache (~/.cache/gstreamer-1.0)"
    fail=1
  else
    say "GStreamer's shared cache untouched after the tour's starts; their registry is the app's own: $(ls "$REG_DATA"/gstreamer-1.0/ 2>/dev/null | tr '\n' ' ')"
  fi
  START_ENV=""
  REG_DATA="$DATA_LINUX"
fi

section "the app's data folder after the start"
if [ "$OS" = Darwin ]; then DATA="$HOME/Library/Application Support/com.onlyworlds.desktop"; else DATA="${XDG_DATA_HOME:-$HOME/.local/share}/com.onlyworlds.desktop"; fi
show ls -la "$DATA"
for l in ${START_LOGS:-$LOG}; do
  section "the start's log ($(basename "$l"))"
  cat "$l" >>"$M" 2>/dev/null || say "(none)"
done
if [ "$fail" = 0 ]; then
  if [ "$OS" = Darwin ]; then
    say "PASS: started, first screen pictured, closed through the gate with exit 0"
  else
    say "PASS: started, first screen pictured, Explore made its world through browser storage into a chosen folder, closed through the gate with exit 0, started again with the world there, closed with exit 0; the tour's world, kept in browser storage, there after a restart"
  fi
fi
exit "$fail"
