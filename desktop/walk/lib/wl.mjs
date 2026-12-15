/**
 * The Wayland side of the walk, the twin of x.py: what a person's desktop does to a window, asked
 * of the headless weston through the walk's seat (weston/walk-seat.c, on OW_WESTON_WALK_SOCKET).
 * The close is the compositor's own xdg_toplevel close, the key a key on the seat's keyboard,
 * delivered to the window with the keyboard focus; nothing here calls into the app.
 * Standalone (no import of app.mjs): the update's run-pair.mjs uses it too.
 */
import { createConnection } from 'node:net';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, renameSync, rmdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

/** A Wayland session with the walk's seat (weston.sh's `weston_up <log> seat`). */
export const SEAT = Boolean(process.env.WAYLAND_DISPLAY && !process.env.DISPLAY && process.env.OW_WESTON_WALK_SOCKET);
/** Under a Wayland compositor, with no X server. */
export const WAYLAND = Boolean(process.env.WAYLAND_DISPLAY && !process.env.DISPLAY);

/** Linux input codes for the keys the walk presses. */
export const KEYS = { Escape: 1, Return: 28 };

/** One command to the walk's seat, its whole answer. */
export function ask(command) {
  const path = process.env.OW_WESTON_WALK_SOCKET;
  if (!path) return Promise.reject(new Error('OW_WESTON_WALK_SOCKET is not set (weston.sh: weston_up <log> seat)'));
  return new Promise((resolve, reject) => {
    let out = '';
    const c = createConnection(path, () => c.write(command + '\n'));
    c.setEncoding('utf8');
    c.on('data', d => { out += d; });
    c.on('end', () => resolve(out));
    c.on('error', reject);
    c.setTimeout(5000, () => { c.destroy(); reject(new Error(`the walk's seat did not answer "${command}"`)); });
  });
}

function parse(line) {
  const [pid, id, activated, focus, width, height, x, y, appId, ...title] = line.split('\t');
  return { pid: Number(pid), id: Number(id), activated: activated === '1', focus: focus === '1', width: Number(width), height: Number(height), x: Number(x), y: Number(y), appId, title: title.join('\t') };
}

/** The seat's pointer to x, y and its left button pressed there; refused unless window `win` of `pid` is under it. */
export async function click(x, y, pid, win) {
  const a = (await ask(`click ${Math.round(x)} ${Math.round(y)} ${pid} ${win}`)).trim();
  if (!a.startsWith('clicked ')) throw new Error(`the click was not sent: ${a}`);
  return a;
}

/**
 * The close button GTK draws in the window's own title bar (its client-side decoration), found in a
 * picture of the output: the right end of the title bar's strip, the dark marks on it as ImageMagick's
 * connected components, the rightmost mark of an icon's size. `crop` names a picture of the strip to
 * keep. Returns { x, y } on the output, and what was read.
 */
export async function closeButtonOf(pid, win, crop) {
  const w = (await windowsOf(pid)).find(t => t.id === win);
  if (!w) throw new Error(`no window ${win} of pid ${pid}`);
  const dir = mkdtempSync(join(process.env.RUNNER_TEMP || tmpdir(), 'button-'));
  const shot = join(dir, 'output.png');
  const line = screenshot(shot);
  if (!/taken/.test(line)) throw new Error('no picture of the output: ' + line);
  const strip = { x: w.x + w.width - 160, y: w.y, width: 160, height: 60 };
  const geo = `${strip.width}x${strip.height}+${strip.x}+${strip.y}`;
  spawnSync('convert', [shot, '-crop', geo, '+repage', crop]);
  const r = spawnSync('convert', [crop, '-colorspace', 'gray', '-threshold', '45%', '-negate', '-define', 'connected-components:verbose=true', '-define', 'connected-components:area-threshold=6', '-connected-components', '8', 'null:'], { encoding: 'utf8' });
  const marks = r.stdout.split('\n').map(l => l.match(/^\s*\d+: (\d+)x(\d+)\+(\d+)\+(\d+) ([\d.]+),([\d.]+) (\d+) (\S+)/)).filter(Boolean)
    .map(m => ({ w: +m[1], h: +m[2], x: +m[3], y: +m[4], cx: +m[5], cy: +m[6], area: +m[7], color: m[8] }))
    .filter(m => /255|white/.test(m.color) && m.w >= 5 && m.w <= 24 && m.h >= 5 && m.h <= 24);
  try { for (const n of readdirSync(dir)) rmSync(join(dir, n)); rmdirSync(dir); } catch { /* left in the runner's temp */ }
  const mark = marks.sort((a, b) => b.cx - a.cx)[0];
  if (!mark) throw new Error(`no close button found in the title bar's strip ${geo} (${r.stdout.trim().split('\n').length} components, ${r.stderr.trim().slice(0, 200)})`);
  return { x: strip.x + mark.cx, y: strip.y + mark.cy, read: `strip ${geo}: ${marks.length} marks of an icon's size, the rightmost ${mark.w}x${mark.h} at ${mark.x},${mark.y}` };
}

/** Every toplevel window weston shows, with its client's pid. */
export async function toplevels() {
  return (await ask('list')).split('\n').filter(Boolean).map(parse);
}

/** The toplevel windows of one process. */
export async function windowsOf(pid) {
  return (await toplevels()).filter(w => w.pid === pid);
}

/** The compositor's close of the process's one toplevel window (refused by the seat otherwise). */
export async function closeWindow(pid) {
  const a = (await ask(`close ${pid}`)).trim();
  if (!a.startsWith('closed: ')) throw new Error(`the close was not sent: ${a}`);
  return parse(a.slice('closed: '.length));
}

/** A key on the seat's keyboard, to the window `win` of `pid`; refused unless it has the keyboard focus. */
export async function key(name, pid, win) {
  const code = KEYS[name];
  if (!code) throw new Error('no code for the key ' + name);
  const a = (await ask(`key ${code} ${pid} ${win}`)).trim();
  if (!a.startsWith(`key ${code} to: `)) throw new Error(`${name} not sent: ${a}`);
  return parse(a.slice(`key ${code} to: `.length));
}

/** The whole output, pictured by weston-screenshooter (weston runs with --debug). Returns a line to log. */
export function screenshot(file) {
  const dir = mkdtempSync(join(process.env.RUNNER_TEMP || tmpdir(), 'shot-'));
  const r = spawnSync('weston-screenshooter', [], { cwd: dir, encoding: 'utf8' });
  const made = readdirSync(dir).filter(n => n.endsWith('.png'));
  let line;
  if (r.status === 0 && made.length) { renameSync(join(dir, made[0]), file); line = 'taken by weston-screenshooter'; }
  else line = `weston-screenshooter could not take it (exit ${r.status}${r.error ? ', ' + r.error.message : ''}): ${(r.stderr || '').trim().slice(0, 300)}`;
  try { rmdirSync(dir); } catch { /* a stray file: left in the runner's temp */ }
  return line;
}
