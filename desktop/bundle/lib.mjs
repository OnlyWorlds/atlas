// The bundle's checks (the bundle job, §6): what they share. Every run of a test service here sets
// OW_SERVICE_NO_TRAY=1, a pipe suffix of its own and a data folder under TEMP; every run that can
// reach an AI app's settings sets OW_SERVICE_CLIENT_HOME and OW_SERVICE_CLIENT_PATH to folders of the
// test's own (the shared refusal, service/test/lib/client-guard.mjs, is taken before each verb).
// Every process a check starts is stopped by its pid.
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline';
import { refuseClientVerb } from '../service/test/lib/client-guard.mjs';
import { removeFolder } from '../service/test/lib/links.mjs';

const here = dirname(fileURLToPath(import.meta.url));
export const DESKTOP = resolve(here, '..');
export const REPO = resolve(DESKTOP, '..');
export const SERVICE = join(DESKTOP, 'service');
export const OUT = join(DESKTOP, 'out');
export const TEMP = process.env.TEMP || tmpdir();
export const SERVICE_FILES = ['onlyworlds-service.exe', 'node.exe', 'onlyworlds-service.mjs'];
/** The bundle job's §8.3, letter for letter. */
export const UPDATED = 'OnlyWorlds was updated on this computer, so nothing was read. The person can close this AI app and open it again to use the new version.';
export const NOT_OURS = 'Another program is in the place of OnlyWorlds on this computer, so nothing was read.';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const read = (p) => readFileSync(p, 'utf8');
export const json = (p) => JSON.parse(readFileSync(p, 'utf8'));

export async function waitFor(f, ms = 10000, what = 'a condition', every = 100) {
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

let n = 0;
/**
 * A sandbox: a folder of its own under TEMP holding `install` (a stand-in install folder the test
 * fills), `data`, `client/{home,roaming,local}` and `path`, and the test build's switches.
 */
export function sandbox(name, extra = {}) {
  n += 1;
  const tag = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 12);
  const dir = join(TEMP, 'ow-bundle', `${tag}-${process.pid}-${n}`);
  removeFolder(dir);
  const sb = {
    name, dir,
    install: join(dir, 'install'),
    data: join(dir, 'data'),
    client: join(dir, 'client'),
    path: join(dir, 'path'),
    pids: new Set(),
  };
  for (const d of [sb.install, sb.data, join(sb.client, 'home'), join(sb.client, 'roaming'), join(sb.client, 'local'), sb.path]) mkdirSync(d, { recursive: true });
  const base = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.toUpperCase().startsWith('OW_SERVICE_')));
  sb.suffix = `b${process.pid % 100000}-${n}-${tag}`.slice(0, 32).replace(/-+$/, '');
  sb.env = {
    ...base,
    OW_SERVICE_NO_TRAY: '1',
    OW_SERVICE_PIPE: sb.suffix,
    OW_SERVICE_DATA_DIR: sb.data,
    OW_SERVICE_CLIENT_HOME: sb.client,
    OW_SERVICE_CLIENT_PATH: sb.path,
    ...extra,
  };
  for (const [k, v] of Object.entries(sb.env)) if (v === undefined) delete sb.env[k];
  sb.exe = join(sb.install, 'onlyworlds-service.exe');
  return sb;
}

/** Copies a build's three service files into the sandbox's install folder. */
export function installFrom(sb, from) {
  for (const f of SERVICE_FILES) cpSync(join(from, f), join(sb.install, f));
}

/** Runs a verb of `exe` (default: the sandbox's installed one); its one line of JSON and its exit code. */
export function verb(sb, args, { exe = sb.exe, env = sb.env, timeout = 150000 } = {}) {
  refuseClientVerb(args, env);
  const r = spawnSync(exe, args, { env, encoding: 'utf8', timeout, windowsHide: true });
  const lines = (r.stdout || '').trim().split(/\r?\n/).filter(Boolean);
  let j = null;
  try { j = JSON.parse(lines[lines.length - 1]); } catch { /* not JSON */ }
  return { code: r.status, json: j, stdout: r.stdout, stderr: r.stderr, ms: 0 };
}

