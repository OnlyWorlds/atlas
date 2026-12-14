#!/bin/sh
# The program WebKitWebDriver starts for each session (tauri-driver's `application`): the test
# build, with the environment the walk wrote for this start (OW_WALK_ENV_FILE, one file the walk
# rewrites before each session), as a child of this script, so its pid and its exit code reach the
# walk (WebKitWebDriver never reports either). The app's own output goes to its run folder.
set -a
. "$OW_WALK_ENV_FILE"
set +a
"$OW_WALK_BIN" "$@" >"$OW_WALK_RUN/app.log" 2>&1 &
child=$!
echo "$child" >"$OW_WALK_RUN/pid"
wait "$child"
echo "$?" >"$OW_WALK_RUN/exit.tmp"
mv "$OW_WALK_RUN/exit.tmp" "$OW_WALK_RUN/exit"
