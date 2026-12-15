#!/usr/bin/env bash
# Probe (never merged): pkexec with a graphical polkit agent in a logind session on a runner.
set -u
OUT=/tmp/owpk; mkdir -p "$OUT"; chmod 777 "$OUT"; trap "mkdir -p $RUNNER_TEMP/pk; cp -r $OUT/. $RUNNER_TEMP/pk/" EXIT
say() { echo "$*" | tee -a "$OUT/probe.txt"; }
say "polkit: $(dpkg-query -W -f='${Version}' policykit-1 2>&1); polkitd: $(systemctl is-active polkit 2>&1); pkexec: $(pkexec --version 2>&1)"
say "agents installed: $(ls /usr/lib/policykit-1-gnome/ 2>&1 | tr '\n' ' ') lxpolkit: $(command -v lxpolkit || echo absent)"
say "admin identities: $(cat /etc/polkit-1/localauthority.conf.d/*.conf 2>/dev/null | grep -i admin | tr '\n' ' ')"
U=owwalk
PW="$(openssl rand -hex 12)"
sudo useradd -m -s /bin/bash -G sudo "$U"
printf '%s:%s\n' "$U" "$PW" | sudo chpasswd
say "user $U made, in groups: $(id -nG "$U")"
Xvfb :99 -screen 0 1600x1000x24 -ac >"$OUT/xvfb.log" 2>&1 &
sleep 2
export DISPLAY=:99
cat >"$OUT/session.sh" <<'EOS'
#!/usr/bin/env bash
OUT="$1"; AGENT="$2"; TAG="$3"
{
  echo "whoami $(whoami) XDG_SESSION_ID=${XDG_SESSION_ID:-none} XDG_SESSION_CLASS=${XDG_SESSION_CLASS:-none}"
  echo "cgroup $(cat /proc/self/cgroup)"
  loginctl session-status "${XDG_SESSION_ID:-x}" 2>&1 | head -8
} >"$OUT/session-$TAG.txt" 2>&1
dbus-run-session -- bash -c '
  "$0" >"$1/agent-$2.log" 2>&1 &
  sleep 4
  echo "agent pid $!: $(ps -o comm= -p $! 2>&1)" >>"$1/session-$2.txt"
  pkexec /bin/true >>"$1/session-$2.txt" 2>&1
  echo $? >"$1/pk-$2.exit"
' "$AGENT" "$OUT" "$TAG"
EOS
chmod 755 "$OUT/session.sh"
run() { # agent tag answer
  sudo systemd-run --uid="$U" -p PAMName=login --setenv=DISPLAY=:99 --unit="ow-$2" --collect -- "$OUT/session.sh" "$OUT" "$1" "$2" 2>&1 | tee -a "$OUT/probe.txt"
  win=""
  for _ in $(seq 1 40); do win="$(xdotool search --onlyvisible --name 'Authenticat' 2>/dev/null | head -1)"; [ -n "$win" ] && break; sleep 0.5; done
  say "[$2] the dialog: ${win:-none} '$( [ -n "$win" ] && xdotool getwindowname "$win")'"
  import -window root "$OUT/$2-dialog.png"
  if [ -n "$win" ]; then
    xdotool mousemove --window "$win" 40 40; xdotool windowfocus "$win"; sleep 0.5
    if [ "$3" = ok ]; then printf '%s' "$PW" | xdotool type --file - ; sleep 0.3; xdotool key Return
    else xdotool key Escape; fi
  fi
  for _ in $(seq 1 30); do [ -f "$OUT/pk-$2.exit" ] && break; sleep 0.5; done
  import -window root "$OUT/$2-after.png"
  say "[$2] pkexec exit: $(cat "$OUT/pk-$2.exit" 2>/dev/null || echo none)"
  cat "$OUT/session-$2.txt" | tee -a "$OUT/probe.txt"
  say "[$2] agent log: $(head -c 600 "$OUT/agent-$2.log" 2>/dev/null)"
  sudo systemctl status "ow-$2" --no-pager 2>&1 | tail -15 | tee -a "$OUT/probe.txt"
  sudo systemctl stop "ow-$2" 2>/dev/null
}
run /usr/lib/policykit-1-gnome/polkit-gnome-authentication-agent-1 gnome-ok ok
run /usr/lib/policykit-1-gnome/polkit-gnome-authentication-agent-1 gnome-cancel cancel
command -v lxpolkit >/dev/null && run "$(command -v lxpolkit)" lx-ok ok
exit 0
