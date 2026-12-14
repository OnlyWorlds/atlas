# A headless weston for the Linux walk and the update's Wayland run, sourced (bash):
#   . desktop/walk/weston/weston.sh
#   weston_up <log file> [seat]    weston 9 headless (pixman, 1600x1000), DISPLAY unset,
#                                  WAYLAND_DISPLAY and XDG_RUNTIME_DIR exported; with `seat`, the
#                                  walk's module too (walk-seat.c, built here with gcc against
#                                  libweston-9-dev): a seat with a keyboard and the compositor's own
#                                  close, reached on OW_WESTON_WALK_SOCKET (lib/wl.mjs)
#   weston_down                    stops the weston weston_up started (by its pid)
# Without the module a headless weston has no seat at all (no keyboard, no pointer) and no way for
# one program to close another's window (the probe, run 49355242822).
WESTON_HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
WESTON_PID=""

weston_up() {
  local log="$1" mods=()
  unset DISPLAY
  export XDG_RUNTIME_DIR="${RUNNER_TEMP:-/tmp}/walk-xdg-$$"
  mkdir -p "$XDG_RUNTIME_DIR"
  chmod 700 "$XDG_RUNTIME_DIR"
  export WAYLAND_DISPLAY=wayland-walk
  if [ "${2:-}" = seat ]; then
    local so="${RUNNER_TEMP:-/tmp}/walk-seat.so"
    # shellcheck disable=SC2046
    if ! gcc -shared -fPIC -Wall -o "$so" "$WESTON_HERE/walk-seat.c" $(pkg-config --cflags --libs libweston-9 libweston-desktop-9); then
      echo "walk-seat.c did not build (libweston-9-dev installed?)" >&2
      return 1
    fi
    export OW_WESTON_WALK_SOCKET="$XDG_RUNTIME_DIR/walk-seat.sock"
    mods=(--modules="$so")
  fi
  # --debug lets weston-screenshooter take the picture; pixman draws without a GPU
  weston --backend=headless-backend.so --use-pixman --width=1600 --height=1000 --socket="$WAYLAND_DISPLAY" --idle-time=0 --debug "${mods[@]}" >"$log" 2>&1 &
  WESTON_PID=$!
  local up=no
  for _ in $(seq 1 50); do
    if [ -S "$XDG_RUNTIME_DIR/$WAYLAND_DISPLAY" ] && { [ "${2:-}" != seat ] || [ -S "$OW_WESTON_WALK_SOCKET" ]; }; then up=up; break; fi
    sleep 0.2
  done
  echo "weston $(weston --version 2>&1 | head -1), pid $WESTON_PID, socket $XDG_RUNTIME_DIR/$WAYLAND_DISPLAY: $up${OW_WESTON_WALK_SOCKET:+, the seat on $OW_WESTON_WALK_SOCKET}"
  [ "$up" = up ]
}

weston_down() {
  [ -n "$WESTON_PID" ] || return 0
  kill "$WESTON_PID" 2>/dev/null
  wait "$WESTON_PID" 2>/dev/null
  WESTON_PID=""
}
