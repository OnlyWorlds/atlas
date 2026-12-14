#!/usr/bin/env bash
# The probe: what a headless weston 9 offers for a close and a key, and whether walk-seat.so gives
# a real one. Prints everything; exits 0 always (a measure).
set -u
OUT="$RUNNER_TEMP/probe"; mkdir -p "$OUT"
echo "== weston $(weston --version 2>&1)"
echo "== weston's modules"; dpkg -L weston libweston-9-0 2>/dev/null | grep -E '\.so$'
echo "== any test plugin anywhere"; find / -name '*test*plugin*.so' -o -name 'weston-test*.so' 2>/dev/null | grep -v proc | head
echo "== pkg-config"; pkg-config --modversion libweston-9 libweston-desktop-9
gcc -shared -fPIC -Wall -o "$OUT/walk-seat.so" desktop/walk/weston/walk-seat.c $(pkg-config --cflags --libs libweston-9 libweston-desktop-9) ; echo "gcc exit $?"
export XDG_RUNTIME_DIR="$RUNNER_TEMP/xdg"; mkdir -p "$XDG_RUNTIME_DIR"; chmod 700 "$XDG_RUNTIME_DIR"
unset DISPLAY
eval "$(dbus-launch --sh-syntax)"
ctl() { python3 -c 'import socket,sys; s=socket.socket(socket.AF_UNIX); s.connect(sys.argv[1]); s.sendall(sys.argv[2].encode()+b"\n"); print(s.makefile().read(), end="")' "$OW_WESTON_WALK_SOCKET" "$1"; }

echo "== A: headless weston alone: its globals"
weston --backend=headless-backend.so --use-pixman --width=1600 --height=1000 --socket=wl-a --idle-time=0 >"$OUT/weston-a.log" 2>&1 &
WA=$!; sleep 2
WAYLAND_DISPLAY=wl-a wayland-info 2>&1 | grep -E "interface:|capabilities|name:" | sed 's/^/  /'
kill $WA; wait $WA 2>/dev/null

echo "== B: headless weston with walk-seat.so"
export OW_WESTON_WALK_SOCKET="$XDG_RUNTIME_DIR/walk-seat.sock"
weston --backend=headless-backend.so --use-pixman --width=1600 --height=1000 --socket=wl-b --idle-time=0 --debug --modules="$OUT/walk-seat.so" >"$OUT/weston-b.log" 2>&1 &
WB=$!; sleep 2
export WAYLAND_DISPLAY=wl-b
wayland-info 2>&1 | grep -E "wl_seat|capabilities|name:" | sed 's/^/  /'
echo "-- the GTK gate"
: >"$OUT/gate.log"
GDK_BACKEND=wayland python3 "$(dirname "$0")/gtk_gate.py" "$OUT/gate.log" >"$OUT/gate.out" 2>&1 &
G=$!; sleep 3
echo "list:"; ctl list
echo "close (1):"; ctl "close $G"; sleep 2
echo "list after the close:"; ctl list
echo "close while the dialog shows (expect refused):"; ctl "close $G"
echo "key Escape:"; ctl "key 1"; sleep 2
echo "list after Escape:"; ctl list
echo "alive: $(kill -0 $G 2>/dev/null && echo yes || echo no)"
(cd "$OUT" && weston-screenshooter; ls *.png 2>/dev/null)
echo "close (2):"; ctl "close $G"
for _ in $(seq 1 20); do kill -0 $G 2>/dev/null || break; sleep 0.5; done
wait $G; echo "gtk exit $?"
echo "-- gate.log"; cat "$OUT/gate.log"
echo "-- gate.out"; cat "$OUT/gate.out"
kill $WB; wait $WB 2>/dev/null
echo "-- weston-b.log"; cat "$OUT/weston-b.log" | tail -30

echo "== C: a second gate, Escape replaced by Return (the dialog's default), to show the key decides"
weston --backend=headless-backend.so --use-pixman --width=1600 --height=1000 --socket=wl-c --idle-time=0 --modules="$OUT/walk-seat.so" >"$OUT/weston-c.log" 2>&1 &
WC=$!; sleep 2
export WAYLAND_DISPLAY=wl-c
: >"$OUT/gate-c.log"
GDK_BACKEND=wayland python3 "$(dirname "$0")/gtk_gate.py" "$OUT/gate-c.log" >/dev/null 2>&1 &
G=$!; sleep 3
ctl "close $G"; sleep 2; ctl "key 28"; sleep 2
echo "alive after Return: $(kill -0 $G 2>/dev/null && echo yes || echo no)"; cat "$OUT/gate-c.log"
kill $G 2>/dev/null; kill $WC; wait $WC 2>/dev/null
exit 0
