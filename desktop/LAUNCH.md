# Starting the OnlyWorlds desktop app (rung one, and job 2's window)

Paths are relative to `desktop/`. Build first: `npm run build:shipped` and `npm run build:test` (in `desktop/`). Each build's folder also holds the service's matching build (`onlyworlds-service.exe`, `node.exe`, `onlyworlds-service.mjs`, from `desktop/service/out/<kind>/`).
The tools in tabs: `desktop/tools.json` names each tool the app carries, with the address and the SHA-256 of its built page's archive: a file on a release of the tool's own repository or, for Tangle, of this one (`tool-tangle-6`, marked as a pre-release; it is no release of Atlas or of the app, and a new archive gets a new name). Both builds fetch it on Windows and stop when it is not there or is another one (`scripts/tools.mjs`). To build with a local copy instead, name it in `OW_TOOL_ARCHIVE_LITTLE_LENS=<path>`: its hash is still checked. No other build variable changes what is carried.
The test build carries one tool more, of the suite's own (`suite/planted/tool`, the tool `planted`): a small page with the mapper's policy, browser and commands, from which what the shell lets the mapper do is tried. It has a tab only when a start asks for it (`OW_DESKTOP_TEST_PLANTED=1`). In its place a start may ask for another (`OW_DESKTOP_TEST_PLANTED=game`; `suite/planted/game`, the tool `planted-game`): a page with Tangle's policy and commands, which counts its frames and its timers and keeps each word of its tab. What it counted it says by a picture it asks its own address for, and the shell writes that to `said.log` in the data folder, so it can be read with no debugging port open. The shipped build holds neither page, nor a switch, nor the capability (`bundle/test/b14-tools.test.mjs`).

shipped exe: out/shipped/OnlyWorlds.exe
test exe: out/test/OnlyWorlds-test.exe
identifier: com.onlyworlds.desktop
data folder: %LOCALAPPDATA%\com.onlyworlds.desktop
hidden start: OW_DESKTOP_HIDDEN=1
attach shipped: WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=<port>

