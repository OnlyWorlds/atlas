// S11. Connect changes one entry (spec §2l). Every run points `connect` at a stand-in home and a
// stand-in command folder of the sandbox's own (OW_SERVICE_CLIENT_HOME, OW_SERVICE_CLIENT_PATH):
// no real AI app's file is read or written, and no real command is run.
// Also S6's last line: `connect status` starts no process.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { EXE, sandbox, verb, sleep, waitFor, standIn, readJsonLines } from '../lib/harness.mjs';

const CODEX = [
  '# Codex settings, kept by hand',
  'model = "gpt-5"',
  'approval_policy = "on-request"  # ask first',
  '',
  '[mcp_servers.onlyworlds]',
  '# the hosted door',
  'command = "npx"',
  'args = ["-y", "mcp-remote", "https://onlyworlds.com/mcp"]',
  'startup_timeout_sec = 120',
  '',
  '[mcp_servers.other]',
  "command = 'C:\\tools\\other.exe'",
  'args = []',
  '',
  '[profiles.fast]',
  'model = "gpt-5-mini" # quick',
  '',
];

const DESKTOP = {
  mcpServers: {
    onlyworlds: { command: 'npx', args: ['-y', 'mcp-remote', 'https://onlyworlds.com/mcp'] },
    other: { command: 'C:\\x.exe', args: [], env: { K: 'v' } },
  },
  globalShortcut: 'Ctrl+Space',
  zeta: [1, 2.5, { a: null }],
};

function codexFile(sb) { return join(sb.client, 'home', '.codex', 'config.toml'); }

function listAll(dir, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) listAll(p, out); else out.push(p);
  }
  return out;
}

function noCopiesLeft(sb) {
  const left = listAll(sb.dir).filter((p) => p.includes('.onlyworlds-') || p.endsWith('connect-pending'));
  assert.deepEqual(left, [], 'no copy of a settings file is left anywhere');
}

for (const eol of ['\n', '\r\n']) {
  test(`codex by its file (${eol === '\n' ? 'LF' : 'CRLF'}): everything but onlyworlds-local stays; unconnect means what it meant`, () => {
    const sb = sandbox('s11-codex');
    mkdirSync(join(sb.client, 'home', '.codex'), { recursive: true });
    const orig = CODEX.join(eol);
    writeFileSync(codexFile(sb), orig);
    const r = verb(sb, ['connect', 'codex']);
    assert.equal(r.code, 0, r.stdout);
    assert.equal(r.json.connected, true);
    assert.equal(r.json.changed, true);
    assert.equal(r.json.by, 'file');
    assert.equal(r.json.restart, true);
    const after = readFileSync(codexFile(sb), 'utf8');
    // every other line, comment and its order as they were: the file is the old one, then the entry
    assert.ok(after.startsWith(orig), 'the original text is untouched');
    const added = after.slice(orig.length);
    assert.equal(added, `${eol}[mcp_servers.onlyworlds-local]${eol}command = '${EXE}'${eol}args = ["mcp"]${eol}`);
    // a second connect changes nothing
    const again = verb(sb, ['connect', 'codex']);
    assert.equal(again.json.changed, false);
    assert.equal(readFileSync(codexFile(sb), 'utf8'), after);
    assert.equal(verb(sb, ['connect', 'status']).json.clients.find((c) => c.client === 'codex').connected, true);
    const un = verb(sb, ['unconnect', 'codex']);
    assert.equal(un.code, 0, un.stdout);
    // the blank line connect put before it stays: the file means what it meant
    assert.equal(readFileSync(codexFile(sb), 'utf8'), orig + eol);
    noCopiesLeft(sb);
  });
}

test('codex: an entry written inline or by dotted keys, and a broken file, are left byte for byte', () => {
  const sb = sandbox('s11-codex-bad');
  mkdirSync(join(sb.client, 'home', '.codex'), { recursive: true });
  for (const text of [
    '[mcp_servers]\nonlyworlds-local = { command = "x" }\n',
    '[mcp_servers]\nonlyworlds-local.command = "x"\n',
    'model = "gpt-5"\n[mcp_servers.onlyworlds\ncommand = 1\n',
  ]) {
    writeFileSync(codexFile(sb), text);
    const before = readFileSync(codexFile(sb));
    const r = verb(sb, ['connect', 'codex']);
    assert.equal(r.code, 1);
    assert.equal(r.json.error.code, 'settings_unreadable');
    assert.deepEqual(readFileSync(codexFile(sb)), before, 'untouched, byte for byte');
  }
  noCopiesLeft(sb);
});

