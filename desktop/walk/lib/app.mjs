/**
 * The Linux test build, started and reached from outside: one WebDriver session per start through
 * tauri-driver and WebKitWebDriver (the walk's job starts the driver under the virtual display).
 * Both of the window's views are a session's windows (the probe, leg 7): the session opens on the
 * window page (`owwindow://localhost/window/index.html`) and switches to Atlas's view
 * (`tauri://localhost`) by its handle. The app is the child of `launch.sh`, which hands the walk its
 * pid and its exit code; the window is closed, keys pressed and pictures taken through the X server
 * (`x.py`, xdotool, ImageMagick's import), as the bundle job's start scripts do; under a headless
 * weston with the walk's seat (`walk.sh walk wayland`), through the compositor (`wl.mjs`: its own
 * xdg_toplevel close, a key on the seat's keyboard, weston-screenshooter).
 *
 * Environment (set by walk.sh): OW_WALK_BIN (the test build), OW_WALK_EVIDENCE (pictures and
 * logs), OW_WALK_ENV_FILE (the one file launch.sh reads; tauri-driver was started with it set).
 */
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Session, sleep } from './webdriver.mjs';
import { SEAT, WAYLAND, click as wlClick, closeButtonOf, closeWindow, key as wlKey, screenshot, windowsOf as wlWindowsOf } from './wl.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
export const DRIVER = process.env.OW_WALK_DRIVER || 'http://127.0.0.1:4444';
export const BIN = process.env.OW_WALK_BIN;
export const EVIDENCE = process.env.OW_WALK_EVIDENCE || join(process.env.RUNNER_TEMP || '/tmp', 'walk-evidence');
const ENV_FILE = process.env.OW_WALK_ENV_FILE;
const RUNS = join(process.env.RUNNER_TEMP || '/tmp', 'walk-runs');
mkdirSync(EVIDENCE, { recursive: true });
mkdirSync(RUNS, { recursive: true });