The shipped exe is started in place with no arguments. The test exe is what `npm run start:test` starts, with the environment it is given:
`OW_DESKTOP_TEST_GRANT` (the one fixture folder), `OW_DESKTOP_DEBUG_PORT` (the web views' debugging port; the tools' own browser takes the next one, and the mapper's the one after it), `OW_DESKTOP_TEST_NET_LOG` (a file: the tools' browser writes its own network log there), `OW_DESKTOP_TEST_FAKE_MEDIA=1` (a tool's browser has a camera and a microphone of its own making), `OW_DESKTOP_TEST_PLANTED=1` (the suite's own tool has a tab too; `game`: its game has one), `OW_DESKTOP_TEST_PRESS` (a file: each change of its words is a press on the tab its last word names, made in the app's page as a click is), `OW_DESKTOP_TEST_HOLD_MAKE` (a file holding a number of ms: each tool's view made waits that long on the main thread first; how long each press waited for the tool that was left is in `heard.log` in the data folder, always), `OW_DESKTOP_DATA_DIR` (grants, vault and web view data),
`OW_DESKTOP_ONE_BY_ONE=1` (each file read in a call of its own, to measure `fs_read_many` against), `OW_DESKTOP_HIDDEN=1` (the hidden start: the whole window, both views), `OW_DESKTOP_OPEN_LOG_ONLY=1` (a link that leaves, Show folder and Show the file write a line to `opened.log` in the data folder and open nothing),
`OW_DESKTOP_SERVICE_EXE` (job 2: another program file to start as the service, and the one whose identity the shell checks the door against), `OW_DESKTOP_TEST_DRAWN` (a file holding `0` or `1`: the hidden window counted as minimized or restored, each change taken as a minimize or a restore is), `OW_DESKTOP_TEST_WORK_AREA` (`x,y,width,height` in device pixels: the work area the first window is fitted to, in place of its monitor's), `OW_DESKTOP_TEST_HOLD_HELLO` (a file holding a number of ms: each new connection to the service waits that long before its hello is queued, so a press can be pressed into a hand-over), `OW_DESKTOP_TEST_REFUSE_CONNECT` (a file holding a count: while it is above 0, each connect to the service takes one off and fails as a pipe that cannot be opened), `OW_DESKTOP_TEST_HOLD_CONNECT` (a file holding a number of ms: each connect to the service waits that long before it opens the pipe), `OW_DESKTOP_TEST_NO_MONITOR` (`1`: the monitor's read taken as failed, so the first window is not fitted, and `OW_DESKTOP_TEST_WORK_AREA` is not taken either), `OW_DESKTOP_TEST_HIDDEN_YES` (`1`: with the hidden start, a question of the shell's, written to `dialogs.log`, is answered with its yes, the answer that closes, in place of its no), `OW_DESKTOP_TEST_OFFER` (a version: the update's offer dialog for it is shown at the start, hidden start or not, with no feed and no update, and its answer written to `update.log` as `test offer: restart` or `test offer: later`; Restart starts the update's close gate, with nothing to install). The shipped build reads none of them.
Job 2: the test build keeps the service's data folder in `OW_DESKTOP_DATA_DIR`'s `service` (without it, in the data folder's `service`) and gives the service's pipe the suffix `desktop-test`, unless `OW_SERVICE_DATA_DIR` and `OW_SERVICE_PIPE` are set; every `OW_SERVICE_*` switch of its environment reaches the service it starts.
In job 2 the update check and its offer are not run (the updater stays switched off), and `OW_DESKTOP_UPDATE_FEED` and `OW_DESKTOP_UPDATE_PRESS` are not read.
Both write `version <x.y.z>` to the file `OW_DESKTOP_VERSION_FILE` names, at every start.
The test build with `OW_DESKTOP_HIDDEN=1` starts every window of its own hidden: created, rendering and reachable by the debugging port, never shown and never focused (the owner's ruling, round B; measured by `suite/specs/hidden.spec.ts`). The shipped build reads no variable, so it has no hidden start.

On this machine, WebView2 does not read the attach variable from the environment. The suite attaches the same way through the WebView2 policy value
`HKLM\SOFTWARE\Policies\Microsoft\Edge\WebView2\AdditionalBrowserArguments`, named `OnlyWorlds.exe`, set for that start and removed afterwards (cover note, item 2).

Job 2: one window with two web views. `atlas` is Atlas, at the same address as before (`http://tauri.localhost/index.html`), laid over the world side; `chrome` is the app's page, at
`http://owwindow.localhost/window/index.html` (title `OnlyWorlds`), filling the window. A check tells the two pages apart by address.
A tool in a tab (Windows only) is a third view, `tool-<id>`, made at the first press of its tab at an origin of its own (`http://owtool-little-lens.localhost/`) and laid on Atlas's rectangle. The view that is not on is hidden; until a tool has drawn its first frame it stands outside the window, and so does Atlas. A tool whose page's process ends, or whose page draws nothing for two minutes, is closed: Atlas is on again, the row says so, and the next press makes another. When no view has the keyboard then, focus goes to that tool's tab, at once or, with another window in front, when this one next comes there. A tool cannot close itself: `window.close()` does nothing in it, and a view whose window is gone all the same is found at the next press of its tab, which makes another.
The tools have a browser of their own: its data folder is `tools` in the app's, and it is started with `--host-resolver-rules="MAP * ~NOTFOUND"`. So a tool's worker is never heard by Atlas's view or the app's page, and no name is ever looked up for a tool. All tools share this one but the mapper, whose pictures are on the web: it has another of its own (`tools-mapper`), started with the shell's arguments and without that rule. As a second wall, a command whose request comes from another address than its view's own page is refused.
Nothing a tool's page sends leaves the app, a name included, but for one thing of the mapper's: it asks for a Map's picture at the address the Map names, as Atlas does (below). Every other tool's policy names no address but its own, and the shell answers each other request WebView2 asks it about itself, with 403 (`own_rules`, `src-tauri/src/tools.rs`), since WebView2 may ask for a page while it waits to hear that the navigation is refused. Those rules are set before the page is asked for. A `preconnect` or a `prerender` line, or a frame the page makes and sends elsewhere, finds no address to connect to, by name or by number. WebRTC, which asks no policy, is taken off its frames, and a navigation off its page is stopped before it starts (`bridge/shut.js`). No program is started for an address such as `ms-settings:`. Every permission is denied, and a `Permissions-Policy` header refuses, before anything is asked, what brings a chooser of the browser's or of Windows': the screen, a passkey, a USB, serial, HID or Bluetooth device, a payment, the camera, the microphone and the place. No service worker is ever installed: its script is answered with 404. The one road out is an address the tool opens at a press, `http` or `https` and not this computer's: it opens in the person's browser, and carries what its address holds.
So there are two walls against a request, the page's policy and the shell's 403, and in two places there is one, since WebView2 does not ask the shell about each request there (measured on GitHub's Windows runner, December 2026, WebView2 158). The first is around a new window, though every one is refused: a request begun within a few milliseconds of it goes unasked (at `https:`, around windows nobody pressed for, 56 of 60 fetches, by 5 ms later none), the refusal of one already on its way may not hold, and a prefetch line goes unasked until the page is loaded again. The second is the navigation of a sandboxed frame, which is not always asked about: with the policy planted open, in the suite's case that tries every road at once, it left 5 times of 6 at `https:` and 3 of 6 at `http:`, with a new window in the case or without; in cases with little else going on, none of 48. What in the crowd lets it out isn't known. The page's policy, which allows no frame, stops it. The page's policy stands alone there; in every tool's view but the mapper's the browser that finds no address stands beside it, and with Little Lens's policy planted open nothing left. In the app as it is nothing of Little Lens's was heard in 50 rounds, a pressed link among them, and of the mapper's nothing but that prefetch (below). Refusing the new window at once, with no deferral, was tried and does not help (60 of 60, at `https:`).
Tangle, a battle game, has a policy of its own (`style-src 'self' 'unsafe-inline'` and `media-src 'self'`, every other word as Little Lens has it): styles written into its page, and sounds of its own. It names no address more, and shares Little Lens's browser, which finds none. Both builds carry it on Windows, the third tool in `tools.json`. It keeps the battle in play in its own browser's store (`localStorage`, in `tools`): each time its tab goes off, at the app's close, every ten seconds of a running battle and at its end. At the next start with the same world open the battle stands where it stood, paused. It writes nothing to the folder itself: at a press on Record this battle it hands the battle to Atlas, which writes it there (`tool_record`, below), and says Recorded for as long as the battle's Event is in the folder. The suite tries it in `suite/window/tangle.spec.ts`.
The mapper shows a Map's picture. One on the web its page asks for itself: its policy lets a picture come from an `https:` address (`img-src 'self' https:`, every other word as the other tools have it), and the shell lets an `https:` request of its view through when WebView2 says it is for a picture, and no other. So whoever keeps the picture learns that somebody asked, and when; and by a cookie it set with an earlier answer, that it is the same app again. The page is served with `Referrer-Policy: no-referrer`, so the request does not name it; one the page makes with `crossorigin`, which a picture used in 3D needs, carries the page's origin (`Origin: http://owtool-mapper.localhost`), the same for everybody. A prefetch line to an `https:` address passes that policy too, since a prefetch may go where any one kind of request may; the shell refuses it, but after a new window it is not asked, and the prefetch then left 80 times of 80 (with no new window, none of 20). It names no page, carries the same cookie a picture's request does and no other, and says that it is a prefetch; the page can read nothing of its answer. This browser looks names up, so an address may be connected to before it is refused: seen for a frame, a sandboxed frame sent on and a `preconnect` line, and at `http:` for a `prerender` line, each with no request over it. A picture in the folder the shell hands over by the Map's id (`tool_picture`).
Every tool may ask to be told of its own tab (`window.owHost.onTab(cb)`), since its page sees it late: WebView2 calls a view hidden once it is, after Atlas's save and after another tool's first drawing, and with a debugging port open never. A hidden view makes no frame and turns its timers once a second (measured on GitHub's Windows runner with no debugging port, December 2026), so what runs by frames stands still by itself, and goes on by itself when it is back. `false` comes at the press on another tab, before Atlas is asked to save and before another tool's view is made: both wait until the page has heard, 100 ms at most. `true` comes once the tool's view has drawn again. A page begins with its tab on and is told only of a change, so nothing comes at its first opening, and never the same word twice. A callback set while the tab is off is told so at once; a page loaded again while it is off is told once it has loaded. When the app closes, or restarts for an update, a tool that is on is told `false` before Atlas is asked to save, and the app ends only when the page has heard, or after 1 s; what its callback has written to `localStorage` when it returns is there at the next start (tried at a close; an update's restart ends the app another way, and nobody has tried it there). What the callback only begins, a write to IndexedDB for one, is not waited for. A close that is held gives it its `true` again. An app that is killed says nothing to anybody.
A limit: a tool looks for changes by each file's size and time. On a drive that keeps times to two seconds (FAT32, for one), a second change of the same length within them is not seen until something else changes.

Every native command a page can call, with the kind of each argument; after each, the one view that may call it (`view: <command> atlas`, `view: <command> chrome`, `view: <command> tool` for each tool's own view, or `view: <command> tool-mapper` for the mapper's alone and `view: <command> tool-tangle` for Tangle's); the port's second windows call none.
`token` is an opaque token the shell minted from a handle it made; `tokens` is a list of them. `name` is one child name under a token's folder.
JSON arguments are named as the Rust parameters are (Tauri also accepts camelCase). The writer of a staged write is an id the shell gave out.

command: fs_child(token: token, name: name, kind: string(file|directory), create: bool)
view: fs_child atlas
command: fs_list(token: token)
view: fs_list atlas
command: fs_stat(token: token)
view: fs_stat atlas
command: fs_read(token: token)
view: fs_read atlas
command: fs_read_many(tokens: tokens)
view: fs_read_many atlas
command: fs_remove(token: token, name: name, recursive: bool)
view: fs_remove atlas
command: fs_resolve(token: token, descendant: token)
view: fs_resolve atlas
command: fs_same(token: token, other: token)
view: fs_same atlas
command: fs_write_open(token: token, keep_existing: bool)
view: fs_write_open atlas
command: fs_write(writer: string @header, position: number @header, data: bytes @body)
view: fs_write atlas
command: fs_truncate(writer: string, size: number)
view: fs_truncate atlas
command: fs_write_abort(writer: string)
view: fs_write_abort atlas
command: fs_write_close(writer: string)
view: fs_write_close atlas
command: pick_folder(start_in: string(desktop|documents|downloads|music|pictures|videos), start_in_token: token) picker
view: pick_folder atlas
command: pick_save_file(suggested_name: name, filter_name: string, filter_exts: string)
view: pick_save_file atlas
command: vault_keep(token: token)
view: vault_keep atlas
command: vault_load(token: token)
view: vault_load atlas
command: vault_drop(token: token)
view: vault_drop atlas
command: shell_hash(hash: string)
view: shell_hash atlas
command: shell_leave(outcome: string(saved|landing|failed), gen: number)
view: shell_leave atlas
command: reveal_folder(token: token)
view: reveal_folder atlas
command: signin_listen()
view: signin_listen atlas
command: signin_open(session: string, url: string)
view: signin_open atlas
command: signin_next(session: string)
view: signin_next atlas
command: signin_reply(session: string, accepted: bool)
view: signin_reply atlas
command: signin_cancel(session: string)
view: signin_cancel atlas

No command takes a path. Every file-system argument is a token or one name under a token's folder, checked natively (separators, `.`, `..`, colon,
trailing dot or space, device names refused) and resolved through the disk, reparse points included, inside its grant.
`fs_read_many` reads several files in one call, each checked and read as `fs_read` does it, and answers a row for each: the file's stat, the refusal `fs_read` would give, `later` (it did not fit in this answer, or its turn never came) or `slow` (it did not answer within a second: ask for it alone). At most 256 in one call.
Round B's commands: `reveal_folder` opens Explorer at a folder inside a grant, named by its token (P16). The five `signin_*` commands are Sign in with OnlyWorlds' loopback road (P12): `signin_listen` binds `127.0.0.1` at a port picked at that moment and answers the session and the return address; `signin_open` opens only keel's own `/signin/authorize` page for the client `onlyworlds-desktop` that returns to that port (production's host; keel's test site in the test build); `signin_next` hands the page each request made on `/signin/callback` that carries `state` and `code` or `error`; `signin_reply` is the page's word on it (accepted closes the port); `signin_cancel` closes it. No `signin_*` argument is a path, and none reaches the file system.
The test build also reads `OW_DESKTOP_SAVE_TO` (an absolute path: the save picker answers it as if the person chose it, through the same refusals, with no dialog). `shell_leave` answers only while the shell's close gate waits for the page.

Job 2's commands. `window_observed` takes one JSON body, `{"entry", "name", "browser", "vault"}`: the open world as the shell's script in the `atlas` view reads it (Atlas's registry entry id,
its name, whether it has no folder, and the value Atlas keeps under its handle key, which is the shell's own vault token); none of it is a path. `window_focus_other` is `F6` in Atlas.
The panel's commands each take and answer JSON (§8.3 of job 2's spec): the door's methods one for one, with the run's `started` beside the answer; `panel_show_file`'s `path` is allowed only inside a held world's folder.
The shell sends `chrome` alone the events `panel:state` and `panel:event`. Every state carries `sub`, which grows with each new subscription to the door; `tools`, the tools this build carries; `tab`, the one that is on (`atlas` or a tool's id); `opening`, while that tool has drawn nothing yet; `reads`, which grows each time a tool reads the open world again; `lost`, the tool that did not open or stopped, until the next press; and `unsaved`, while Atlas's save asked for at the last press is still to land, past its 1 s or after it failed.
`panel_tab` turns to a tab (with `id` the page sends `page`, when it was loaded, and `turn`, the press's place among its own, since presses sent close together may reach the shell in another order): Atlas is asked to save what waits, and the tool reads once that is done, or after 1 s. A write that was on its way already isn't waited for: while a tool is on, each `.json` file Atlas writes or removes makes it look again, once the writes have rested for 100 ms, or after 1 s while they go on. In one long run of writes each look doubles both waits, up to a rest of 1 s and 32 s in all. A tool that is not on is told nothing, and looks at its tab's next press. A save that failed is asked for again every 5 s until it lands or another press comes. `panel_focus_atlas` is `F6` in the app's page: it goes to the view that is on.
A tool's three commands take no argument. `tool_world` answers the folder world Atlas has open: `world.json` without its `api` block, the `.json` files under `elements/` and those directly in `spatial/map`, `spatial/pin`, `spatial/zone` and `spatial/marker` (the older layout), framed as `fs_read` frames its answer (`src-tauri/src/folder_world.rs`), or one of the states `none`, `gone`, `unreadable`. A file that another program holds, or that is over 64 MB, is named with no bytes; it is read again at each look, until three readings of the same folder ended so and the first is a minute old; the tool then keeps what it has until something changes. An answer with something missing, `unreadable` too, is also looked at again by itself, 2, 8 and 61 seconds after it, once each, and only while the tool is on. A folder that is there and cannot be listed, at a second try 100 ms later either, is named in `unlisted` (`["elements/character", "spatial/pin"]`, paths as in `files`, each standing for all that lies under it), and so is one whose listing broke off or that holds an entry nobody could look at; the files that were listed still come, the answer is read again as one with a file missing is, and the names are part of the stamp. The field is absent when there is none; a folder that is not there, or a link the shell refuses, is never named. `tool_stamp` answers the same without the files. `tool_focus_out` is `F6` in a tool.
The mapper has a fourth, `tool_picture`, by a capability of its own: the picture a Map of the open folder keeps in `media/`. `world` is the value `tool_world` gave and `id` the Map's; neither is a path. The Map is found as the SDK's folder reader finds it, and the file by the names the folder itself holds, each taken only as one plain name; a link is followed inside `media/` alone, and in every folder of the world one that names another computer, or leads there in the system's own words (`\Device\...`), is refused as it reads, before Windows is asked where it leads (`src-tauri/src/map_picture.rs`, `folder_world.rs`, `links.rs`). Atlas's own folder commands, Show the file, Show folder and the save picker go by the same rule: a link's words are read by the shell alone, and Windows is only ever given a path with no link on it (`links.rs` says why nobody may give it the one that was asked for). It answers `ok` with the kind, the width, the height and the bytes of a PNG, JPEG, WebP or GIF of at most 40 MB and 100 million pixels, or one of the states `none` (no such Map, no picture in the folder, or another world is open by now), `gone` (its file is not in the folder, or cannot be read now) and `refused` (another kind, too large, or a road out of `media/`).
Tangle has a fourth too, `tool_record` (`window.owHost.record(world, record)`), by a capability of its own, and it is answered only while its tab is on: one battle, which Atlas writes into the open folder as an Object, an Event and a Narrative, or as the last two when it had no turning point (`object` is then `null`, never left out). `world` is the value `tool_world` gave, `record` the three as one JSON text of at most 256 KB, `{"object", "event", "narrative"}`. The shell writes nothing (`src-tauri/src/record.rs`). It sends the text to Atlas's page once and asks for the answer by its number; Atlas's own door (`src/core/record-door.ts`) holds it to a closed list of fields and values, and writes each element once and never over. A link to a Character or a Location that is no more is left out, with that person's seat, once every file of that type could be read; when one could not, the answer is `failed`. The answer is `{ "state" }`: `written` (the folder's own listing holds all of it), `view_only`, `other` (another world is open), `none` (no folder world is), `gone` (the folder cannot be reached), `removed` (a part of this record was there and was taken away: nothing is written), `refused` (it is not on the list, or it is the thirty-first new one in one run of the app), `too_soon` (a new one within ten seconds of the last), `failed`, or `waiting`: after 30 s with no answer, at once while another record is on its way, and when a pin or a zone is in the person's hand in Atlas. A write that is on its way goes on, and the same ids asked again join it, or go on with one that broke off; they are never counted. A close waits for a write that has begun. In the page `record` is never rejected: a command that fails is `failed`.
A limit: a file under `media/` replaced by hand under its own name is not seen until something else in the world changes.

command: window_observed(observed: bytes @body)
view: window_observed atlas
command: window_focus_other()
view: window_focus_other atlas
command: panel_state()
view: panel_state chrome
command: panel_record(world: Option<string>, before: Option<number>, limit: Option<number>)
view: panel_record chrome
command: panel_problems(world: Option<string>)
view: panel_problems chrome
command: panel_disconnect(attachment: string)
view: panel_disconnect chrome
command: panel_answer(question: string, answer: string(allow|always|not_now))
view: panel_answer chrome
command: panel_allow_reset(name: string, world: string)
view: panel_allow_reset chrome
command: panel_reread(world: string)
view: panel_reread chrome
command: panel_stop()
view: panel_stop chrome
command: panel_start()
view: panel_start chrome
command: panel_connect(client: string(claude-code|codex|claude-desktop))
view: panel_connect chrome
command: panel_unconnect(client: string(claude-code|codex|claude-desktop))
view: panel_unconnect chrome
command: panel_connect_status()
view: panel_connect_status chrome
command: panel_setup()
view: panel_setup chrome
command: panel_show_file(path: path)
view: panel_show_file chrome
command: panel_focus_atlas()
view: panel_focus_atlas chrome
command: panel_tab(id: string(atlas|little-lens|mapper))
view: panel_tab chrome
command: tool_world()
view: tool_world tool
command: tool_stamp()
view: tool_stamp tool
command: tool_focus_out()
view: tool_focus_out tool
command: tool_picture(world: string, id: string)
view: tool_picture tool-mapper
command: tool_record(world: string, record: string)
view: tool_record tool-tangle
