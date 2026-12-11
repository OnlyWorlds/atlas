#!/usr/bin/env bash
# The desktop-port job's small run, on macOS or Linux: the shell's test build started with the
# stand-in page (index.html, probe.js) as its Atlas, a visible window, and its own press of each
# script dialog's OK after 1.5 s. Proves on the runner:
# - the page's alert(), confirm() and prompt() come back with the dialog's answer (OK; the prompt's
#   default kept), so the shell's own dialogs answered them, titled "OnlyWorlds";
# - macOS: Cmd+Q, handed to the main menu as a key-down, quits through the close gate: the gate's
#   flush ran (`&gate=ran` in the address) and the app ended by itself with code 0.
# Usage: run.sh <the test build's binary>
set -u
BIN="$1"
# a fresh folder of its own each run (nothing removed: the runner's temp folder goes with the job)
DATA="$(mktemp -d "${RUNNER_TEMP:-/tmp}/ow-port-run.XXXXXX")"
export OW_DESKTOP_DATA_DIR="$DATA" OW_DESKTOP_TEST_DIALOG_PRESS=1500 NO_AT_BRIDGE=1
OS="$(uname -s)"
XPID=""
if [ "$OS" = Linux ]; then
  Xvfb :99 -screen 0 1600x1000x24 >/dev/null 2>&1 &
  XPID=$!
  export DISPLAY=:99
  sleep 2
  eval "$(dbus-launch --sh-syntax)"
else
  export OW_DESKTOP_TEST_QUIT_KEY_MS=30000
fi

"$BIN" >"$DATA/stdout.log" 2>&1 &
APP=$!
fail=0
for _ in $(seq 1 90); do
  grep -q '#probe=' "$DATA/address" 2>/dev/null && break
  kill -0 "$APP" 2>/dev/null || break
  sleep 1
done

if [ "$OS" = Darwin ]; then
  # the Cmd+Q comes 30 s after the start; the gate's flush, then the app ends by itself
  for _ in $(seq 1 90); do
    kill -0 "$APP" 2>/dev/null || break
    sleep 1
  done
fi
if kill -0 "$APP" 2>/dev/null; then
  [ "$OS" = Darwin ] && { echo "FAIL: the app did not end after Cmd+Q"; fail=1; }
  kill "$APP" 2>/dev/null
  wait "$APP" 2>/dev/null
  code=stopped
else
  wait "$APP"
  code=$?
fi
[ -n "$XPID" ] && kill "$XPID" 2>/dev/null

for f in address script-dialogs.log dialogs.log menu.log stdout.log; do
  echo "--- $f"
  cat "$DATA/$f" 2>/dev/null || echo "(none)"
  echo
done
echo "--- exit: $code"

python3 - "$DATA" "$OS" "$code" <<'PY' || fail=1
import json, sys, urllib.parse
data, os_name, code = sys.argv[1], sys.argv[2], sys.argv[3]
bad = []
try:
    addr = open(f"{data}/address", encoding="utf-8").read().strip()
except OSError:
    addr = ""
head, _, rest = addr.partition("#probe=")
probe, _, tail = rest.partition("&")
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
if kinds != ["alert", "confirm", "prompt"]:
    bad.append(f"the shell showed {kinds!r}, not alert, confirm, prompt")
if os_name == "Linux" and any(j.get("title") != "OnlyWorlds" for j in shown):
    bad.append("a dialog was not titled OnlyWorlds")
if any("localhost" in (j.get("title") or "") for j in shown):
    bad.append("a dialog's title holds the page's address")
if os_name == "Darwin":
    if tail != "gate=ran":
        bad.append("the close gate's flush did not run before the app ended")
    try:
        menu = open(f"{data}/menu.log", encoding="utf-8").read()
    except OSError:
        menu = ""
    if "cmd-q handled=true" not in menu:
        bad.append("the main menu did not take Cmd+Q")
    if code != "0":
        bad.append(f"the app ended with {code}, not 0")
for b in bad:
    print("FAIL:", b)
if not bad:
    print("PASS: every check of the small run held")
sys.exit(1 if bad else 0)
PY
exit "$fail"
