# Starting the OnlyWorlds desktop app (rung one)

Paths are relative to `desktop/`. Build first: `npm run build:shipped` and `npm run build:test` (in `desktop/`).

shipped exe: out/shipped/OnlyWorlds.exe
test exe: out/test/OnlyWorlds-test.exe
identifier: com.onlyworlds.desktop
data folder: %LOCALAPPDATA%\com.onlyworlds.desktop
hidden start: OW_DESKTOP_HIDDEN=1
attach shipped: WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=<port>

The shipped exe is started in place with no arguments. The test exe is what `npm run start:test` starts, with the environment it is given:
`OW_DESKTOP_TEST_GRANT` (the one fixture folder), `OW_DESKTOP_DEBUG_PORT` (the web view's debugging port), `OW_DESKTOP_DATA_DIR` (grants, vault and web view data),
`OW_DESKTOP_ONE_TRIP=1` (P10's one-trip read), `OW_DESKTOP_UPDATE_FEED` (the update pair's feed), `OW_DESKTOP_HIDDEN=1` (the hidden start). The shipped build reads none of them.
Both write `version <x.y.z>` to the file `OW_DESKTOP_VERSION_FILE` names, at every start.
The test build with `OW_DESKTOP_HIDDEN=1` starts every window of its own hidden: created, rendering and reachable by the debugging port, never shown and never focused (the owner's ruling, round B; measured by `suite/specs/hidden.spec.ts`). The shipped build reads no variable, so it has no hidden start.

On this machine, WebView2 does not read the attach variable from the environment. The suite attaches the same way through the WebView2 policy value
`HKLM\SOFTWARE\Policies\Microsoft\Edge\WebView2\AdditionalBrowserArguments`, named `OnlyWorlds.exe`, set for that start and removed afterwards (cover note, item 2).

Every native command the page can call (the main window only; the second window none), with the kind of each argument.
`token` is an opaque token the shell minted from a handle it made. `name` is one child name under a token's folder.
JSON arguments are named as the Rust parameters are (Tauri also accepts camelCase). The writer of a staged write is an id the shell gave out.

command: fs_child(token: token, name: name, kind: string(file|directory), create: bool)
command: fs_list(token: token)
command: fs_stat(token: token)
command: fs_read(token: token)
command: fs_tree(token: token)
command: fs_remove(token: token, name: name, recursive: bool)
command: fs_resolve(token: token, descendant: token)
command: fs_same(token: token, other: token)
command: fs_write_open(token: token, keep_existing: bool)
command: fs_write(writer: string @header, position: number @header, data: bytes @body)
command: fs_truncate(writer: string, size: number)
command: fs_write_abort(writer: string)
command: fs_write_close(writer: string)
command: pick_folder(start_in: string(desktop|documents|downloads|music|pictures|videos), start_in_token: token) picker
command: pick_save_file(suggested_name: name, filter_name: string, filter_exts: string)
command: vault_keep(token: token)
command: vault_load(token: token)
command: vault_drop(token: token)
command: shell_hash(hash: string)
command: shell_leave(outcome: string(saved|landing|failed), gen: number)
command: reveal_folder(token: token)
command: signin_listen()
command: signin_open(session: string, url: string)
command: signin_next(session: string)
command: signin_reply(session: string, accepted: bool)
command: signin_cancel(session: string)

No command takes a path. Every file-system argument is a token or one name under a token's folder, checked natively (separators, `.`, `..`, colon,
trailing dot or space, device names refused) and resolved through the disk, reparse points included, inside its grant.
`fs_tree` answers only in the test build with `OW_DESKTOP_ONE_TRIP=1`.
Round B's commands: `reveal_folder` opens Explorer at a folder inside a grant, named by its token (P16). The five `signin_*` commands are Sign in with OnlyWorlds' loopback road (P12): `signin_listen` binds `127.0.0.1` at a port picked at that moment and answers the session and the return address; `signin_open` opens only keel's own `/signin/authorize` page for the client `onlyworlds-desktop` that returns to that port (production's host; keel's test site in the test build); `signin_next` hands the page each request made on `/signin/callback` that carries `state` and `code` or `error`; `signin_reply` is the page's word on it (accepted closes the port); `signin_cancel` closes it. No `signin_*` argument is a path, and none reaches the file system.
The test build also reads `OW_DESKTOP_UPDATE_PRESS` (`restart` or `later`: P19's offer answered 5 s after it shows) and `OW_DESKTOP_SAVE_TO` (an absolute path: the save picker answers it as if the person chose it, through the same refusals, with no dialog). `shell_leave` answers only while the shell's close gate waits for the page.
