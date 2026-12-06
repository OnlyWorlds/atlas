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
`onlyworlds-service.mjs` (the glue and `@onlyworlds/sdk` 4.227.1 in one file). Cargo's build folder is
`CARGO_TARGET_DIR`, outside the repository.

- `onlyworlds-service.exe` with no argument is the service; `mcp` is the bridge; any other word is a verb
  (`--help` lists them). `--version` prints `version <x.y.z>`.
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
- `npm test` runs the checks that need no Windows (S1, S9, S10 over the stand-in pipe; S11's writers);
  `npm run test:windows` runs the rest against `out/test/`.