const LOG = join(EVIDENCE, 'walk.txt');
/** One line to the walk's log (and the console). */
export function say(...a) {
  const line = a.map(x => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ');
  console.log(line);
  appendFileSync(LOG, line + '\n');
}

/** A fresh, empty folder for one start's data folder or grant. */
export function freshDir(label) {
  return mkdtempSync(join(RUNS, label + '-'));
}

const sh = (cmd, args, opts = {}) => spawnSync(cmd, args, { encoding: 'utf8', ...opts });
const q = (v) => `'${String(v).replace(/'/g, `'\\''`)}'`;

/** The whole screen, as a person would see it, to the evidence folder. */
export function picture(name) {
  const file = join(EVIDENCE, name);
  if (WAYLAND) { say(`picture ${name}: ${screenshot(file)}`); return file; }
  const r = sh('import', ['-window', 'root', file]);
  say(`picture ${name}: ${r.status === 0 ? 'taken' : 'FAILED ' + r.stderr}`);
  return file;
}

function alive(pid) {
  try { process.kill(pid, 0); return true; } catch { return false; }
}

/** The app's visible top-level windows (xdotool reads the X server's _NET_WM_PID). */
export function windowsOf(pid) {
  const r = sh('xdotool', ['search', '--onlyvisible', '--pid', String(pid)]);
  return r.stdout.split(/\s+/).filter(Boolean).map(Number);
}

export function geometry(win) {
  const r = sh('python3', [join(HERE, 'x.py'), 'geometry', String(win)]);
  const [x, y, width, height] = r.stdout.trim().split(/\s+/).map(Number);
  return { x, y, width, height };
}

/**
 * A key for one window: the pointer put inside it, then XTEST (xdotool's --window sends a
 * synthetic event, which GTK's dialogs and WebKitGTK's view ignore: the bundle job's start script,
 * probe run 49046064578). Refused unless the window under the pointer is that window.
 */
export function keyTo(win, ...keys) {
  sh('xdotool', ['mousemove', '--window', String(win), '20', '20']);
  sh('xdotool', ['windowfocus', String(win)]);
  if (sh('python3', [join(HERE, 'x.py'), 'under-pointer', String(win)]).status !== 0) throw new Error(`the pointer is not in window ${win}: ${keys.join(' ')} not sent`);
  const r = sh('xdotool', ['key', ...keys]);
  if (r.status !== 0) throw new Error(`xdotool key ${keys.join(' ')}: ${r.stderr}`);
}

/**
 * A key to the app's window `win` (X: keyTo; Wayland: the seat's keyboard, refused unless that
 * window has the keyboard focus).
 */
export async function pressKey(app, win, key) {
  if (app.wayland) return wlKey(key, app.pid, win);
  return keyTo(win, key);
}

/** The app's windows other than its main one (a dialog of the shell's, GTK's own), waited for. */
export async function waitDialog(app, ms = 20000) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (app.wayland) {
      const other = (await wlWindowsOf(app.pid)).filter(w => w.id !== app.win);
      if (other.length) return { win: other[0].id, title: other[0].title, focus: other[0].focus };
      if (!alive(app.pid)) throw new Error('the app ended while a dialog was awaited');
      await sleep(250);
      continue;
    }
    const other = windowsOf(app.pid).filter(w => w !== app.win);
    if (other.length) return { win: other[0], title: sh('xdotool', ['getwindowname', String(other[0])]).stdout.trim() };
    if (!alive(app.pid)) throw new Error('the app ended while a dialog was awaited');
    await sleep(250);
  }
  return null;
}

/** Runs `fn` (a function, async or not, of one argument) in the session's current view. */
async function run(s, fn, arg) {
  const script = `const done = arguments[arguments.length - 1];
Promise.resolve().then(() => (${fn.toString()})(arguments[0])).then(v => done({ ok: true, v: v === undefined ? null : v }), e => done({ ok: false, e: String((e && e.stack) || e) }));`;
  const r = await s.execAsync(script, [arg ?? null], 180000);
  if (!r || !r.ok) throw new Error('in the page: ' + (r ? r.e : 'no answer'));
  return r.v;
}

/**
 * Starts the test build in a session of its own. `dataDir` and `grant` as the Windows suite's
 * (`suite/lib/app.ts`): a fresh one each when not given; `grant: null` for none.
 */
export async function launchApp(opts = {}) {
  if (!BIN || !existsSync(BIN)) throw new Error('OW_WALK_BIN names no test build: ' + BIN);
  if (!ENV_FILE) throw new Error('OW_WALK_ENV_FILE is not set (walk.sh starts tauri-driver with it)');
  const dataDir = opts.dataDir ?? freshDir('data');
  const grant = opts.grant === undefined ? freshDir('grant') : opts.grant;
  const runDir = freshDir('run');
  const env = { OW_WALK_BIN: BIN, OW_WALK_RUN: runDir, OW_DESKTOP_DATA_DIR: dataDir, OW_DESKTOP_OPEN_LOG_ONLY: '1', NO_AT_BRIDGE: '1', ...(grant ? { OW_DESKTOP_TEST_GRANT: grant } : {}), ...opts.env };
  writeFileSync(ENV_FILE, Object.entries(env).map(([k, v]) => `${k}=${q(v)}`).join('\n') + '\n');
  const t0 = Date.now();
  const s = await Session.start(DRIVER, { alwaysMatch: { 'tauri:options': { application: join(HERE, 'launch.sh') }, unhandledPromptBehavior: 'ignore' } });
  let pid = 0;
  for (let i = 0; i < 100 && !pid; i++) {
    if (existsSync(join(runDir, 'pid'))) pid = Number(readFileSync(join(runDir, 'pid'), 'utf8').trim());
    else await sleep(100);
  }
  if (!pid) { await s.end(); throw new Error('launch.sh wrote no pid'); }
  // the two views, told apart by address
  let atlas = null, chrome = null;
  for (let i = 0; i < 120 && !(atlas && chrome); i++) {
    for (const h of await s.handles()) {
      await s.switchTo(h);
      const url = await s.url().catch(() => '');
      if (url.startsWith('owwindow://')) chrome = h;
      else if (url.startsWith('tauri://')) atlas = h;
    }
    if (!(atlas && chrome)) await sleep(250);
  }
  if (!atlas || !chrome) throw new Error(`the session did not find both views (atlas ${atlas}, window page ${chrome})`);
  await s.switchTo(atlas);
  await s.setTimeouts({ script: 180000 });
  if (opts.waitDoor !== false) await waitFor(s, () => Boolean(window.__atlasTestApi), null, 30000, 'Atlas\'s test door');
  // the main window: the app's largest visible window, its X id, or under Wayland with the walk's
  // seat its id at the compositor (none under a Wayland without the seat: `x: false`)
  let win = 0;
  const find = SEAT || (opts.x !== false && !WAYLAND);
  for (let i = 0; i < 80 && !win && find; i++) {
    if (SEAT) {
      const ws = (await wlWindowsOf(pid)).sort((a, b) => b.width * b.height - a.width * a.height);
      if (ws.length) win = ws[0].id;
    } else {
      const ws = windowsOf(pid).map(w => ({ w, g: geometry(w) })).sort((a, b) => b.g.width * b.g.height - a.g.width * a.g.height);
      if (ws.length) win = ws[0].w;
    }
    if (!win) await sleep(250);
  }
  if (!win && find) throw new Error('the app shows no window');
  say(`started: pid ${pid}, window ${win}${SEAT ? ' (at the compositor)' : ''}, session ${s.id}, ${Date.now() - t0} ms; data ${dataDir}; grant ${grant ?? 'none'}`);
  let closes = 0;
  const app = {
    s, pid, win, dataDir, grant, runDir, atlasHandle: atlas, chromeHandle: chrome, wayland: SEAT,
    async atlas() { await s.switchTo(atlas); },
    async chrome() { await s.switchTo(chrome); },
    /** `fn(arg)` in Atlas's view. */
    async eval(fn, arg) { await s.switchTo(atlas); return run(s, fn, arg); },
    /** `fn(arg)` in the window page. */
    async evalChrome(fn, arg) { await s.switchTo(chrome); return run(s, fn, arg); },
    waitFor(fn, arg, ms, what) { return s.switchTo(atlas).then(() => waitFor(s, fn, arg, ms, what)); },
    /** Clicks the first element `css` finds whose text holds `text` (when given), in Atlas's view. */
    async click(css, text, { exact = false } = {}) {
      await s.switchTo(atlas);
      const until = Date.now() + 20000;
      while (Date.now() < until) {
        // and a list that renders again while it is being found answers with a stale row of its own: the next pass finds the new ones
        const found = await s.findAll('css selector', css).catch(e => { if (!/stale element/.test(String(e && e.message))) throw e; say(`finding ${css}: stale element, found again`); return []; });
        for (const el of found) {
          const t = text === undefined ? '' : (await s.text(el).catch(() => '')).trim();
          if (text === undefined || (exact ? t === text : t.includes(text))) {
            // a list that renders again between the find and the click leaves the element stale, or
            // not yet interactable: found again on the next pass (case 2's flake, both kinds measured)
            try { await s.click(el); return; } catch (e) {
              if (!/stale element|not interactable/.test(String(e && e.message))) throw e;
              say(`click on ${css}: ${String(e.message).match(/stale element|not interactable/)[0]}, found again`);
              break;
            }
          }
        }
        await sleep(250);
      }
      throw new Error(`nothing to click: ${css}${text ? ` holding "${text}"` : ''}`);
    },
    async type(css, text) {
      await s.switchTo(atlas);
      const el = await s.find('css selector', css);
      await s.sendKeys(el, text);
    },
    async viewPicture(name, handle = atlas) {
      await s.switchTo(handle);
      const f = await s.screenshot(join(EVIDENCE, name));
      say(`view picture ${name}: taken`);
      return f;
    },
    alive() { return alive(pid) && !existsSync(join(runDir, 'exit')); },
    exitCode() { return existsSync(join(runDir, 'exit')) ? Number(readFileSync(join(runDir, 'exit'), 'utf8').trim()) : null; },
    async waitExit(ms) {
      const until = Date.now() + ms;
      while (Date.now() < until) {
        const c = app.exitCode();
        if (c !== null) return c;
        await sleep(200);
      }
      return null;
    },
    /**
     * The close a person makes: the window's close (X: WM_DELETE_WINDOW; Wayland: the compositor's
     * xdg_toplevel close). Resolves with the exit code, or null if it still runs after `ms`.
     */
    async close(ms = 30000) {
      await app.sendClose();
      const code = await app.waitExit(ms);
      if (code !== null) await s.end();
      return code;
    },
    /** The window's close sent, nothing waited for (the close gate may ask). */
    async sendClose() {
      if (!win) throw new Error('no window to close (a Wayland start without the walk\'s seat is ended by kill)');
      if (SEAT && opts.close === 'button') {
        // GTK's own close button in the window's title bar (its client-side decoration), pressed by
        // the seat's pointer: found in a picture of the output, then clicked where it is
        const b = await closeButtonOf(pid, win, join(EVIDENCE, `${opts.closePicture ?? 'close-button'}-${++closes}.png`));
        say(`GTK's close button: ${b.read}; ${await wlClick(b.x, b.y, pid, win)}`);
      } else if (SEAT) say('the compositor\'s close sent:', await closeWindow(pid));
      else sh('python3', [join(HERE, 'x.py'), 'close', String(win)]);
    },
    async kill() {
      if (alive(pid)) process.kill(pid, 'SIGKILL');
      await app.waitExit(10000);
      await s.end();
    },
    /** The app's own output (what it wrote to stdout and stderr). */
    log() { return existsSync(join(runDir, 'app.log')) ? readFileSync(join(runDir, 'app.log'), 'utf8') : ''; },
  };
  return app;
}

