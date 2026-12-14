#!/usr/bin/env bash
# The Linux walk's runner on a CI runner: a session bus, tauri-driver (which starts WebKitWebDriver
# for each session), then the walk itself or one measure of the window's views. The test build is
# OW_WALK_BIN; pictures and logs go to OW_WALK_EVIDENCE.
#   walk.sh walk                         (under xvfb-run: the first hour, walk.test.mjs)
#   walk.sh views x11 | views x11-scale2 (under xvfb-run: views.mjs)
#   walk.sh views wayland                (starts a headless weston of its own, no X server)
# It reaches only what it started: tauri-driver by its pid, the app by the pid launch.sh hands over.
set -u
if [ -z "${CI:-}" ]; then
  echo "walk.sh runs on a CI runner only (CI is not set): it presses keys and closes windows through the X server" >&2
  exit 2
fi
HERE="$(cd "$(dirname "$0")" && pwd)"
: "${OW_WALK_BIN:?OW_WALK_BIN names the test build}"
export OW_WALK_EVIDENCE="${OW_WALK_EVIDENCE:-${RUNNER_TEMP:-/tmp}/walk-evidence}"
mkdir -p "$OW_WALK_EVIDENCE"
export OW_WALK_ENV_FILE="${RUNNER_TEMP:-/tmp}/walk-env-$$"
: >"$OW_WALK_ENV_FILE"
export NO_AT_BRIDGE=1 TAURI_WEBVIEW_AUTOMATION=true
eval "$(dbus-launch --sh-syntax)"
WESTON=""
if [ "$1" = views ] && [ "${2:-}" = wayland ]; then
  unset DISPLAY
  export XDG_RUNTIME_DIR="${RUNNER_TEMP:-/tmp}/walk-xdg-$$"
  mkdir -p "$XDG_RUNTIME_DIR"
  chmod 700 "$XDG_RUNTIME_DIR"
  export WAYLAND_DISPLAY=wayland-walk
  # --debug lets weston-screenshooter take the picture; pixman draws without a GPU
  weston --backend=headless-backend.so --use-pixman --width=1600 --height=1000 --socket="$WAYLAND_DISPLAY" --idle-time=0 --debug >"$OW_WALK_EVIDENCE/weston.log" 2>&1 &
  WESTON=$!
  for _ in $(seq 1 50); do [ -S "$XDG_RUNTIME_DIR/$WAYLAND_DISPLAY" ] && break; sleep 0.2; done
  echo "weston $(weston --version 2>&1 | head -1), pid $WESTON, socket $XDG_RUNTIME_DIR/$WAYLAND_DISPLAY: $([ -S "$XDG_RUNTIME_DIR/$WAYLAND_DISPLAY" ] && echo up || echo NOT UP)" | tee -a "$OW_WALK_EVIDENCE/versions.txt"
fi
{
  echo "WebKitWebDriver: webkit2gtk-driver $(dpkg-query -W -f='${Version}' webkit2gtk-driver 2>&1)"
  echo "libwebkit2gtk-4.1: $(dpkg-query -W -f='${Version}' libwebkit2gtk-4.1-0 2>&1)"
  echo "tauri-driver: $(cargo install --list 2>/dev/null | grep '^tauri-driver' || echo '?')"
} >>"$OW_WALK_EVIDENCE/versions.txt"
tauri-driver --port 4444 >>"$OW_WALK_EVIDENCE/tauri-driver.log" 2>&1 &
TD=$!
stop() {
  kill "$TD" 2>/dev/null
  wait "$TD" 2>/dev/null
  [ -n "$WESTON" ] && { kill "$WESTON" 2>/dev/null; wait "$WESTON" 2>/dev/null; }
  rm -f "$OW_WALK_ENV_FILE"
}
trap stop EXIT
for _ in $(seq 1 50); do curl -s -o /dev/null http://127.0.0.1:4444/status && break; sleep 0.2; done
cd "$HERE/.."
case "$1" in
  walk)
    node --test --test-concurrency=1 --test-reporter=spec --test-reporter-destination=stdout \
      --test-reporter=tap --test-reporter-destination="$OW_WALK_EVIDENCE/walk.tap.txt" walk/walk.test.mjs
    ;;
  views)
    node walk/views.mjs "$2"
    ;;
  *)
    echo "usage: walk.sh walk | views x11|x11-scale2|wayland" >&2
    exit 2
    ;;
esac
