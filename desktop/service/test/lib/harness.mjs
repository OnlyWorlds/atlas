// The Windows suite's harness: each test gets a sandbox of its own under TEMP (a data folder, a
// stand-in home for `connect`, a folder for stand-in commands, a pipe suffix), the test build's
// switches (no tray, no dialog), and every process it starts is stopped by its pid at the end.
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline';
import { refuseClientVerb } from './client-guard.mjs';
import { removeFolder } from './links.mjs';

const here = dirname(fileURLToPath(import.meta.url));
export const SERVICE = resolve(here, '..', '..');
export const FIXTURES = join(SERVICE, 'test', 'fixtures');
export const EXE = process.env.OW_TEST_EXE || join(SERVICE, 'out', 'test', 'onlyworlds-service.exe');
export const WORLD_ID = 'a3eae04c-a454-45e0-8243-905466cde460';
const TEMP = process.env.TEMP || tmpdir();
let n = 0;

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** A sandbox: folders and switches of its own. */
export function sandbox(name, extra = {}) {
  n += 1;
  const tag = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 14);
  const dir = join(TEMP, 'ow-win', `${tag}-${process.pid}-${n}`);
  removeFolder(dir);
  const data = join(dir, 'data');
  const client = join(dir, 'client');
  const path = join(dir, 'path');
  const worlds = join(dir, 'worlds');
  for (const d of [data, join(client, 'home'), join(client, 'roaming'), join(client, 'local'), path, worlds]) mkdirSync(d, { recursive: true });
  const base = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.toUpperCase().startsWith('OW_SERVICE_')));
  const suffix = `t${process.pid % 100000}-${n}-${tag}`.slice(0, 32).replace(/-+$/, '');
  const env = {
    ...base,
    OW_SERVICE_NO_TRAY: '1',
    OW_SERVICE_PIPE: suffix,
    OW_SERVICE_DATA_DIR: data,
    OW_SERVICE_CLIENT_HOME: client,
    OW_SERVICE_CLIENT_PATH: path,
    ...extra,
  };
  for (const [k, v] of Object.entries(env)) if (v === undefined) delete env[k];
  return { name, dir, data, client, path, worlds, env, suffix, pids: new Set() };
}

/** Runs a verb; its one line of JSON and its exit code. */
export function verb(sb, args, { env, timeout = 120000 } = {}) {
  // the bundle job (§8.1): `connect release` and `connect restore` only with the test's own client folders
  refuseClientVerb(args, env ?? sb.env);
  const r = spawnSync(EXE, args, { env: env ?? sb.env, encoding: 'utf8', timeout, windowsHide: true });
  const lines = (r.stdout || '').trim().split(/\r?\n/).filter(Boolean);
  let json = null;
  try { json = JSON.parse(lines[lines.length - 1]); } catch { /* not JSON */ }
  return { code: r.status, json, stdout: r.stdout, stderr: r.stderr };
}

/** Starts the service as a child of the test; waits for its door unless told not to. */
export async function startService(sb, { wait = true, env } = {}) {
  const p = spawn(EXE, [], { env: env ?? sb.env, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
  sb.pids.add(p.pid);
  let out = '';
  p.stdout.on('data', (d) => { out += d; });
  const exited = new Promise((r) => p.on('exit', (code) => r(code)));
  const svc = { pid: p.pid, proc: p, exited, get out() { return out; } };
  if (wait) await waitFor(() => verb(sb, ['status']).json?.state !== 'not_running', 20000, 'the door');
  return svc;
}

export async function waitFor(f, ms = 10000, what = 'a condition', every = 50) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await f();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(every);
  }
}

export function alive(pid) {
  try { process.kill(pid, 0); return true; } catch { return false; }
}

/** The service's Node child, by the test build's status. */
export function nodeChild(sb) {
  return verb(sb, ['status']).json?.test?.node_child ?? null;
}

/** Stops everything the sandbox started, by pid: quit first, then end what is left. */
export async function cleanup(sb) {
  const child = nodeChild(sb);
  verb(sb, ['quit'], { timeout: 10000 });
  await sleep(300);
  // services the bridge started (not children of the test): by the pid of their start line
  for (const pid of servicePids(sb)) sb.pids.add(pid);
  for (const pid of [...sb.pids, child].filter(Boolean)) {
    if (alive(pid)) { try { process.kill(pid); } catch { /* gone */ } }
  }
}

/** Every service that started on this sandbox's data folder, by the test build's start line. */
export function servicePids(sb) {
  const log = join(sb.data, 'service.log');
  if (!existsSync(log)) return [];
  return [...readFileSync(log, 'utf8').matchAll(/ start pid (\d+) /g)].map((m) => Number(m[1]));
}

/** The test build's start lines: pid, working folder, the names of the environment variables. */
export function startLines(sb) {
  const log = join(sb.data, 'service.log');
  if (!existsSync(log)) return [];
  return [...readFileSync(log, 'utf8').matchAll(/ start pid (\d+) cwd (.*) env (.*)/g)].map((m) => ({ pid: Number(m[1]), cwd: m[2].trim(), env: m[3].trim().split(',') }));
}

/** A copy of the practice world in the sandbox. */
export function copyWorld(sb, name = 'practice') {
  const to = join(sb.worlds, name);
  cpSync(join(FIXTURES, 'practice-world'), to, { recursive: true });
  return to;
}

