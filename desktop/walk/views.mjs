/**
 * The window's two views, measured (Wayland and HiDPI, carried since leg 4): the test build's
 * first screen under one display, its two views' bounds read from each page (`innerWidth`,
 * `innerHeight`, `devicePixelRatio`) and from a picture. For the picture each view is painted one
 * flat colour for a moment (Atlas's magenta, the window page's green, both removed after): Atlas's
 * view must be one solid rectangle filling its place below the top bar and above the strip (70 and
 * 28 logical pixels, `shell::layout`), the window page showing only in those two strips, nothing
 * stacked.
 *   node walk/views.mjs <x11 | x11-scale2 | wayland>
 * x11 and x11-scale2 under xvfb (pictures by ImageMagick's import); wayland under a headless
 * weston (walk.sh starts it; the picture by weston-screenshooter when weston allows it).
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { EVIDENCE, freshDir, geometry, launchApp, say, sleep } from './lib/app.mjs';

const mode = process.argv[2];
if (!['x11', 'x11-scale2', 'wayland'].includes(mode)) throw new Error('usage: views.mjs x11|x11-scale2|wayland');
const TOP = 70, FOOT = 28;
const env = mode === 'x11-scale2' ? { GDK_SCALE: '2', GDK_BACKEND: 'x11' } : mode === 'wayland' ? { GDK_BACKEND: 'wayland' } : { GDK_BACKEND: 'x11' };
let fail = 0;
// the strip check alone exits 3: the Wayland step blocks on it and goes on after any other failure
let stripFail = 0;
const check = (ok, line) => { say(`${ok ? 'ok' : 'FAIL'}: ${line}`); if (!ok) fail = 1; };

const facts = () => ({ w: innerWidth, h: innerHeight, dpr: devicePixelRatio, href: location.href });
const paint = (colour) => {
  const d = document.createElement('div');
  d.id = '__walk_paint';
  d.style.cssText = `position:fixed;inset:0;background:${colour};z-index:2147483647;pointer-events:none`;
  document.documentElement.appendChild(d);
  return true;
};
const unpaint = () => { document.getElementById('__walk_paint')?.remove(); return true; };

/** Pixels of `colour` in the picture: their count and their bounding box (ImageMagick). */
function region(file, colour) {
  // exact colours: both displays draw without a GPU, so a flat colour arrives as itself, and a near
  // colour elsewhere on the screen (weston's panel icon) is not counted
  const mask = ['-fill', 'white', '-opaque', colour, '-fill', 'black', '+opaque', 'white'];
  const count = spawnSync('convert', [file, ...mask, '-format', '%[fx:round(mean*w*h)]', 'info:'], { encoding: 'utf8' }).stdout.trim();
  const box = spawnSync('convert', [file, ...mask, '-format', '%@', 'info:'], { encoding: 'utf8' }).stdout.trim();
  const m = box.match(/^(\d+)x(\d+)\+(\d+)\+(\d+)$/);
  return { count: Number(count), box: m ? { width: +m[1], height: +m[2], x: +m[3], y: +m[4] } : null, raw: box };
}

/** The whole display, pictured: import under X, weston-screenshooter under Wayland. */
function picture(name) {
  const file = join(EVIDENCE, name);
  if (mode !== 'wayland') {
    const r = spawnSync('import', ['-window', 'root', file]);
    say(`picture ${name}: ${r.status === 0 ? 'taken' : 'FAILED'}`);
    return r.status === 0 ? file : null;
  }
  const dir = freshDir('screenshot');
  const r = spawnSync('weston-screenshooter', [], { cwd: dir, encoding: 'utf8' });
  const made = existsSync(dir) ? readdirSync(dir).filter(n => n.endsWith('.png')) : [];
  if (r.status === 0 && made.length) { renameSync(join(dir, made[0]), file); say(`picture ${name}: taken by weston-screenshooter`); return file; }
  say(`picture ${name}: weston-screenshooter could not take it (exit ${r.status}${r.error ? ', ' + r.error.message : ''}): ${(r.stderr || '').trim().slice(0, 300)}`);
  return null;
}

