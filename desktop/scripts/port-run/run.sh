#!/usr/bin/env bash
# The desktop-port job's small run, on macOS or Linux: the shell's test build started with the
# stand-in page (index.html, probe.js) as its Atlas, a visible window, and its own press of each
# script dialog's OK after 1.5 s. Proves on the runner:
# - the page's alert(), confirm() and prompt() come back with the dialog's answer (OK; the prompt's
#   default kept), so the shell's own dialogs answered them, titled "OnlyWorlds";
# - a reload the page asks for after a click, with a `beforeunload` that asks, is asked by the
#   shell's own leave dialog ("Reload anyway?", titled "OnlyWorlds"), pressed Reload, and the page
#   loads again (`&left=reload`);
# - macOS: Cmd+Q, handed to the main menu as a key-down, quits through the close gate: the gate's
#   flush ran (`&gate=ran` in the address) and the app ended by itself with code 0;
# - macOS, a second start: `terminate:` sent to the application (as the Dock's Quit, a log-out or
#   AppleScript's `quit` sends it) is answered Later, the close gate runs while AppKit waits (tao's
#   own main-thread tasks still run in that wait), and its outcome replies yes: the app quits with
#   no Cancel;
# - macOS, a third start: the same `terminate:` with an unsaved change the test build holds: the
#   shell's question shows as a sheet inside AppKit's wait, is pressed "Keep the window open", the
#   reply is no and the app stays (alive 10 s later); a second `terminate:`, the change let go,
#   then quits through the gate with a yes;
# - macOS, a fourth start: the same `terminate:`, with the gate's start throwing an Objective-C
#   exception once (`OW_DESKTOP_TEST_GATE_RAISES`) after it holds the gate: the exception is caught
#   in the shell's own run-loop block, the gate's ceiling runs again and asks inside AppKit's wait,
#   pressed keep, the reply is no and the app stays; the second `terminate:` quits with a yes.
# - macOS, a fifth start: the same `terminate:` with an unsaved change, and the gate's question
#   throwing an Objective-C exception once where its modal runs (`OW_DESKTOP_TEST_ASK_RAISES`),
#   after the gate is answered: caught on the main thread, counted as keeping the work, the reply
#   is no and the app stays; the second `terminate:`, the change let go, quits with a yes.
# - macOS, a sixth start: the same, with the exception thrown from inside the question's modal
#   once it shows (`OW_DESKTOP_TEST_ASK_RAISES_IN_MODAL`): read 0.9 s in, the sheet is attached
#   and AppKit's modal runs; the throw leaves `runModal` for the shell's catch, and after it no
#   sheet is attached, no modal session runs and no other window shows (first read on run
#   49047356268, now held); a sheet still attached 8 s after the quit would be pressed keep. The
#   reply is no, the app stays, and the second `terminate:` quits with a yes.
# Usage: run.sh <the test build's binary>
set -u
BIN="$1"
OS="$(uname -s)"
XPID=""
if [ "$OS" = Linux ]; then
  Xvfb :99 -screen 0 1600x1000x24 >/dev/null 2>&1 &
  XPID=$!
  export DISPLAY=:99
  sleep 2
  eval "$(dbus-launch --sh-syntax)"
fi
export OW_DESKTOP_TEST_DIALOG_PRESS=1500 NO_AT_BRIDGE=1
fail=0