export function hold(sb, folder) {
  const r = verb(sb, ['hold', folder], { timeout: 300000 });
  if (r.code !== 0) throw new Error('hold: ' + r.stdout);
  return r.json.world;
}

/** This Windows user's SID. */
let sidCache;
export function sid() {
  if (!sidCache) {
    // the system's own whoami, by its path (a shell's search path may hold another of that name)
    const whoami = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'whoami.exe');
    const r = spawnSync(whoami, ['/user', '/fo', 'csv'], { encoding: 'utf8', windowsHide: true });
    const m = /"(S-1-[0-9-]+)"/.exec(r.stdout || '');
    if (!m) throw new Error('no SID from whoami: ' + r.stdout);
    sidCache = m[1];
  }
  return sidCache;
}
export function pipeName(sb) {
  return `\\\\.\\pipe\\onlyworlds.service.${sid()}.${sb.suffix}`;
}
export function token(sb) {
  return readFileSync(join(sb.data, 'token'), 'utf8');
}

/** A raw connection to the door (the test's own client: it skips D3's check on purpose). */
export function rawDoor(sb) {
  return new Promise((res, rej) => {
    const s = connect(pipeName(sb));
    s.once('connect', () => res(s));
    s.once('error', rej);
  });
}

/** A control client on the door, speaking JSON lines. */
export class Control {
  static async open(sb, role = 'control') {
    const c = new Control();
    c.sock = await rawDoor(sb);
    c.pending = new Map();
    c.events = [];
    c.waiters = [];
    c.id = 0;
    c.closed = new Promise((r) => c.sock.once('close', r));
    createInterface({ input: c.sock }).on('line', (l) => {
      const m = JSON.parse(l);
      if (m.method === 'ow/event') {
        c.events.push(m.params);
        for (const w of [...c.waiters]) if (w.f(m.params)) { c.waiters.splice(c.waiters.indexOf(w), 1); w.r(m.params); }
      } else if (c.pending.has(m.id)) { c.pending.get(m.id)(m); c.pending.delete(m.id); }
    });
    const h = await c.raw('ow/hello', { token: token(sb), role, pid: process.pid });
    if (!h.result) throw new Error('hello: ' + JSON.stringify(h));
    return c;
  }
  raw(method, params = {}) {
    const id = ++this.id;
    return new Promise((r) => { this.pending.set(id, r); this.sock.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); });
  }
  async call(method, params) {
    const m = await this.raw(method, params);
    if (!m.result) throw new Error(`${method}: ${JSON.stringify(m)}`);
    return m.result;
  }
  event(f, ms = 15000) {
    const seen = this.events.find(f);
    if (seen) { this.events.splice(this.events.indexOf(seen), 1); return Promise.resolve(seen); }
    return new Promise((r, j) => {
      const w = { f, r };
      this.waiters.push(w);
      setTimeout(() => { const i = this.waiters.indexOf(w); if (i >= 0) { this.waiters.splice(i, 1); j(new Error('no such event in time')); } }, ms);
    });
  }
  close() { this.sock.destroy(); }
}

/** An AI app's side of the bridge: the program started with `mcp`, MCP over its stdio. */
export class Bridge {
  constructor(sb, { env } = {}) {
    this.p = spawn(EXE, ['mcp'], { env: env ?? sb.env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    sb.pids.add(this.p.pid);
    this.pid = this.p.pid;
    this.lines = [];
    this.pending = new Map();
    this.id = 0;
    this.exited = new Promise((r) => this.p.on('exit', (code) => { this.exitAt = Date.now(); r(code); }));
    createInterface({ input: this.p.stdout }).on('line', (l) => {
      this.lines.push(l);
      let m;
      try { m = JSON.parse(l); } catch { return; }
      if (this.pending.has(m.id)) { this.pending.get(m.id)(m); this.pending.delete(m.id); }
    });
    this.p.stderr.on('data', () => {});
  }
  send(obj) { this.p.stdin.write(JSON.stringify(obj) + '\n'); }
  sendRaw(line) { this.p.stdin.write(line + '\n'); }
  request(method, params = {}, id) {
    id = id ?? ++this.id;
    return new Promise((r) => { this.pending.set(id, r); this.send({ jsonrpc: '2.0', id, method, params }); });
  }
  async init(name = 'suite', version = '1.0') {
    return this.request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name, version } });
  }
  tool(name, args = {}) { return this.request('tools/call', { name, arguments: args }); }
  async close() {
    const t = Date.now();
    this.p.stdin.end();
    await this.exited;
    return this.exitAt - t;
  }
}

export function text(m) { return m?.result?.content?.[0]?.text ?? ''; }

export const META = (name) => ({
  'io.modelcontextprotocol/protocolVersion': '2026-07-28',
  'io.modelcontextprotocol/clientCapabilities': {},
  ...(name ? { 'io.modelcontextprotocol/clientInfo': { name, version: '1' } } : {}),
});

/** A stand-in command (spec §8.3): writes its arguments and working folder to a file, exits as set. */
export function standIn(sb, name, { exit = 0, log } = {}) {
  const logFile = log ?? join(sb.dir, `${name}-runs.log`);
  const script = `@echo off\r\necho %*^|%CD%>> "${logFile}"\r\nexit /b ${exit}\r\n`;
  writeFileSync(join(sb.path, `${name}.cmd`), script);
  return logFile;
}

export function readJsonLines(file) {
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean);
}
