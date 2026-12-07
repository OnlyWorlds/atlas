// B7b's verbs alone (the bundle job, §3, §2c, §8.10), with the test build: `connect release` and
// `connect restore` against stand-ins of the three AI apps, every path of the test's own
// (OW_SERVICE_DATA_DIR, OW_SERVICE_CLIENT_HOME, OW_SERVICE_CLIENT_PATH, all under TEMP). The stand-in
// `claude` is a script in the stand-in search path that writes its arguments to a file and exits as
// the check sets it.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readdirSync } from 'node:fs';
import { sandbox, installFrom, testBuild, verb, cleanup, put, read } from '../lib.mjs';
import { refuseClientVerb } from '../../service/test/lib/client-guard.mjs';
import { removeFolder } from '../../service/test/lib/links.mjs';

const boxes = [];
after(async () => { for (const sb of boxes) await cleanup(sb); });

const NAME = 'onlyworlds-local';
/** Claude Code's user-scope file, as a stand-in under the sandbox's own home. */
const CLAUDE_CODE_FILE = '.claude' + '.json';

/** The stand-ins: Codex's file, Claude Desktop's (roaming, and a package's when `pkg`), Claude Code's, and `claude`. */
function standIns(sb, { pkg = false, desktopIn = ['roaming'], claudeExit = 0 } = {}) {
  const home = join(sb.client, 'home');
  const exe = sb.exe;
  put(join(home, '.codex', 'config.toml'), `# mine\n[mcp_servers.other-one]\ncommand = "a.exe"\n\n[mcp_servers.${NAME}]\ncommand = '${exe}'\nargs = ["mcp"]\n\n[mcp_servers.other-two]\ncommand = "b.exe"\n`);
  const desk = {
    roaming: join(sb.client, 'roaming', 'Claude', 'claude_desktop_config.json'),
    pkg: join(sb.client, 'local', 'Packages', 'Claude_test', 'LocalCache', 'Roaming', 'Claude', 'claude_desktop_config.json'),
  };
  for (const f of pkg ? ['pkg', 'roaming'] : ['roaming']) {
    const servers = { 'other-one': { command: 'a.exe' }, 'other-two': { command: 'b.exe', args: [] } };
    if (desktopIn.includes(f)) servers[NAME] = { command: exe, args: ['mcp'] };
    put(desk[f], JSON.stringify({ mcpServers: servers, keep: 1 }, null, 2) + '\n');
  }
  put(join(home, CLAUDE_CODE_FILE), JSON.stringify({ mcpServers: { [NAME]: { command: exe, args: ['mcp'] }, other: {} } }));
  setClaude(sb, claudeExit);
  return { home, desk, codex: join(home, '.codex', 'config.toml'), args: join(sb.dir, 'claude-args.txt') };
}
function setClaude(sb, exit) {
  put(join(sb.path, 'claude.cmd'), `@echo off\r\necho %*>> "${join(sb.dir, 'claude-args.txt')}"\r\nexit /b ${exit}\r\n`);
}
const reconnect = (sb) => join(sb.data, 'reconnect.json');
const holds = (p) => existsSync(p) && read(p).includes(NAME);

function setup(name, opts) {
  const sb = sandbox(name);
  boxes.push(sb);
  installFrom(sb, testBuild());
  return { sb, s: standIns(sb, opts) };
}

test('B7b: the refusal: release and restore never run without the test\'s own client folders', () => {
  const env = { ...process.env };
  delete env.OW_SERVICE_CLIENT_HOME;
  delete env.OW_SERVICE_CLIENT_PATH;
  assert.throws(() => refuseClientVerb(['connect', 'release'], env), /refused/);
  assert.throws(() => refuseClientVerb(['connect', 'restore'], { ...env, OW_SERVICE_CLIENT_HOME: process.env.USERPROFILE, OW_SERVICE_CLIENT_PATH: process.env.USERPROFILE }), /refused/);
  assert.doesNotThrow(() => refuseClientVerb(['connect', 'status'], env));
});