# one start: its name, then its variables (NAME=value ...)
run_once() {
  local name="$1"
  shift
  # a fresh folder of its own each run (nothing removed: the runner's temp folder goes with the job)
  local data
  data="$(mktemp -d "${RUNNER_TEMP:-/tmp}/ow-port-run-$name.XXXXXX")"
  local started
  started="$(date +%s)"
  env OW_DESKTOP_DATA_DIR="$data" "$@" "$BIN" >"$data/stdout.log" 2>&1 &
  local app=$!
  for _ in $(seq 1 90); do
    grep -q '#probe=' "$data/address" 2>/dev/null && break
    kill -0 "$app" 2>/dev/null || break
    sleep 1
  done
  if [ "$name" = terminate-unsaved ] || [ "$name" = terminate-raise ] || [ "$name" = terminate-ask-raise ] || [ "$name" = terminate-modal-raise ]; then
    # the first terminate: comes at 20 s and is answered no (unsaved: at once; raise: after the
    # gate's ceiling, near 32 s); a few seconds after that the app must still run
    local alive_at=30
    [ "$name" = terminate-raise ] && alive_at=40
    while [ $(($(date +%s) - started)) -lt $alive_at ]; do sleep 1; done
    if kill -0 "$app" 2>/dev/null; then echo "alive after the no: yes" >"$data/alive.log"; else echo "alive after the no: no" >"$data/alive.log"; fi
  fi
  if [ "$OS" = Darwin ]; then
    # the quit comes so many seconds after the start; the gate's flush, then the app ends by itself
    for _ in $(seq 1 90); do
      kill -0 "$app" 2>/dev/null || break
      sleep 1
    done
  else
    # Linux: the click through the X server, in the middle of the app's window, once the page is
    # ready for it (macOS: the test build clicks, OW_DESKTOP_TEST_LEAVE_CLICK)
    for _ in $(seq 1 60); do
      grep -q 'ready=click' "$data/address" 2>/dev/null && break
      kill -0 "$app" 2>/dev/null || break
      sleep 1
    done
    sleep 1
    local win
    win="$(xdotool search --onlyvisible --name 'OnlyWorlds' 2>/dev/null | head -1)"
    if [ -n "$win" ]; then
      local WIDTH=0 HEIGHT=0 X=0 Y=0 SCREEN=0 WINDOW=0
      eval "$(xdotool getwindowgeometry --shell "$win")"
      xdotool mousemove --window "$win" $((WIDTH / 2)) $((HEIGHT / 2)) click 1
      echo "clicked window $win at $((WIDTH / 2)),$((HEIGHT / 2)) of ${WIDTH}x${HEIGHT}" >"$data/click.log"
    else
      echo "no window found to click" >"$data/click.log"
    fi
    # the leave dialog and the page loaded again
    for _ in $(seq 1 60); do
      grep -q 'left=reload' "$data/address" 2>/dev/null && break
      kill -0 "$app" 2>/dev/null || break
      sleep 1
    done
  fi
  local code
  if kill -0 "$app" 2>/dev/null; then
    [ "$OS" = Darwin ] && { echo "FAIL ($name): the app did not end after the quit"; fail=1; }
    kill "$app" 2>/dev/null
    wait "$app" 2>/dev/null
    code=stopped
  else
    wait "$app"
    code=$?
  fi
  echo "===== $name"
  for f in address script-dialogs.log dialogs.log menu.log alive.log click.log stdout.log; do
    echo "--- $f"
    cat "$data/$f" 2>/dev/null || echo "(none)"
    echo
  done
  echo "--- exit: $code"
  python3 - "$data" "$OS" "$code" "$name" <<'PY' || fail=1
import json, sys, urllib.parse
data, os_name, code, name = sys.argv[1:5]
bad = []
try:
    addr = open(f"{data}/address", encoding="utf-8").read().strip()
except OSError:
    addr = ""
head, _, rest = addr.partition("#probe=")
probe, *marks = rest.split("&")
try:
    got = json.loads(urllib.parse.unquote(probe))
except ValueError:
    got = None
want = {"alert": "ok", "confirm": True, "prompt": "Moppetopia"}
if got != want:
    bad.append(f"the page's calls came back {got!r}, not {want!r}")
shown = []
try:
    for line in open(f"{data}/script-dialogs.log", encoding="utf-8"):
        j = json.loads(line)
        if "kind" in j:
            shown.append(j)
except OSError:
    pass
kinds = [j["kind"] for j in shown]
leaves = name == "quit-key" or os_name == "Linux"
want_kinds = ["alert", "confirm", "prompt"] + (["leave"] if leaves else [])
if kinds != want_kinds:
    bad.append(f"the shell showed {kinds!r}, not {want_kinds!r}")
if any(j.get("title") != "OnlyWorlds" for j in shown):
    bad.append("a dialog was not titled OnlyWorlds")
if any("localhost" in (j.get("title") or "") for j in shown):
    bad.append("a dialog's title holds the page's address")
if leaves:
    if "left=reload" not in marks:
        bad.append("the page did not load again after the leave dialog")
    leave = [j for j in shown if j["kind"] == "leave"]
    if leave and not leave[0].get("ok"):
        bad.append("the leave dialog was not answered Reload")
try:
    menu = open(f"{data}/menu.log", encoding="utf-8").read()
except OSError:
    menu = ""
if os_name == "Darwin":
    if "gate=ran" not in marks:
        bad.append("the close gate's flush did not run before the app ended")
    if "should-terminate added=Some(true)" not in menu:
        bad.append("applicationShouldTerminate: was not added to the application's delegate")
    if name == "quit-key" and "cmd-q handled=true" not in menu:
        bad.append("the main menu did not take Cmd+Q")
    if name.startswith("terminate"):
        lines = menu.splitlines()
        if "terminate: sent" not in menu:
            bad.append("terminate: was not sent")
        if "should-terminate: later, through the gate" not in menu:
            bad.append("terminate: was not answered Later through the gate")
        if any(l.startswith("should-terminate: cancel") for l in lines):
            bad.append("a terminate: was answered Cancel")
        if "tao: a main-thread task ran (a quit waiting: true)" not in menu:
            bad.append("no main-thread task of tao's ran while AppKit waited")
        replies = [l for l in lines if l.startswith("reply: ")]
        want_replies = (["reply: no, the app stays"] if name in ("terminate-unsaved", "terminate-raise", "terminate-ask-raise", "terminate-modal-raise") else []) + ["reply: yes, the app quits"]
        if replies != want_replies:
            bad.append(f"the replies were {replies!r}, not {want_replies!r}")
    if name == "terminate-raise":
        # NIT-C: the exception thrown in the gate's start is caught in the run loop's block, the
        # gate's ceiling starts again, and its question comes inside AppKit's wait
        for want in ("the gate's start throws an exception (the test build)",
                     "exception caught in a block of the run loop",
                     "the gate's ceiling started again after the exception"):
            if want not in menu:
                bad.append(f"menu.log lacks {want!r}")
    if name == "terminate-ask-raise":
        # S1: the exception thrown inside the gate's question, where its modal runs, is caught there
        # and counts as keeping the work: the reply is no, `running` goes, and the second quit passes
        for want in ("the gate's question throws an exception (the test build)",
                     "exception caught in the gate's question"):
            if want not in menu:
                bad.append(f"menu.log lacks {want!r}")
        if "the shell's question shown as a sheet" in menu:
            bad.append("the question showed, though it was to throw before it did")
    if name == "terminate-modal-raise":
        # SHOULD-4: the exception thrown inside the question's modal reaches the shell's catch, and
        # the sheet is gone from the window after it (nothing left to press)
        for want in ("the gate's question will throw inside its modal (the test build)",
                     "sheet before the throw: attached, visible true",
                     "modal window before the throw: running",
                     "exception caught in the gate's question",
                     "sheet after the exception: none attached",
                     "modal window after the exception: none",
                     "other windows showing after the exception: 0"):
            if want not in menu:
                bad.append(f"menu.log lacks {want!r}")
        if "pressed: keep" in menu:
            bad.append("a sheet was still attached after the exception, and was pressed")
        for l in menu.splitlines():
            if l.startswith("sheet ") or "exception caught" in l or "pressed: keep" in l:
                print(f"READ ({name}): {l}")
    if name in ("terminate-unsaved", "terminate-raise"):
        if not any("the shell's question shown as a sheet (a quit waiting: true); pressed: keep" in l for l in menu.splitlines()):
            bad.append("the shell's question was not shown and pressed inside AppKit's wait")
    if name in ("terminate-unsaved", "terminate-raise", "terminate-ask-raise", "terminate-modal-raise"):
        try:
            alive = open(f"{data}/alive.log", encoding="utf-8").read()
        except OSError:
            alive = ""
        if "alive after the no: yes" not in alive:
            bad.append("the app did not stay after the reply no")
    if code != "0":
        bad.append(f"the app ended with {code}, not 0")
for b in bad:
    print(f"FAIL ({name}):", b)
if not bad:
    print(f"PASS ({name}): every check of the small run held")
sys.exit(1 if bad else 0)
PY
}

