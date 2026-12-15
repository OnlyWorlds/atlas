// Measures, once, what Chrome's File System Access answers for each operation
// Atlas makes in a folder that refuses to be written (the folder, not a file in
// it): a new file, a new folder, a remove, a move, and a write to a file already
// there. The folder is handed to Chrome writable, then made read-only one way at
// a time by its access list or its attribute, and put back after.
//
// No folder dialog: the folder is dropped on the page through Chrome's DevTools
// input (Input.dispatchDragEvent with its path), the page takes its handle by
// getAsFileSystemHandle and asks for write; press-prompt.ps1 grants Chrome's
// prompt by UI Automation's Invoke, inside this Chrome's own windows only.
// Writes chrome-readonly-folder.json beside the folder it is given.
//
//   node desktop/scripts/chrome-busy/measure-folder.mjs <empty work folder>
import { createServer } from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync, existsSync, readdirSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const here = dirname(fileURLToPath(import.meta.url));
const work = process.argv[2];
if (!work) throw new Error('usage: measure-folder.mjs <work folder>');
const root = join(work, 'ro-world');
mkdirSync(root, { recursive: true });
const user = process.env.USERNAME;
if (!user) throw new Error('USERNAME is not set');

const page = `<!doctype html><meta charset=utf-8><title>ro-measure</title>
<div id=zone style="width:400px;height:300px;background:#ddd">drop</div><button id=ask>ask</button>
<script>
const z = document.getElementById('zone');
z.addEventListener('dragover', e => e.preventDefault());
z.addEventListener('drop', e => {
  e.preventDefault();
  e.dataTransfer.items[0].getAsFileSystemHandle().then(h => { window.root = h; window.dropState = h.kind; }, e => { window.dropState = 'err ' + e.name; });
});
document.getElementById('ask').onclick = async () => {
  try { window.askState = await window.root.requestPermission({ mode: 'readwrite' }); }
  catch (e) { window.askState = 'err ' + e.name + ': ' + e.message; }
};
</script>`;
const server = createServer((_q, r) => { r.writeHead(200, { 'content-type': 'text/html' }); r.end(page); });
await new Promise(res => server.listen(0, '127.0.0.1', res));
const url = `http://127.0.0.1:${server.address().port}/`;

// Headed (its prompts exist only there), but off screen: the window never sits over the person's
// own work on a shared computer.
const browser = await chromium.launch({ channel: 'chrome', headless: false, args: ['--window-position=-32000,-32000'] });
const context = await browser.newContext();
const tab = await context.newPage();
await tab.goto(url);
const cdp = await context.newCDPSession(tab);
const drag = { items: [], files: [root], dragOperationsMask: 1 | 2 | 16 };
for (const type of ['dragEnter', 'dragOver', 'drop']) await cdp.send('Input.dispatchDragEvent', { type, x: 100, y: 100, data: drag });
await tab.waitForFunction(() => window.dropState, null, { timeout: 10000 });
if ((await tab.evaluate(() => window.dropState)) !== 'directory') throw new Error('drop: ' + await tab.evaluate(() => window.dropState));
await tab.click('#ask');
const press = spawnSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(here, 'press-prompt.ps1'), '-Title', 'ro-measure'], { encoding: 'utf8' });
console.log(press.stdout.trim());
await tab.waitForFunction(() => window.askState, null, { timeout: 10000 });
const askState = await tab.evaluate(() => window.askState);
if (askState !== 'granted') throw new Error('permission: ' + askState);

const icacls = (...args) => {
  const r = spawnSync('icacls', args, { encoding: 'utf8' });
  if (r.status !== 0) throw new Error('icacls ' + args.join(' ') + ': ' + r.stdout + r.stderr);
};
const attrib = (...args) => spawnSync('attrib', args, { encoding: 'utf8' });

// Each way a person on Windows meets a folder that will not take writes.
const ways = [
  {
    name: 'access list: read and run only (as Program Files is to a standard user)',
    on: f => icacls(f, '/inheritance:r', '/grant:r', `${user}:(OI)(CI)RX`),
    off: f => { icacls(f, '/grant:r', `${user}:(OI)(CI)F`); icacls(f, '/inheritance:e'); icacls(f, '/reset', '/T'); },
  },
  {
    name: 'access list: Deny Write (the Security tab)',
    on: f => icacls(f, '/deny', `${user}:(OI)(CI)W`),
    off: f => { icacls(f, '/remove:d', user); icacls(f, '/reset', '/T'); },
  },
  {
    name: 'attribute: the folder read-only (attrib +R)',
    on: f => attrib('+R', f),
    off: f => attrib('-R', f),
  },
];