say(`== views under ${mode} (${JSON.stringify(env)})`);
const app = await launchApp({ dataDir: freshDir(`views-${mode}-data`), grant: null, env, x: mode !== 'wayland' });
try {
  await app.waitFor(() => Boolean(document.querySelector('.atlas-landing [data-action="start-world"]')), null, 30000, 'the first screen');
  await sleep(2000);
  const atlas = await app.eval(facts);
  const chrome = await app.evalChrome(facts);
  say('Atlas\'s view:', atlas);
  say('the window page:', chrome);
  const rect = await app.s.rect().catch(e => ({ error: e.message }));
  say('the window (WebDriver):', rect);
  if (app.win) say('the window (X):', geometry(app.win));
  const s = chrome.dpr;
  check(atlas.dpr === chrome.dpr, `both views at one scale (${atlas.dpr}, ${chrome.dpr})`);
  if (mode === 'x11-scale2') check(s === 2, `GDK_SCALE=2 reaches the pages (devicePixelRatio ${s})`);
  check(atlas.w === chrome.w, `Atlas's view is the window's width (${atlas.w} = ${chrome.w})`);
  check(atlas.h === chrome.h - TOP - FOOT, `Atlas's view fills below the top bar and above the strip (${atlas.h} = ${chrome.h} - ${TOP} - ${FOOT})`);
  // the window page's own strip, placed from the shell's rectangle (desktop/window, layout()): its
  // top must be where Atlas's place ends, inside the page
  const page = await app.evalChrome(() => {
    const st = getComputedStyle(document.documentElement);
    const strip = document.getElementById('strip')?.getBoundingClientRect();
    return { atlasTop: st.getPropertyValue('--atlas-top').trim(), stripTop: st.getPropertyValue('--strip-top').trim(), strip: strip ? { top: strip.top, height: strip.height } : null, text: document.getElementById('strip')?.innerText.replace(/\s+/g, ' ').trim() ?? null, h: innerHeight };
  });
  say('the window page\'s layout:', page);
  const stripOk = Boolean(page.strip) && page.strip.top === chrome.h - FOOT && page.strip.height === FOOT;
  if (!stripOk) stripFail = 1;
  check(stripOk && page.strip.top === chrome.h - FOOT && page.strip.height === FOOT, `the window page's strip sits at ${chrome.h - FOOT}, ${FOOT} high (read ${page.strip ? `${page.strip.top}, ${page.strip.height} high` : 'none'}; --strip-top ${page.stripTop})`);
  picture(`views-${mode}-first-screen.png`);
  await app.viewPicture(`views-${mode}-atlas-view.png`, app.atlasHandle);
  await app.viewPicture(`views-${mode}-window-page.png`, app.chromeHandle);
  // the painted picture: Atlas magenta, the window page green
  await app.eval(paint, '#ff00ff');
  await app.evalChrome(paint, '#00ff00');
  await sleep(1200);
  const painted = picture(`views-${mode}-painted.png`);
  await app.eval(unpaint);
  await app.evalChrome(unpaint);
  if (painted) {
    const mag = region(painted, '#ff00ff');
    const grn = region(painted, '#00ff00');
    say('in the picture, Atlas (magenta):', mag);
    say('in the picture, the window page (green):', grn);
    const W = Math.round(chrome.w * s), H = Math.round(chrome.h * s);
    // where the window's content sits on the screen: from X, or under Wayland (no X to ask, and the
    // compositor places the window and GTK draws its own title bar above the content) from the
    // window page's own colour, which spans the content's whole width and height
    const at = app.win ? geometry(app.win) : (grn.box ?? { x: -1, y: -1 });
    check(Boolean(grn.box) && grn.box.width === W && grn.box.height === H, `the window page's colour spans the window's content, ${W}x${H} (read ${grn.raw})`);
    const want = { width: W, height: H - Math.round((TOP + FOOT) * s), x: at.x, y: at.y + Math.round(TOP * s) };
    check(Boolean(mag.box) && mag.box.width === want.width && mag.box.height === want.height && mag.box.x === want.x && mag.box.y === want.y, `Atlas's place in the picture is ${want.width}x${want.height}+${want.x}+${want.y} (read ${mag.raw})`);
    check(mag.count === want.width * want.height, `Atlas's place is solid: ${mag.count} magenta pixels of ${want.width * want.height}`);
    const strips = W * Math.round((TOP + FOOT) * s);
    check(grn.count === strips, `the window page shows only in its two strips: ${grn.count} green pixels of ${strips}`);
  }
} catch (e) {
  say('FAIL:', e.stack || e.message);
  fail = 1;
} finally {
  if (mode === 'wayland') {
    // no window manager's close to send under a headless weston: the start is ended by kill
    await app.kill();
    say('ended by kill (Wayland: the close gate is walked under X11)');
  } else {
    const code = app.alive() ? await app.close(30000) : app.exitCode();
    say(`closed: exit ${code}`);
    if (code !== 0) { say('FAIL: the app did not exit 0 at its close'); fail = 1; }
    if (app.alive()) await app.kill();
  }
}
process.exit(stripFail ? 3 : fail);
