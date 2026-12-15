#!/usr/bin/env bash
# The Linux walk's runner on a CI runner: a session bus, tauri-driver (which starts WebKitWebDriver
# for each session), then the walk itself or one measure of the window's views. The test build is
# OW_WALK_BIN; pictures and logs go to OW_WALK_EVIDENCE.
#   walk.sh walk                         (under xvfb-run: the first hour, walk.test.mjs)
#   walk.sh walk wayland [4w|4wb]        (a headless weston of its own with the walk's seat, no X
#                                         server: the close gate, wayland.test.mjs, or the case named)
#   walk.sh walk installed [1|2|3]       (under xvfb-run: cases 1 to 3 of walk.test.mjs, or the
#                                         ones named, on an installed program, OW_WALK_BIN the .deb's)
#   walk.sh views x11 | views x11-scale2 (under xvfb-run: views.mjs)
#   walk.sh views wayland                (a headless weston of its own, no X server)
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
. "$HERE/weston/weston.sh"
if [ "${2:-}" = wayland ]; then
  # the views' measure on weston as it was; the walk's close gate with the walk's seat
  # (never in a pipe: its exports and its pid would stay in the pipe's subshell)
  weston_up "$OW_WALK_EVIDENCE/weston-$1.log" "$([ "$1" = walk ] && echo seat)" >"$OW_WALK_EVIDENCE/weston-up.txt"
  cat "$OW_WALK_EVIDENCE/weston-up.txt" | tee -a "$OW_WALK_EVIDENCE/versions.txt"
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
  weston_down
  rm -f "$OW_WALK_ENV_FILE"
}
trap stop EXIT
for _ in $(seq 1 50); do curl -s -o /dev/null http://127.0.0.1:4444/status && break; sleep 0.2; done
cd "$HERE/.."
case "$1" in
  walk)
    t=walk/walk.test.mjs
    only=()
    tap="walk"
    [ "${2:-}" = wayland ] && t=walk/wayland.test.mjs && tap="wayland${3:+-$3}"
    # the update's Restart pressed while a close is under way (the deb job: OW_WALK_BIN the .deb's)
    [ "${2:-}" = update-gate ] && t=walk/update-gate.test.mjs && tap="update-gate"
    [ "${2:-}" = wayland ] && [ -n "${3:-}" ] && only=(--test-name-pattern="^(${3})\\. ")
    # an installed program (OW_WALK_BIN, the .deb's): the first screen, Explore and a world in a
    # folder, or the cases named (walk.sh walk installed 1: the first screen alone)
    [ "${2:-}" = installed ] && only=(--test-name-pattern="^(${3:-1|2|3})\\. ") && tap="walk-installed"
    node --test --test-concurrency=1 "${only[@]}" --test-reporter=spec --test-reporter-destination=stdout \
      --test-reporter=tap --test-reporter-destination="$OW_WALK_EVIDENCE/$tap.tap.txt" "$t"
    ;;
  views)
    node walk/views.mjs "$2"
    ;;
  *)
    echo "usage: walk.sh walk [wayland|installed|update-gate] | views x11|x11-scale2|wayland" >&2
    exit 2
    ;;
esac