const wrap = (body) => `(async () => { try { ${body}; return 'ok'; } catch (e) { return e.name + ': ' + e.message; } })()`;
const results = { chrome: browser.version(), measuredAt: new Date().toISOString(), ways: [] };
for (const [i, way] of ways.entries()) {
  // A world-shaped folder of its own for each way, made while it is writable.
  const sub = `w${i}`;
  const f = join(root, sub);
  mkdirSync(join(f, 'Character'), { recursive: true });
  for (const n of ['existing.json', 'tomove.json', 'towrite.json']) writeFileSync(join(f, n), '{"before":true}\n');
  writeFileSync(join(f, 'Character', 'c.json'), '{"before":true}\n');
  await tab.evaluate(`(async()=>{ window.w = await window.root.getDirectoryHandle('${sub}'); window.ch = await window.w.getDirectoryHandle('Character'); })()`);
  way.on(f);
  const row = { way: way.name, ops: {} };
  try {
    row.ops['getFileHandle(new, create)'] = await tab.evaluate(wrap(`await window.w.getFileHandle('new.json', { create: true })`));
    row.ops['getFileHandle(new, create) in a subfolder'] = await tab.evaluate(wrap(`await window.ch.getFileHandle('new.json', { create: true })`));
    row.ops['new file: createWritable, write, close'] = await tab.evaluate(wrap(`const h = await window.w.getFileHandle('new2.json', { create: true }); const s = await h.createWritable(); await s.write('{}'); await s.close()`));
    row.ops['getFileHandle(existing, create)'] = await tab.evaluate(wrap(`await window.w.getFileHandle('towrite.json', { create: true })`));
    row.ops['getDirectoryHandle(existing, create)'] = await tab.evaluate(wrap(`await window.w.getDirectoryHandle('Character', { create: true })`));
    row.ops['getDirectoryHandle(new, create)'] =await tab.evaluate(wrap(`await window.w.getDirectoryHandle('newdir', { create: true })`));
    row.ops['removeEntry(existing file)'] = await tab.evaluate(wrap(`await window.w.removeEntry('existing.json')`));
    row.ops['removeEntry(file in a subfolder)'] = await tab.evaluate(wrap(`await window.ch.removeEntry('c.json')`));
    row.ops['move(existing file, new name)'] = await tab.evaluate(wrap(`const h = await window.w.getFileHandle('tomove.json'); await h.move('moved.json')`));
    row.ops['existing file: createWritable'] = await tab.evaluate(wrap(`const h = await window.w.getFileHandle('towrite.json'); const s = await h.createWritable(); await s.abort()`));
    row.ops['existing file: createWritable, write, close'] = await tab.evaluate(wrap(`const h = await window.w.getFileHandle('towrite.json'); const s = await h.createWritable(); await s.write('{"after":true}'); await s.close()`));
  } finally {
    way.off(f);
  }
  row.filesAfter = readdirSync(f).sort();
  row.characterAfter = existsSync(join(f, 'Character')) ? readdirSync(join(f, 'Character')).sort() : '(gone)';
  results.ways.push(row);
}

// The other side of each name: the same calls on a file another program holds
// open, in a folder that takes writes. A name both sides answer cannot say read-only.
/** A separate process holding `path` open with the given access and share. */
async function hold(path, access, share) {
  const ps = spawn('powershell', ['-NoProfile', '-Command',
    `$f=[IO.File]::Open('${path}','Open','${access}','${share}'); 'held'; [Console]::In.ReadLine() | Out-Null; $f.Close()`]);
  await new Promise((res, rej) => {
    ps.stdout.on('data', d => { if (String(d).includes('held')) res(); });
    ps.on('exit', c => rej(new Error('holder exited ' + c)));
  });
  return () => new Promise(res => { ps.on('exit', res); ps.stdin.end('\n'); });
}
results.holds = [];
const holdModes = [
  { access: 'ReadWrite', share: 'None' },
  { access: 'Read', share: 'Read' },
  { access: 'Read', share: 'ReadWrite' },
];
{
  const f = join(root, 'held');
  mkdirSync(f, { recursive: true });
  await tab.evaluate(`(async()=>{ window.hd = await window.root.getDirectoryHandle('held'); })()`);
  for (const m of holdModes) {
    const row = { hold: `${m.access}/${m.share}`, ops: {} };
    const op = async (label, file, act) => {
      writeFileSync(join(f, file), '{"before":true}\n');
      const release = await hold(join(f, file), m.access, m.share);
      row.ops[label] = await tab.evaluate(wrap(act));
      await release();
    };
    await op('getFileHandle(held, create)', 'a.json', `await window.hd.getFileHandle('a.json', { create: true })`);
    await op('removeEntry(held)', 'b.json', `await window.hd.removeEntry('b.json')`);
    await op('move(held, new name)', 'c.json', `const h = await window.hd.getFileHandle('c.json'); await h.move('c-moved.json')`);
    row.filesAfter = readdirSync(f).sort();
    for (const n of readdirSync(f)) rmSync(join(f, n), { force: true });
    results.holds.push(row);
  }
}
writeFileSync(join(work, 'chrome-readonly-folder.json'), JSON.stringify(results, null, 2));
console.log(JSON.stringify(results, null, 2));
await browser.close();
server.close();
