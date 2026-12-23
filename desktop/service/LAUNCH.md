shipped exe: desktop/service/out/shipped/onlyworlds-service.exe
test exe: desktop/service/out/test/onlyworlds-service.exe
data folder: %LOCALAPPDATA%\OnlyWorlds\service
pipe: \\.\pipe\onlyworlds.service.<SID>
held list: held.json
allow list: allow.json
stopped state: state.json
pause points: service-start,token-written,state-temp-written,state-swapped,settings-before-swap

# How to start what job 1 built

Build from `desktop/service/`: `npm ci`, then `npm run build:shipped` and `npm run build:test`. Each lands
in `out/shipped/` or `out/test/` as three files: `onlyworlds-service.exe`, `node.exe` (Node v26.14.0,
the official Windows x64 build, its SHA-256 checked against that release's `SHASUMS256.txt`) and
`onlyworlds-service.mjs` (the glue and `@onlyworlds/sdk` 4.237.0 in one file). Cargo's build folder is
`CARGO_TARGET_DIR`, outside the repository.

- `onlyworlds-service.exe` with no argument is the service; `mcp` is the bridge; any other word is a verb
  (`--help` lists them). `--version` prints `version <x.y.z>`: `OW_SERVICE_VERSION` as it was at compile
  time (desktop/scripts/build.mjs sets it to the version it gives the app), else Cargo.toml's.
- From the bundle job on, the installer's hooks run five verbs of the installed file, `status`, `quit`,
  `launch`, `connect release [--service-running]` and `connect restore`; their JSON as the service's
  §8.4 gives them, and `reconnect.json` and the two verbs' output as the bundle job's §8.10 gives them,
  are a contract: a later installer runs this version's verbs, and a later upgrade this version's
  uninstaller.
- `connect release` unconnects every AI app that is connected, then writes `reconnect.json`
  `{"clients", "service_running", "written"}` at every run, none connected included (`kept` below
  says whether that write succeeded); it prints
  `{"released":[…],"failed":[{"client":…,"code":…}],"kept":true|false}` and exits 1 when `kept` is false
  (the file could not be written: what was released is still listed, and will not come back by itself).
  A client released from some of its files and not others is listed in both `released` and `failed`.
  `connect restore` connects again what a file written within the hour lists, and prints
  `{"restored", "failed", "dropped", "launch", "stale"}`.
- At each start the service deletes `onlyworlds-service.exe.old-<n>` and `node.exe.old-<n>` beside its
  program once nothing holds them (an install renames a held program file so), naming each in its log;
  and in its data folder, each kept file's temporary file `<name>.<pid>.tmp` left by a process killed
  mid-write, once no process of that id is running.
- The test build reads the switches of spec §8.3 (`OW_SERVICE_DATA_DIR`, `OW_SERVICE_PIPE`,
  `OW_SERVICE_NO_TRAY`, `OW_SERVICE_ASK`, `OW_SERVICE_CLIENT_HOME`, `OW_SERVICE_CLIENT_PATH`,
  `OW_SERVICE_HOLD_OPEN_MS`, `OW_SERVICE_SLOW_SNAPSHOT_MS`, `OW_SERVICE_PAUSE`); the shipped build reads
  none of them. The test build also has the verb `door-sddl <n>`: it opens `n` connections to the door
  together, sends nothing on them, and prints each instance's access list as read back (S3, D1).
- The kept files are JSON: `held.json` `{"worlds": [{"folder", "id", "name"}]}`, `allow.json`
  `{"always": [{"name", "world"}]}`, `state.json` `{"stopped": <bool>}`. A kept file that does not read at
  a start is renamed `<name>.unreadable-<instant>` and named in `status`'s `set_aside`.
- A settings write of `connect` keeps the path of the file it is writing beside the settings file in
  `connect-pending` while it exists; the file beside it is named `<settings file>.onlyworlds-<pid>.tmp`.
- The test build also makes `out/test-tools/ow-jobrun.exe` (S7's job objects; never in a build's
  folder). `node scripts/plant.mjs [<id> ...]` plants section 6's faults one by one and logs to
  `measurements/planted.jsonl`; `measurements/s14.json` is S14's last measure.
- `scripts/fetch-node.mjs` keeps `NODE_SHA256` beside `NODE_VERSION`: a node.exe, the cached one
  included, is used only when its hash equals that and the release's `SHASUMS256.txt`.
- `test/fixtures/s1-calls.json` is S1's key at `@onlyworlds/sdk` 4.237.0; `s1-calls-4.227.1.json` the old
  one, kept as the control; `scripts/make-s1-key.mjs` made both and is never run by the build or the checks.
- A whole read of a world goes through no link: the SDK's reader names the files, and each is read only
  when the file that was opened is the one at its own place in the world, else the read starts again. A
  file that is gone at its turn and there again after is read again; with the world's own folder away the
  read fails, and the service tries later. One thing is left, since Node opens a file by its path alone: a
  link put in, taken out and put in again between the single steps of one file's reading
  (`src/glue/glue.js`, `readUnlinked`; `test/anywhere/whole-read.test.mjs`, `OW_WHOLE_ROUNDS` for more rounds).
- `npm test` runs the checks that need no Windows (S1, S9, S10 over the stand-in pipe; S11's writers);
  `npm run test:windows` runs the rest against `out/test/`.