test('codex: no .codex folder changes nothing and says so', () => {
  const sb = sandbox('s11-codex-none');
  const r = verb(sb, ['connect', 'codex']);
  assert.equal(r.code, 0);
  assert.equal(r.json.found, false);
  assert.equal(r.json.changed, false);
  assert.ok(!existsSync(join(sb.client, 'home', '.codex')));
});

test('claude-desktop: every other key and value kept, as JSON values; unconnect gives the file back', () => {
  const sb = sandbox('s11-desktop');
  const dir = join(sb.client, 'roaming', 'Claude');
  mkdirSync(dir, { recursive: true });
  const f = join(dir, 'claude_desktop_config.json');
  writeFileSync(f, JSON.stringify(DESKTOP));
  const r = verb(sb, ['connect', 'claude-desktop']);
  assert.equal(r.code, 0, r.stdout);
  assert.equal(r.json.where, f);
  const after = JSON.parse(readFileSync(f, 'utf8'));
  const want = structuredClone(DESKTOP);
  want.mcpServers['onlyworlds-local'] = { command: EXE, args: ['mcp'] };
  assert.deepEqual(after, want);
  assert.ok(readFileSync(f, 'utf8').includes('\n  "mcpServers": {'), 'written with 2-space indentation');
  assert.deepEqual(Object.keys(after), Object.keys(DESKTOP), 'keys in their order');
  const un = verb(sb, ['unconnect', 'claude-desktop']);
  assert.equal(un.code, 0);
  assert.deepEqual(JSON.parse(readFileSync(f, 'utf8')), DESKTOP);
  // a broken file is untouched
  writeFileSync(f, '{"mcpServers": {');
  const before = readFileSync(f);
  const b = verb(sb, ['connect', 'claude-desktop']);
  assert.equal(b.json.error.code, 'settings_unreadable');
  assert.deepEqual(readFileSync(f), before);
  noCopiesLeft(sb);
});

test('claude-desktop: each shape of install writes the files of section 2l and no other', () => {
  const shapes = {
    'roaming alone': { roaming: true, packages: [] },
    'a package alone': { roaming: false, packages: ['Claude_pzs8sxrjxfjjc'] },
    'both, and two packages': { roaming: true, packages: ['Claude_aaaa', 'Claude_pzs8sxrjxfjjc'] },
  };
  for (const [shape, s] of Object.entries(shapes)) {
    const sb = sandbox('s11-shape');
    const want = [];
    for (const p of s.packages) {
      mkdirSync(join(sb.client, 'local', 'Packages', p), { recursive: true });
      want.push(join(sb.client, 'local', 'Packages', p, 'LocalCache', 'Roaming', 'Claude', 'claude_desktop_config.json'));
    }
    // a decoy: not a Claude package
    mkdirSync(join(sb.client, 'local', 'Packages', 'Other_1234'), { recursive: true });
    if (s.roaming) {
      mkdirSync(join(sb.client, 'roaming', 'Claude'), { recursive: true });
      want.push(join(sb.client, 'roaming', 'Claude', 'claude_desktop_config.json'));
    }
    const before = listAll(sb.client);
    const r = verb(sb, ['connect', 'claude-desktop']);
    assert.equal(r.code, 0, `${shape}: ${r.stdout}`);
    assert.equal(r.json.connected, true, shape);
    assert.deepEqual(Array.isArray(r.json.where) ? r.json.where : [r.json.where], want, `${shape}: every path written, in the order found`);
    const made = listAll(sb.client).filter((p) => !before.includes(p));
    assert.deepEqual(made.sort(), [...want].sort(), `${shape}: those files and no other`);
    for (const w of want) assert.deepEqual(JSON.parse(readFileSync(w, 'utf8')), { mcpServers: { 'onlyworlds-local': { command: EXE, args: ['mcp'] } } });
    assert.equal(verb(sb, ['connect', 'status']).json.clients.find((c) => c.client === 'claude-desktop').connected, true);
    noCopiesLeft(sb);
  }
  const none = sandbox('s11-shape-none');
  const r = verb(none, ['connect', 'claude-desktop']);
  assert.equal(r.json.found, false);
  assert.match(r.json.copy, /setup$/);
});