if [ "$OS" = Darwin ]; then
  run_once quit-key OW_DESKTOP_TEST_LEAVE_CLICK=1 OW_DESKTOP_TEST_QUIT_KEY_MS=30000
  run_once terminate OW_DESKTOP_TEST_TERMINATE_MS=20000
  run_once terminate-unsaved OW_DESKTOP_TEST_TERMINATE_MS=20000 OW_DESKTOP_TEST_UNSAVED=1 OW_DESKTOP_TEST_TERMINATE_AGAIN_MS=40000
  run_once terminate-raise OW_DESKTOP_TEST_TERMINATE_MS=20000 OW_DESKTOP_TEST_GATE_RAISES=1 OW_DESKTOP_TEST_TERMINATE_AGAIN_MS=50000
  run_once terminate-ask-raise OW_DESKTOP_TEST_TERMINATE_MS=20000 OW_DESKTOP_TEST_UNSAVED=1 OW_DESKTOP_TEST_ASK_RAISES=1 OW_DESKTOP_TEST_TERMINATE_AGAIN_MS=40000
  run_once terminate-modal-raise OW_DESKTOP_TEST_TERMINATE_MS=20000 OW_DESKTOP_TEST_UNSAVED=1 OW_DESKTOP_TEST_ASK_RAISES_IN_MODAL=1 OW_DESKTOP_TEST_TERMINATE_AGAIN_MS=40000
else
  run_once dialogs
fi
[ -n "$XPID" ] && kill "$XPID" 2>/dev/null
exit "$fail"
