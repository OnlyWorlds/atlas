// Probe (never merged): GTK's own close button under the walk's headless weston, pressed by the seat's pointer.
import { spawn } from 'node:child_process';
import { appendFileSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { closeButtonOf, click, windowsOf, toplevels, key } from '../../walk/lib/wl.mjs';
const OUT = process.argv[2];
const say = (...a) => { const l = a.map(x => typeof x === 'string' ? x : JSON.stringify(x)).join(' '); console.log(l); appendFileSync(join(OUT, 'button.txt'), l + '\n'); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const log = join(OUT, 'gate.log');
const g = spawn('python3', [join(import.meta.dirname, 'gtk_gate.py'), log], { env: { ...process.env, GDK_BACKEND: 'wayland' }, stdio: 'inherit' });
await sleep(3000);
say('windows:', await toplevels());
const w = (await windowsOf(g.pid))[0];
const b = await closeButtonOf(g.pid, w.id, join(OUT, 'button-strip-1.png'));
say('found:', b);
say(await click(b.x, b.y, g.pid, w.id));
await sleep(2000);
say('after the press:', await windowsOf(g.pid));
const d = (await windowsOf(g.pid)).find(x => x.id !== w.id);
if (d) { say('Escape:', await key('Escape', g.pid, d.id)); await sleep(1500); }
say('alive:', g.exitCode === null);
const b2 = await closeButtonOf(g.pid, w.id, join(OUT, 'button-strip-2.png'));
say(await click(b2.x, b2.y, g.pid, w.id));
await sleep(2500);
say('exit:', g.exitCode);
say('gate.log:', existsSync(log) ? readFileSync(log, 'utf8') : '');
if (g.exitCode === null) g.kill();
