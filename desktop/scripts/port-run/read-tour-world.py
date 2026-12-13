"""Is the tour's world kept in the app's browser storage, as Atlas reads it at a start?

Usage: read-tour-world.py <the app's data folder> <the world's name> [<its folder's name>]

Reads two things a start leaves behind, never the window's title (the title comes from Atlas's
registry, which lives in localStorage, so it can name a world whose files browser storage lost):

- Atlas's registry (`atlas_worlds_registry`) from WebKit's localStorage file for the app's origin
  (`localstorage/tauri_localhost_0.localstorage`, SQLite, copied first so its journal is read and
  nothing of the app's is written): exactly one entry with the world's name, kept in this browser,
  with no `cleared_at` (the mark Atlas's start sets on a world whose folder browser storage lost);
- WebKit's origin private file system under `storage/`: exactly one origin folder, and in it
  exactly one `FileSystem/browser-worlds/<the entry's folder>` holding files;
- with a folder's name given, that the entry's folder is that one: the very world an earlier start
  made, not one made again. (Atlas's tour, resumed at a start that finds its world's folder gone,
  makes the world again under the same name and a new folder, and its title reads as before.)

Prints what it read, one fact a line, and exits 0 when all hold, 1 otherwise.
"""
import glob
import json
import os
import shutil
import sqlite3
import sys
import tempfile

data, name = sys.argv[1], sys.argv[2]
same = sys.argv[3] if len(sys.argv) > 3 else None
ok = True


def say(line):
    print(line)


def bad(line):
    global ok
    ok = False
    print("NOT: " + line)


# the registry, from a copy of the localStorage database and its journal
db = os.path.join(data, "localstorage", "tauri_localhost_0.localstorage")
entry = None
if not os.path.exists(db):
    bad(f"no localStorage file at {db}")
else:
    tmp = tempfile.mkdtemp()
    for f in glob.glob(db + "*"):
        shutil.copy(f, tmp)
    con = sqlite3.connect(os.path.join(tmp, os.path.basename(db)))
    rows = con.execute("SELECT value FROM ItemTable WHERE key = ?", ("atlas_worlds_registry",)).fetchall()
    con.close()
    shutil.rmtree(tmp, ignore_errors=True)
    if not rows:
        bad("no atlas_worlds_registry in localStorage")
    else:
        raw = rows[0][0]
        text = raw.decode("utf-16-le") if isinstance(raw, bytes) else raw
        worlds = json.loads(text).get("worlds", [])
        named = [w for w in worlds if w.get("name") == name]
        say(f"registry: {len(worlds)} world(s), {len(named)} named {name}")
        if len(named) != 1:
            bad(f"{len(named)} registry entries named {name} (want 1)")
        else:
            entry = named[0]
            say(f"entry: where={entry.get('where')} demo={entry.get('demo')} folder={(entry.get('folder') or {}).get('folder_name')} cleared_at={entry.get('cleared_at')}")
            if entry.get("cleared_at"):
                bad(f"the entry is marked cleared at {entry['cleared_at']}: browser storage lost its folder")
            if entry.get("where") != "browser":
                bad(f"the entry is kept {entry.get('where')!r}, not in this browser")
            if same and (entry.get("folder") or {}).get("folder_name") != same:
                bad(f"the entry's folder is {(entry.get('folder') or {}).get('folder_name')!r}, not {same!r}: the world was made again, not kept")

# the origin private file system
storage = os.path.join(data, "storage")
origins = [d for d in glob.glob(os.path.join(storage, "*")) if os.path.isdir(d)]
say(f"origin folders in browser storage: {len(origins)}")
if len(origins) != 1:
    bad(f"{len(origins)} origin folders (want 1)")
worlds = glob.glob(os.path.join(storage, "*", "*", "FileSystem", "browser-worlds", "*"))
say(f"world folders in browser storage: {[os.path.basename(w) for w in worlds]}")
want = (entry or {}).get("folder", {}).get("folder_name")
mine = [w for w in worlds if os.path.basename(w) == want]
if len(worlds) != 1 or len(mine) != 1:
    bad(f"the world folders are {[os.path.basename(w) for w in worlds]}, not exactly the entry's {want!r}")
else:
    files = [f for _, _, fs in os.walk(mine[0]) for f in fs]
    say(f"files in {os.path.basename(mine[0])}: {len(files)}")
    if not files:
        bad("the world's folder holds no file")

sys.exit(0 if ok else 1)
