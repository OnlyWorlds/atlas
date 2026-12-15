// Measures, once, what Chrome's File System Access answers for each operation
// Atlas makes on a file another program holds open (contract §9.5, §8 "Busy is
// per operation"). Chrome is driven by Playwright (channel 'chrome'); its folder
// dialog and permission prompt are pressed by press-dialogs.ps1. The holder is a
// separate PowerShell process. Writes chrome-busy.json beside the folder it is given.
//
//   node desktop/scripts/chrome-busy/measure.mjs <empty work folder>
import { createServer } from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const here = dirname(fileURLToPath(import.meta.url));
const work = process.argv[2];
if (!work) throw new Error('usage: measure.mjs <work folder>');
const folder = join(work, 'held-world');
mkdirSync(folder, { recursive: true });

const page = `<!doctype html><meta charset=utf-8><title>held-measure</title><button id=pick>pick</button>
<script>
document.getElementById('pick').onclick = async () => {
  try { window.dir = await showDirectoryPicker({ mode: 'readwrite' }); window.pickState = 'ok'; }
  catch (e) { window.pickState = 'err ' + e.name + ': ' + e.message; }
};
</script>`;
const server = createServer((_q, r) => { r.writeHead(200, { 'content-type': 'text/html' }); r.end(page); });
await new Promise(res => server.listen(0, '127.0.0.1', res));
const url = `http://127.0.0.1:${server.address().port}/`;

// Headed (its prompts exist only there), but off screen: the window never sits over the person's
// own work on a shared computer.
const browser = await chromium.launch({ channel: 'chrome', headless: false, args: ['--window-position=-32000,-32000'] });
const tab = await (await browser.newContext()).newPage();
const version = browser.version();
await tab.goto(url);
await tab.click('#pick');
const press = spawnSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(here, 'press-dialogs.ps1'), '-Folder', folder, '-Title', 'held-measure'], { encoding: 'utf8' });
console.log(press.stdout.trim());
await tab.waitForFunction(() => window.pickState, null, { timeout: 30000 });
const pickState = await tab.evaluate(() => window.pickState);
if (pickState !== 'ok') throw new Error('pick: ' + pickState);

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

const modes = [
  { access: 'ReadWrite', share: 'None' },
  { access: 'Read', share: 'Read' },
  { access: 'Read', share: 'ReadWrite' },
];
const results = { chrome: version, measuredAt: new Date().toISOString(), modes: [] };
for (const m of modes) {
  const row = { hold: `${m.access}/${m.share}`, ops: {} };
  const file = join(folder, 'held.json');
  writeFileSync(file, '{"before":true}\n');
  const op = async (label, setup, act) => {
    // setup runs before the hold, act during it
    await tab.evaluate(setup);
    const release = await hold(file, m.access, m.share);
    const got = await tab.evaluate(act);
    await release();
    row.ops[label] = got;
  };
  const fh = `window.fh = await window.dir.getFileHandle('held.json');`;
  const wrap = (body) => `(async () => { try { ${body}; return 'ok'; } catch (e) { return e.name + ': ' + e.message; } })()`;
  await op('getFile', `(async()=>{${fh}})()`, wrap(`await window.fh.getFile()`));
  await op('read (getFile+text)', `(async()=>{${fh}})()`, wrap(`await (await window.fh.getFile()).text()`));
  await op('staging createWritable()', `(async()=>{${fh}})()`, wrap(`window.w = await window.fh.createWritable(); await window.w.abort()`));
  await op('staging createWritable({keepExistingData:true})', `(async()=>{${fh}})()`, wrap(`window.w = await window.fh.createWritable({keepExistingData:true}); await window.w.abort()`));
  await op('staging write()', `(async()=>{${fh} window.w = await window.fh.createWritable();})()`, wrap(`await window.w.write('{"after":true}'); await window.w.abort()`));
  await op('commit close()', `(async()=>{${fh} window.w = await window.fh.createWritable(); await window.w.write('{"after":true}\\n');})()`, wrap(`await window.w.close()`));
  row.fileAfter = readFileSync(file, 'utf8');
  results.modes.push(row);
}
// A refusal that is not a hold: a read-only file (attribute), each operation.
{
  const file = join(folder, 'readonly.json');
  writeFileSync(file, '{"before":true}\n');
  spawnSync('attrib', ['+R', file]);
  const wrap = (body) => `(async () => { try { ${body}; return 'ok'; } catch (e) { return e.name + ': ' + e.message; } })()`;
  const fh = `const h = await window.dir.getFileHandle('readonly.json');`;
  const ro = { hold: 'read-only attribute, no hold', ops: {} };
  ro.ops['read (getFile+text)'] = await tab.evaluate(wrap(`${fh} await (await h.getFile()).text()`));
  ro.ops['staging createWritable({keepExistingData:true})'] = await tab.evaluate(wrap(`${fh} const w = await h.createWritable({keepExistingData:true}); await w.abort()`));
  ro.ops['commit close()'] = await tab.evaluate(wrap(`${fh} const w = await h.createWritable(); await w.write('x'); await w.close()`));
  ro.ops['removeEntry'] = await tab.evaluate(wrap(`await window.dir.removeEntry('readonly.json')`));
  spawnSync('attrib', ['-R', file]);
  try { ro.fileAfter = readFileSync(file, 'utf8'); } catch { ro.fileAfter = '(removed)'; }
  results.modes.push(ro);
}
// A read-back is a read: measured as 'read (getFile+text)' above.
writeFileSync(join(work, 'chrome-busy.json'), JSON.stringify(results, null, 2));
console.log(JSON.stringify(results, null, 2));
await browser.close();
server.close();