/** Starts the service from `exe` as a child of the test and waits for its door. */
export async function startService(sb, { exe = sb.exe, env = sb.env, wait = true } = {}) {
  const p = spawn(exe, [], { env, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
  sb.pids.add(p.pid);
  const exited = new Promise((r) => p.on('exit', (code) => r(code)));
  if (wait) await waitFor(() => verb(sb, ['status'], { exe, env }).json?.state === 'on', 30000, 'the door');
  return { pid: p.pid, proc: p, exited };
}

/** A stand-in bridge: `<exe> mcp`, its input held open; MCP requests by id. */
export function startBridge(sb, { exe = sb.exe, env = sb.env } = {}) {
  const p = spawn(exe, ['mcp'], { env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  sb.pids.add(p.pid);
  const waiting = new Map();
  let stderr = '';
  p.stderr.on('data', (d) => { stderr += d; });
  createInterface({ input: p.stdout }).on('line', (l) => {
    let m;
    try { m = JSON.parse(l); } catch { return; }
    const w = waiting.get(m.id);
    if (w) { waiting.delete(m.id); w(m); }
  });
  let id = 0;
  const request = (method, params = {}, ms = 60000) => new Promise((res, rej) => {
    id += 1;
    const my = id;
    const t = setTimeout(() => { waiting.delete(my); rej(new Error(`no answer to ${method} in ${ms} ms`)); }, ms);
    waiting.set(my, (m) => { clearTimeout(t); res(m); });
    p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: my, method, params }) + '\n');
  });
  const init = (name) => request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name, version: '1.0' } });
  const exited = new Promise((r) => p.on('exit', (code) => r(code)));
  return { pid: p.pid, proc: p, request, init, exited, get stderr() { return stderr; }, close: () => p.stdin.end() };
}

/** The current form's `_meta`. */
export function currentMeta(name) {
  return { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientCapabilities': {}, 'io.modelcontextprotocol/clientInfo': { name, version: '2.0' } };
}

/** Stops everything the sandbox started, by pid: the service's own quit first. */
export async function cleanup(sb) {
  if (existsSync(sb.exe)) verb(sb, ['quit'], { timeout: 15000 });
  await sleep(300);
  const log = join(sb.data, 'service.log');
  if (existsSync(log)) for (const m of read(log).matchAll(/ start pid (\d+) /g)) sb.pids.add(Number(m[1]));
  for (const pid of sb.pids) if (alive(pid)) { try { process.kill(pid); } catch { /* gone */ } }
}

/** The test build's service: the folder of a build's three files (default desktop/out/test). */
export function testBuild() {
  const d = process.env.OW_BUNDLE_TEST_BUILD || join(OUT, 'test');
  for (const f of SERVICE_FILES) if (!existsSync(join(d, f))) throw new Error(`${join(d, f)} is not built: run \`npm run build:test\` in desktop/ first`);
  return d;
}

/** The version a file prints for `--version`, or null. */
export function versionOf(exe) {
  const r = spawnSync(exe, ['--version'], { encoding: 'utf8', timeout: 20000, windowsHide: true, env: { ...process.env, OW_SERVICE_NO_TRAY: '1' } });
  const m = /^version (\S+)/.exec((r.stdout || '').trim());
  return m ? m[1] : null;
}

/** The versions each build gives the app (the bundle job, §7.1). */
export function versions() {
  return {
    shell: json(join(DESKTOP, 'src-tauri', 'tauri.conf.json')).version,
    atlas: json(join(REPO, 'package.json')).version,
    cargo: /^version = "([^"]+)"/m.exec(read(join(SERVICE, 'Cargo.toml')))[1],
  };
}

/** Writes a file, making its folder. */
export function put(p, text) {
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, text);
}

/**
 * The test service built a second time with another version (B5, on the real pipe: a service that
 * answers another version than the bridge's own), in a Cargo folder of its own so the two builds do
 * not rebuild over each other. Its node.exe and glue are the test build's.
 */
export function otherBuild(version = '0.0.2-bundle-other') {
  const dir = join(OUT, 'bundle-other', version);
  const exe = join(dir, 'onlyworlds-service.exe');
  if (existsSync(exe) && versionOf(exe) === version) return dir;
  const base = process.env.CARGO_TARGET_DIR || join(process.env.LOCALAPPDATA || tmpdir(), 'onlyworlds-desktop-build', 'target');
  const target = join(base, 'bundle-other');
  const lists = join(SERVICE, 'out', 'gen', 'lists.json');
  if (!existsSync(lists)) throw new Error(`${lists} is missing: run \`npm run build:test\` first`);
  const r = spawnSync('cargo', ['build', '--profile', 'release-test', '--features', 'test-build', '--bin', 'onlyworlds-service'], {
    cwd: SERVICE, stdio: 'inherit', env: { ...process.env, CARGO_TARGET_DIR: target, OW_SERVICE_VERSION: version, OW_LISTS_JSON: lists },
  });
  if (r.status !== 0) throw new Error('the other version did not build');
  mkdirSync(dir, { recursive: true });
  cpSync(join(target, 'release-test', 'onlyworlds-service.exe'), exe);
  const t = testBuild();
  for (const f of ['node.exe', 'onlyworlds-service.mjs']) cpSync(join(t, f), join(dir, f));
  if (versionOf(exe) !== version) throw new Error(`the other build prints ${versionOf(exe)}, not ${version}`);
  return dir;
}