export async function waitFor(s, fn, arg, ms = 20000, what = 'a condition') {
  const until = Date.now() + ms;
  let last = null;
  while (Date.now() < until) {
    try { if (await run(s, fn, arg)) return; } catch (e) { last = e; }
    await sleep(250);
  }
  throw new Error(`${what} did not hold within ${ms} ms${last ? ': ' + last.message : ''}`);
}

/** Bytes of every file under `root` (and its empty folders), base64, as `suite/lib/app.ts` reads them. */
export function readTreeBytes(root, skip = () => false) {
  const out = {};
  const walk = (dir) => {
    const names = readdirSync(dir);
    const relDir = relative(root, dir).split(sep).join('/');
    if (names.length === 0 && relDir) out[relDir + '/'] = '<empty dir>';
    for (const name of names) {
      const full = join(dir, name);
      const rel = relative(root, full).split(sep).join('/');
      if (skip(rel)) continue;
      if (statSync(full).isDirectory()) walk(full); else out[rel] = readFileSync(full).toString('base64');
    }
  };
  walk(root);
  return out;
}

/** The world file under `root` that holds the element `id`. */
export function fileOf(root, id) {
  const walk = (d) => {
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      if (statSync(p).isDirectory()) { const r = walk(p); if (r) return r; } else if (n.endsWith('.json') && readFileSync(p, 'utf8').includes(`"id": "${id}"`)) return p;
    }
    return null;
  };
  const f = walk(root);
  if (!f) throw new Error('no file for ' + id + ' under ' + root);
  return f;
}

export { sleep };