test('B-S1: the refusal also wants the data folder: no OW_SERVICE_DATA_DIR of the test\'s own, no release or restore', () => {
  const sb = sandbox('b7b-guard-data');
  boxes.push(sb);
  const env = { ...sb.env };
  delete env.OW_SERVICE_DATA_DIR;
  // the client folders are the test's own, the data folder is not set: the person's reconnect.json would be read and written
  assert.throws(() => refuseClientVerb(['connect', 'release'], env), /OW_SERVICE_DATA_DIR/);
  assert.throws(() => refuseClientVerb(['connect', 'restore'], { ...env, OW_SERVICE_DATA_DIR: join(process.env.LOCALAPPDATA, 'OnlyWorlds', 'service') }), /OW_SERVICE_DATA_DIR/);
  assert.doesNotThrow(() => refuseClientVerb(['connect', 'release'], sb.env));
});

test('B7b: release unconnects all three, keeps every other server, and remembers them with service_running', () => {
  const { sb, s } = setup('b7b-rel');
  const r = verb(sb, ['connect', 'release', '--service-running']);
  assert.equal(r.code, 0, r.stdout);
  assert.deepEqual(r.json, { released: ['claude-code', 'codex', 'claude-desktop'], failed: [], kept: true });
  assert.match(read(s.args), /^mcp remove onlyworlds-local --scope user\s*$/m);
  assert.equal(holds(s.codex), false);
  for (const kept of [/other-one/, /other-two/, /# mine/]) assert.match(read(s.codex), kept);
  const d = JSON.parse(read(s.desk.roaming));
  assert.deepEqual(Object.keys(d.mcpServers), ['other-one', 'other-two']);
  assert.equal(d.keep, 1);
  const f = JSON.parse(read(reconnect(sb)));
  assert.deepEqual(Object.keys(f).sort(), ['clients', 'service_running', 'written']);
  assert.deepEqual(f.clients, ['claude-code', 'codex', 'claude-desktop']);
  assert.equal(f.service_running, true);
  assert.ok(Math.abs(Date.parse(f.written) - Date.now()) < 60000, f.written);
});

test('B7b: with no AI app connected the file is still written, its clients empty', () => {
  const sb = sandbox('b7b-none');
  boxes.push(sb);
  installFrom(sb, testBuild());
  const r = verb(sb, ['connect', 'release']);
  assert.equal(r.code, 0, r.stdout);
  assert.deepEqual(r.json, { released: [], failed: [], kept: true });
  const f = JSON.parse(read(reconnect(sb)));
  assert.deepEqual(f.clients, []);
  assert.equal(f.service_running, false);
});

test('B7b: Claude Desktop with the entry in one of its two files is released from that file', () => {
  const { sb, s } = setup('b7b-half', { pkg: true, desktopIn: ['pkg'] });
  assert.equal(verb(sb, ['connect', 'status']).json.clients.find((c) => c.client === 'claude-desktop').connected, false, 'read as not connected');
  const r = verb(sb, ['connect', 'release']);
  assert.ok(r.json.released.includes('claude-desktop'), r.stdout);
  assert.equal(holds(s.desk.pkg), false, 'the half entry is gone');
  assert.equal(holds(s.desk.roaming), false);
});

test('B7b: restore within the hour connects each again, removes the file, and says launch', () => {
  const { sb, s } = setup('b7b-rest');
  verb(sb, ['connect', 'release', '--service-running']);
  writeFileSync(s.args, '');
  const r = verb(sb, ['connect', 'restore']);
  assert.equal(r.code, 0, r.stdout);
  assert.deepEqual(r.json, { restored: ['claude-code', 'codex', 'claude-desktop'], failed: [], dropped: [], launch: true, stale: false });
  assert.equal(existsSync(reconnect(sb)), false, 'removed when its list is empty');
  assert.equal(holds(s.codex), true);
  assert.equal(holds(s.desk.roaming), true);
  assert.match(read(s.args), /mcp add --transport stdio --scope user onlyworlds-local -- /);
  // a second restore has nothing to do
  assert.deepEqual(verb(sb, ['connect', 'restore']).json, { restored: [], failed: [], dropped: [], launch: false, stale: false });
});

test('B7b: without service_running, restore says no launch', () => {
  const { sb } = setup('b7b-nolaunch');
  verb(sb, ['connect', 'release']);
  assert.equal(verb(sb, ['connect', 'restore']).json.launch, false);
});

test('B7b: a client not found is dropped and leaves the file; one whose connect fails stays in it', () => {
  const { sb, s } = setup('b7b-drop');
  verb(sb, ['connect', 'release', '--service-running']);
  removeFolder(join(s.home, '.codex')); // Codex gone: not found
  setClaude(sb, 1); // claude's connect fails
  const r = verb(sb, ['connect', 'restore']);
  assert.deepEqual(r.json.dropped, ['codex'], r.stdout);
  assert.deepEqual(r.json.restored, ['claude-desktop']);
  assert.deepEqual(r.json.failed.map((f) => f.client), ['claude-code']);
  assert.equal(r.json.launch, true);
  const f = JSON.parse(read(reconnect(sb)));
  assert.deepEqual(f.clients, ['claude-code'], 'the failed one stays; the dropped one left');
  assert.equal(f.service_running, true);
});

test('B7b: a client release failed on is named in failed and never written to the file', () => {
  const { sb } = setup('b7b-relfail', { claudeExit: 1 });
  const r = verb(sb, ['connect', 'release']);
  assert.deepEqual(r.json.failed.map((f) => f.client), ['claude-code'], r.stdout);
  assert.deepEqual(r.json.released, ['codex', 'claude-desktop']);
  assert.deepEqual(JSON.parse(read(reconnect(sb))).clients, ['codex', 'claude-desktop']);
});

test('B7b: a file past the hour is removed unread: nothing reconnected, no launch, stale', () => {
  const { sb, s } = setup('b7b-stale');
  verb(sb, ['connect', 'release', '--service-running']);
  const f = JSON.parse(read(reconnect(sb)));
  f.written = new Date(Date.now() - 61 * 60 * 1000).toISOString();
  writeFileSync(reconnect(sb), JSON.stringify(f));
  const r = verb(sb, ['connect', 'restore']);
  assert.deepEqual(r.json, { restored: [], failed: [], dropped: [], launch: false, stale: true });
  assert.equal(existsSync(reconnect(sb)), false);
  assert.equal(holds(s.codex), false, 'nothing reconnected');
});

test('B7b: the hooks never read reconnect.json themselves', () => {
  const hooks = readFileSync(new URL('../../src-tauri/nsis/hooks.nsh', import.meta.url), 'utf8');
  const code = hooks.split(/\r?\n/).filter((l) => !/^\s*;/.test(l)).join('\n');
  assert.equal(/reconnect\.json/i.test(code), false, 'a hook names reconnect.json');
  assert.equal(/FileOpen|FileRead|ReadINIStr|nsJSON/i.test(code), false, 'a hook reads a file');
});

test('B-S2: a client there but not connected is left alone: nothing run, nothing removed, nothing recorded', () => {
  const sb = sandbox('b7b-present');
  boxes.push(sb);
  installFrom(sb, testBuild());
  const home = join(sb.client, 'home');
  const files = {
    codex: join(home, '.codex', 'config.toml'),
    desk: join(sb.client, 'roaming', 'Claude', 'claude_desktop_config.json'),
    code: join(home, CLAUDE_CODE_FILE),
  };
  put(files.codex, '[mcp_servers.other-one]\ncommand = "a.exe"\n');
  put(files.desk, JSON.stringify({ mcpServers: { 'other-one': { command: 'a.exe' } } }, null, 2) + '\n');
  put(files.code, JSON.stringify({ mcpServers: { other: {} } }));
  setClaude(sb, 0);
  const before = Object.fromEntries(Object.entries(files).map(([k, p]) => [k, readFileSync(p)]));
  const r = verb(sb, ['connect', 'release']);
  assert.deepEqual(r.json, { released: [], failed: [], kept: true }, r.stdout);
  assert.equal(existsSync(join(sb.dir, 'claude-args.txt')), false, 'claude was not run');
  for (const [k, p] of Object.entries(files)) assert.ok(readFileSync(p).equals(before[k]), `${k} as it was`);
  assert.deepEqual(JSON.parse(read(reconnect(sb))).clients, []);
});

test('B-S3: a failed write of reconnect.json still lists what was released, with kept false', () => {
  const { sb, s } = setup('b7b-keptfail');
  mkdirSync(reconnect(sb)); // a folder where the file goes: the swap fails
  const r = verb(sb, ['connect', 'release', '--service-running']);
  assert.equal(r.code, 1, 'an error, as the write failed');
  assert.deepEqual(r.json, { released: ['claude-code', 'codex', 'claude-desktop'], failed: [], kept: false }, r.stdout);
  assert.equal(holds(s.codex), false, 'what was released stays released, and the output says so');
  assert.deepEqual(require_tmp_left(sb), [], 'no temporary file left beside it');
});

test('gate 1 note: Claude Desktop taken out of one of its files and not the other is recorded, and restore writes it back to both', () => {
  const { sb, s } = setup('b7b-desk-part', { pkg: true, desktopIn: ['pkg', 'roaming'], apps: ['claude-desktop'] });
  chmodSync(s.desk.pkg, 0o444); // the package's file cannot be written: it keeps the entry
  try {
    const r = verb(sb, ['connect', 'release']);
    assert.ok(r.json.released.includes('claude-desktop'), r.stdout);
    assert.ok(r.json.failed.some((f) => f.client === 'claude-desktop'), 'the file that kept it is said');
    assert.ok(JSON.parse(read(reconnect(sb))).clients.includes('claude-desktop'), 'recorded for the restore');
    assert.equal(holds(s.desk.roaming), false);
    assert.equal(holds(s.desk.pkg), true);
  } finally {
    chmodSync(s.desk.pkg, 0o666);
  }
  const back = verb(sb, ['connect', 'restore']);
  assert.ok(back.json.restored.includes('claude-desktop'), back.stdout);
  assert.equal(holds(s.desk.roaming), true);
  assert.equal(holds(s.desk.pkg), true);
});

function require_tmp_left(sb) {
  return readdirSync(sb.data).filter((n) => n.startsWith('reconnect.json.') && n.endsWith('.tmp'));
}

test('gate 2, note 1: the service\'s LAUNCH.md names release\'s output as it is', () => {
  const launch = readFileSync(new URL('../../service/LAUNCH.md', import.meta.url), 'utf8');
  assert.ok(launch.includes('`{"released":[…],"failed":[{"client":…,"code":…}],"kept":true|false}`'), 'the shape, kept beside released and failed');
  assert.match(launch, /exits 1 when `kept` is false/);
  assert.match(launch, /released from some of its files and not others is listed in both/);
});

test('gate 3, note 4: LAUNCH.md says when release writes reconnect.json, as it is: at every run, kept saying whether the write succeeded', () => {
  const launch = readFileSync(new URL('../../service/LAUNCH.md', import.meta.url), 'utf8').replace(/\s+/g, ' ');
  assert.ok(!launch.includes('always writes `reconnect.json`'), 'no "always writes": a write can fail (kept false)');
  assert.match(launch, /`connect release` unconnects every AI app that is connected, then writes `reconnect.json` `\{"clients", "service_running", "written"\}` at every run, none connected included \(`kept` below says whether that write succeeded\)/);
});