async function pausedConnect(sb, file, onPause) {
  const env = { ...sb.env, OW_SERVICE_PAUSE: 'settings-before-swap' };
  const p = spawn(EXE, ['connect', 'codex'], { env, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
  let out = '';
  p.stdout.on('data', (d) => { out += d; });
  const done = new Promise((r) => p.on('exit', r));
  const dir = join(file, '..');
  for (let round = 0; round < 2; round++) {
    const seen = await Promise.race([
      waitFor(() => readdirSync(dir).some((f) => f.includes('.onlyworlds-')), 15000, 'the file beside it').then(() => true),
      done.then(() => false),
    ]);
    if (!seen) break;
    onPause(round);
    writeFileSync(join(sb.data, 'go-settings-before-swap'), '');
    await waitFor(() => !existsSync(join(sb.data, 'go-settings-before-swap')) || !readdirSync(dir).some((f) => f.includes('.onlyworlds-')), 15000, 'the pause to pass');
    await sleep(100);
  }
  const code = await done;
  return { code, json: JSON.parse(out.trim().split(/\r?\n/).pop()) };
}

test('a file changed by another writer while the write is held is never overwritten', async () => {
  const sb = sandbox('s11-race');
  mkdirSync(join(sb.client, 'home', '.codex'), { recursive: true });
  const f = codexFile(sb);
  writeFileSync(f, CODEX.join('\n'));
  // changed once: the work starts over, and the other writer's line is kept
  const r1 = await pausedConnect(sb, f, (round) => { if (round === 0) writeFileSync(f, readFileSync(f, 'utf8') + '# another writer\n'); });
  assert.equal(r1.code, 0, JSON.stringify(r1.json));
  const t1 = readFileSync(f, 'utf8');
  assert.ok(t1.includes('# another writer\n'), "the other writer's change stands");
  assert.ok(t1.includes('[mcp_servers.onlyworlds-local]'));
  // changed at both tries: it gives up, and the file is the other writer's
  verb(sb, ['unconnect', 'codex']);
  let last = '';
  const r2 = await pausedConnect(sb, f, (round) => { last = readFileSync(f, 'utf8') + `# writer ${round}\n`; writeFileSync(f, last); });
  assert.equal(r2.code, 1);
  assert.equal(r2.json.error.code, 'settings_changed');
  assert.equal(readFileSync(f, 'utf8'), last, 'not overwritten');
  noCopiesLeft(sb);
});

test("a program path with an apostrophe gives a config.toml that still reads", () => {
  const sb = sandbox('s11-apos');
  mkdirSync(join(sb.client, 'home', '.codex'), { recursive: true });
  writeFileSync(codexFile(sb), CODEX.join('\n'));
  const dir = join(sb.dir, "O'Brien's tools");
  mkdirSync(dir, { recursive: true });
  const exe = join(dir, 'onlyworlds-service.exe');
  copyFileSync(EXE, exe);
  const run = (args) => {
    const x = spawnExe(exe, args, sb.env);
    return x;
  };
  const c = run(['connect', 'codex']);
  assert.equal(c.code, 0, c.stdout);
  const t = readFileSync(codexFile(sb), 'utf8');
  const basic = '"' + exe.replace(/\\/g, '\\\\') + '"';
  assert.ok(t.includes(`command = ${basic}`), 'a basic string with its escapes');
  // it reads: the program's own TOML reader finds the entry naming this program
  const s = run(['connect', 'status']);
  assert.equal(s.json.clients.find((x) => x.client === 'codex').connected, true);
});

import { spawnSync } from 'node:child_process';
function spawnExe(exe, args, env) {
  const r = spawnSync(exe, args, { env, encoding: 'utf8', windowsHide: true });
  let json = null;
  try { json = JSON.parse(r.stdout.trim().split(/\r?\n/).pop()); } catch { /* none */ }
  return { code: r.status, json, stdout: r.stdout };
}

test('claude-code by its command: remove when there, then add, in the data folder; codex never run', () => {
  const sb = sandbox('s11-claude');
  const runs = standIn(sb, 'claude');
  const codexRuns = standIn(sb, 'codex');
  writeFileSync(join(sb.client, 'home', '.claude.json'), JSON.stringify({ numStartups: 3, mcpServers: { 'onlyworlds-local': { command: 'old.exe', args: ['mcp'] } } }));
  const r = verb(sb, ['connect', 'claude-code']);
  assert.equal(r.code, 0, r.stdout);
  assert.equal(r.json.by, 'command');
  assert.equal(r.json.connected, true);
  const lines = readJsonLines(runs);
  assert.equal(lines.length, 2, lines.join('\n'));
  const [rm, add] = lines.map((l) => l.split('|'));
  assert.equal(rm[0].trim(), 'mcp remove onlyworlds-local --scope user');
  assert.equal(add[0].trim(), `mcp add --transport stdio --scope user onlyworlds-local -- ${EXE.includes(' ') ? `"${EXE}"` : EXE} mcp`);
  assert.equal(rm[1].toLowerCase(), sb.data.toLowerCase(), 'run in the data folder');
  assert.equal(add[1].toLowerCase(), sb.data.toLowerCase());
  assert.equal(readJsonLines(codexRuns).length, 0, 'codex is never run');
  // no entry there: only add
  writeFileSync(join(sb.client, 'home', '.claude.json'), JSON.stringify({ numStartups: 3 }));
  verb(sb, ['connect', 'claude-code']);
  assert.equal(readJsonLines(runs).length, 3);
  // a command that fails ends the road
  standIn(sb, 'claude', { exit: 1, log: runs });
  const f = verb(sb, ['connect', 'claude-code']);
  assert.equal(f.code, 1);
  assert.equal(f.json.error.code, 'command_failed');
});

test('claude-code not found: nothing changed, the add command for the person', () => {
  const sb = sandbox('s11-claude-none');
  const r = verb(sb, ['connect', 'claude-code']);
  assert.equal(r.code, 0);
  assert.equal(r.json.found, false);
  assert.match(r.json.copy, /^claude mcp add --transport stdio --scope user onlyworlds-local -- .+ mcp$/);
});

test('S6: connect status starts no process (a stand-in claude that records its starts is never run)', () => {
  const sb = sandbox('s6-status');
  const runs = standIn(sb, 'claude');
  writeFileSync(join(sb.client, 'home', '.claude.json'), JSON.stringify({ mcpServers: { 'onlyworlds-local': { command: EXE, args: ['mcp'] } } }));
  const r = verb(sb, ['connect', 'status']);
  assert.equal(r.code, 0);
  const cc = r.json.clients.find((c) => c.client === 'claude-code');
  assert.equal(cc.found, true);
  assert.equal(cc.connected, true);
  assert.equal(readJsonLines(runs).length, 0, 'claude was never run');
  assert.equal(verb(sb, ['status']).json.state, 'not_running', 'no service was started');
  assert.ok(!existsSync(join(sb.data, 'service.log')), 'no service, no bridge started');
  void statSync;
});

test('claude-code unconnect: with no entry in .claude.json nothing is run and nothing removed (gate 1, guess 7)', () => {
  const sb = sandbox('s11-unconnect');
  const runs = standIn(sb, 'claude');
  writeFileSync(join(sb.client, 'home', '.claude.json'), JSON.stringify({ numStartups: 3 }));
  const r = verb(sb, ['unconnect', 'claude-code']);
  assert.equal(r.code, 0, r.stdout);
  assert.equal(r.json.changed, false);
  assert.equal(r.json.connected, false);
  assert.equal(readJsonLines(runs).length, 0, 'claude was not run');
  // a stand-in that fails: still done, since nothing is run
  standIn(sb, 'claude', { exit: 1, log: runs });
  assert.equal(verb(sb, ['unconnect', 'claude-code']).code, 0);
  // with the entry there, remove is run
  standIn(sb, 'claude', { log: runs });
  writeFileSync(join(sb.client, 'home', '.claude.json'), JSON.stringify({ mcpServers: { 'onlyworlds-local': { command: EXE, args: ['mcp'] } } }));
  const r2 = verb(sb, ['unconnect', 'claude-code']);
  assert.equal(r2.code, 0, r2.stdout);
  assert.equal(r2.json.changed, true);
  assert.deepEqual(readJsonLines(runs).map((l) => l.split('|')[0].trim()), ['mcp remove onlyworlds-local --scope user']);
});

test('claude-code: a % in this program\'s own path is refused before the command interpreter (gate 1, P-N5)', () => {
  const sb = sandbox('s11-percent');
  const runs = standIn(sb, 'claude');
  const dir = join(sb.dir, 'odd%PATH%dir');
  mkdirSync(dir, { recursive: true });
  const exe = join(dir, 'onlyworlds-service.exe');
  copyFileSync(EXE, exe);
  const r = spawnSync(exe, ['connect', 'claude-code'], { env: sb.env, encoding: 'utf8', windowsHide: true });
  const json = JSON.parse(r.stdout.trim().split(/\r?\n/).pop());
  assert.equal(r.status, 1, r.stdout);
  assert.equal(json.error.code, 'bad_request');
  assert.equal(readJsonLines(runs).length, 0, 'claude was not run');
});
