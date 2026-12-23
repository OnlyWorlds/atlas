// How a large folder world opens in the desktop app's test build, hidden: a bridge call for each
// file (OW_DESKTOP_ONE_BY_ONE=1), and files asked for together read together. Then Atlas's look at the folder as its
// window comes to the front, which reads every file again. A made world, the same folder for every start.
//   node desktop/measurements/open-scale.mjs [files] [starts of each]
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync, readdirSync, rmSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
const N = Number(process.argv[2] ?? 22000), STARTS = Number(process.argv[3] ?? 2), PORT = 9333, OUT = resolve('desktop/out/test');
const root = mkdtempSync(join(tmpdir(), 'open-scale-')), home = join(root, 'home'), world = join(home, 'onlyworlds-atlas', 'large');
process.on('unhandledRejection', (e) => console.log('not waited for: ' + String(e).split('\n')[0]));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const uid = (i) => `0192a000-0000-7000-8000-${i.toString(16).padStart(12, '0')}`;
mkdirSync(world, { recursive: true });
writeFileSync(join(world, 'world.json'), JSON.stringify({ id: uid(0), name: 'Large' }, null, 2) + '\n');
const share = { character: 0.36, location: 0.18, event: 0.22, object: 0.14, narrative: 0.1 };
let i = 1; const from = Date.now();
for (const [type, part] of Object.entries(share)) {
  mkdirSync(join(world, 'elements', type), { recursive: true });
  for (let k = 0, n = Math.round(N * part); k < n; k++, i++) writeFileSync(join(world, 'elements', type, `${type}-${i}--${uid(i).slice(-8)}.json`), JSON.stringify({ id: uid(i), type, name: `${type} ${i}`, description: `The ${i}th line of a long account. `.repeat(24), ...(type === 'character' ? { friends: [uid(Math.max(1, i - 1)), uid(Math.max(1, i - 7))] } : {}) }, null, 2) + '\n');
}
console.log(`${i - 1} element files written in ${Date.now() - from} ms`);
async function plain(what) { // the disk alone, 64 at a time
  const files = readdirSync(join(world, 'elements'), { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name)); let at = 0, bytes = 0; const t = Date.now();
  await Promise.all(Array.from({ length: 64 }, async () => { while (at < files.length) { const b = await readFile(files[at++]); bytes += b.length; } }));
  console.log(`${what}: node reads ${files.length} files, ${(bytes / 1e6).toFixed(1)} MB, in ${Date.now() - t} ms`);
}
await plain('first'); await plain('again');
async function start(oneByOne, turn) {
  const data = join(root, `data-${oneByOne}-${turn}`); mkdirSync(data);
  const env = { ...process.env, OW_DESKTOP_DATA_DIR: data, OW_DESKTOP_DEBUG_PORT: String(PORT), OW_DESKTOP_OPEN_LOG_ONLY: '1', OW_DESKTOP_HIDDEN: '1', OW_SERVICE_NO_TRAY: '1', OW_DESKTOP_TEST_GRANT: home, OW_SERVICE_PIPE: `scale${oneByOne}${turn}`, OW_SERVICE_DATA_DIR: join(data, 'service'), ...(oneByOne ? { OW_DESKTOP_ONE_BY_ONE: '1' } : {}) };
  const proc = spawn(join(OUT, 'OnlyWorlds-test.exe'), [], { env, stdio: 'ignore', windowsHide: true }); let browser;
  try {
    for (let n = 0; n < 300; n++) { try { if ((await fetch(`http://127.0.0.1:${PORT}/json/version`)).ok) break; } catch {} await sleep(200); }
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`);
    const page = async (s) => { for (let n = 0; n < 600; n++) { const p = browser.contexts().flatMap((c) => c.pages()).find((x) => x.url().startsWith(s)); if (p) return p; await sleep(50); } throw new Error('no page ' + s); };
    const atlas = await page('http://tauri.localhost'), chrome = await page('http://owwindow.localhost'), said = [];
    for (const p of [atlas, chrome]) p.on('dialog', (d) => d.dismiss().catch(() => {}));
    atlas.on('console', (m) => { if (['error', 'warning'].includes(m.type())) said.push(m.text().slice(0, 200)); });
    await atlas.waitForFunction(() => Boolean(window.__atlasTestApi));
    await atlas.evaluate(() => {
      const m = (window.__m = { long: 0, longMax: 0, calls: {}, out: 0, last: Date.now() });
      new PerformanceObserver((l) => { for (const e of l.getEntries()) { m.long += e.duration; m.longMax = Math.max(m.longMax, e.duration); } }).observe({ entryTypes: ['longtask'] });
      const f = window.fetch; window.fetch = function (u, o) { const c = /ipc\.localhost\/([a-z_]+)/.exec(String(u?.url ?? u))?.[1]; if (c) m.calls[c] = (m.calls[c] ?? 0) + 1; m.out++; const r = f.call(this, u, o); const end = () => { m.out--; m.last = Date.now(); }; r.then(end, end); return r; };
    });
    const worst = { row: 0, shell: 0, atlas: 0 }; let stop = false;
    const watch = async (name, ask) => { while (!stop) { const t = Date.now(); await ask().catch(() => {}); worst[name] = Math.max(worst[name], Date.now() - t); await sleep(100); } };
    const t0 = Date.now();
    const watches = [watch('row', () => chrome.evaluate(() => 1)), watch('shell', () => chrome.evaluate(() => window.__TAURI_INTERNALS__.invoke('panel_state'))), watch('atlas', () => atlas.evaluate(() => 1))];
    void atlas.evaluate(async () => {
      await window.__atlasTestApi.setupHomeFolder();
      const row = () => document.querySelector('[data-role="open-world"]');
      for (let n = 0; n < 1200 && !row(); n++) { if (n % 20 === 0 && !row()) document.querySelector('[data-action="mode-worlds"]')?.click(); await new Promise((r) => setTimeout(r, 50)); }
      window.__pressed = Date.now(); row().click();
    }).catch((e) => said.push('open: ' + String(e).slice(0, 200)));
    let here = null, count = 0;
    while (Date.now() - t0 < 240000) {
      const a = await atlas.evaluate(() => { const s = window.__atlasTestApi.getState(); return { p: window.__pressed ?? null, w: Boolean(s.active?.worldId), n: s.data?.elements?.length ?? 0 }; }).catch(() => ({}));
      if (a.w && a.n > N * 0.9) { here = Date.now() - a.p; count = a.n; break; }
      await sleep(150);
    }
    const m = await atlas.evaluate(() => structuredClone(window.__m)), atOpen = { ...worst };
    // the look at the folder: from the window's front to the last answer, once nothing has been asked for 3 s
    const quiet = async (most) => { const t = Date.now(); while (Date.now() - t < most) { if (await atlas.evaluate(() => window.__m.out === 0 && Date.now() - window.__m.last > 3000).catch(() => false)) return true; await sleep(200); } return false; };
    let look = null;
    if (here !== null && await quiet(60000)) {
      for (const k of Object.keys(worst)) worst[k] = 0;
      const was = await atlas.evaluate(() => { const c = { ...window.__m.calls }; window.__lookAt = Date.now(); window.dispatchEvent(new Event('focus')); return c; });
      await sleep(500); await quiet(90000);
      look = await atlas.evaluate((was) => ({ ms: window.__m.last - window.__lookAt, calls: Object.fromEntries(Object.entries(window.__m.calls).map(([k, v]) => [k, v - (was[k] ?? 0)]).filter(([, v]) => v)) }), was);
      look['longest unanswered, ms'] = { ...worst };
    }
    stop = true; await Promise.race([Promise.all(watches), sleep(5000)]);
    console.log(JSON.stringify({ oneByOne, turn, 'press to world, ms': here, elements: count, 'longest unanswered, ms': atOpen, 'Atlas busy, ms': Math.round(m.long), 'its longest': Math.round(m.longMax), calls: m.calls, 'the look at the front': look, ...(here === null ? { said: said.slice(0, 8) } : {}) }));
  } catch (e) { console.log(JSON.stringify({ oneByOne, turn, failed: String(e).slice(0, 300) })); } finally {
    await browser?.close().catch(() => {});
    spawnSync(join(OUT, 'onlyworlds-service.exe'), ['quit'], { env, stdio: 'ignore', windowsHide: true, timeout: 10000 });
    spawnSync('taskkill', ['/PID', String(proc.pid), '/T', '/F'], { stdio: 'ignore' }); await sleep(3000);
    // an app ended by force leaves the folder's lock behind, and the next start would wait for an answer about it
    rmSync(join(world, '.atlas', 'lock'), { force: true });
  }
}
for (let t = 1; t <= STARTS; t++) for (const one of [1, 0]) await start(one, t);
process.exit(0);
