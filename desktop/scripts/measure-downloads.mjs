// S5, measured once: what the shell does with Atlas's file saves, which go by
// a `blob:` address and `a[download]` (src/middle/import-room.ts:940-950,
// revoked at once; src/setup/world-download.ts:71-85, revoked after 60 s).
// The page is driven through a bare CDP socket, never Playwright: Playwright
// sets the browser's download behaviour when it attaches (its own folder,
// GUID names), which is not what a person's app does.
//   node desktop/scripts/measure-downloads.mjs
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

const exe = join(import.meta.dirname, '..', 'out', 'test', 'OnlyWorlds-test.exe');
const data = mkdtempSync(join(tmpdir(), 'ow-dl-data-'));
const grant = mkdtempSync(join(tmpdir(), 'ow-dl-grant-'));
const downloads = join(homedir(), 'Downloads');
const stamp = Date.now();
const names = { immediate: `ow-s5-immediate-${stamp}.json`, later: `ow-s5-later-${stamp}.zip` };
const p = spawn(exe, [], { env: { ...process.env, OW_DESKTOP_DATA_DIR: data, OW_DESKTOP_TEST_GRANT: grant, OW_DESKTOP_DEBUG_PORT: '9333', OW_DESKTOP_OPEN_LOG_ONLY: '1' }, stdio: 'ignore' });
let target;
for (let i = 0; i < 80 && !target; i++) {
  await new Promise(r => setTimeout(r, 500));
  try { target = (await (await fetch('http://127.0.0.1:9333/json/list')).json()).find(t => t.type === 'page' && t.url.startsWith('http://tauri.localhost')); } catch {}
}
await new Promise(r => setTimeout(r, 2500));
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise(r => ws.addEventListener('open', r));
let id = 0;
const send = (method, params) => new Promise(res => { const n = ++id; const on = (ev) => { const m = JSON.parse(ev.data); if (m.id === n) { ws.removeEventListener('message', on); res(m); } }; ws.addEventListener('message', on); ws.send(JSON.stringify({ id: n, method, params })); });
const before = new Set(readdirSync(downloads));
// One save per press, each a real mouse press on a button (CDP Input), as a
// person makes them: Chromium limits downloads a page starts without one.
const arm = (name, body, type, revokeMs) => `(() => {
  document.getElementById('ow-s5')?.remove();
  const b = document.createElement('button'); b.id = 'ow-s5'; b.textContent = 'save';
  b.style.cssText = 'position:fixed;left:10px;top:10px;width:120px;height:60px;z-index:2147483647';
  b.onclick = () => {
    const url = URL.createObjectURL(new Blob([${JSON.stringify(body)}], { type: ${JSON.stringify(type)} }));
    const a = document.createElement('a'); a.href = url; a.download = ${JSON.stringify(name)}; document.body.appendChild(a); a.click(); a.remove();
    if (${revokeMs} === 0) URL.revokeObjectURL(url); else setTimeout(() => URL.revokeObjectURL(url), ${revokeMs});
  };
  document.body.appendChild(b);
  return 'armed';
})()`;
const press = async () => {
  for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x: 60, y: 40, button: 'left', clickCount: 1 });
};
console.log((await send('Runtime.evaluate', { expression: arm(names.immediate, '{"s5":"immediate"}', 'application/json', 0) })).result?.result?.value);
await press();
await new Promise(r => setTimeout(r, 6000));
console.log((await send('Runtime.evaluate', { expression: arm(names.later, 'PK-not-really-a-zip', 'application/zip', 60000) })).result?.result?.value);
await press();
await new Promise(r => setTimeout(r, 10000));
await send('Runtime.evaluate', { expression: "document.getElementById('ow-s5')?.remove()" });
const appeared = readdirSync(downloads).filter(n => !before.has(n));
const result = { appearedInDownloads: appeared.map(n => ({ name: n, bytes: statSync(join(downloads, n)).size, text: readFileSync(join(downloads, n), 'utf8').slice(0, 40) })) };
for (const [k, n] of Object.entries(names)) result[k] = existsSync(join(downloads, n)) ? 'landed in Downloads under its own name' : 'not in Downloads';
result.pageAfter = (await send('Runtime.evaluate', { expression: 'location.href' })).result?.result?.value;
result.downloadLog = existsSync(join(data, 'download.log')) ? readFileSync(join(data, 'download.log'), 'utf8') : '(no download events)';
console.log(JSON.stringify(result, null, 2));
ws.close();
spawnSync('taskkill', ['/PID', String(p.pid), '/T', '/F']);
for (const n of [...Object.values(names), ...appeared]) rmSync(join(downloads, n), { force: true });
