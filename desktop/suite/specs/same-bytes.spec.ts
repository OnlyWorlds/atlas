/**
 * P2: the same bytes as Atlas writes. One fixture (tests/fixtures/
 * folder-conformance/world, read where it is), opened and given one scripted
 * update to an element that exists, by the web build on the dev server's
 * private storage (Chromium) and by the shell's test-door build on a real
 * folder, each through the test door with the same fixed clock and tab id and
 * the heartbeat off, each read after awaitTidies(). The two trees are equal
 * byte for byte, empty folders included, bar `.atlas/lock`.
 */
import { test, expect, chromium } from 'playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { launchApp, readTreeBytes } from '../lib/app';
import { REPO } from '../lib/launch-md';

test.setTimeout(900_000);
const WORLD = join(REPO, 'tests', 'fixtures', 'folder-conformance', 'world');
const EDIT_ID = '11111111-2222-4333-8444-555555555507';

function fixtureFiles(): Array<{ path: string; b64: string }> {
  const out: Array<{ path: string; b64: string }> = [];
  const walk = (d: string) => { for (const n of readdirSync(d)) { const p = join(d, n); if (statSync(p).isDirectory()) walk(p); else out.push({ path: relative(WORLD, p).split(sep).join('/'), b64: readFileSync(p).toString('base64') }); } };
  walk(WORLD);
  return out;
}

/** The one script, run in either page: seed, open, one update, tidies, close, then (for private storage) read the tree. */
const SCRIPT = async ({ files, editId, readBack, root: rootKind }: { files: Array<{ path: string; b64: string }>; editId: string; readBack: boolean; root: 'opfs' | 'grant' }) => {
  const api = (window as any).__atlasTestApi;
  let root: FileSystemDirectoryHandle;
  if (rootKind === 'opfs') {
    // the case's own folder only (a fresh context's storage is empty): the root also holds the page's own files
    // while it boots, Atlas's storage probe among them, whose open writable refuses a removeEntry
    // (NoModificationAllowedError) or whose swap file is gone by the time it is removed (NotFoundError)
    const opfs = await navigator.storage.getDirectory();
    await opfs.removeEntry('same-bytes', { recursive: true }).catch((e: unknown) => { if ((e as { name?: string })?.name !== 'NotFoundError') throw e; });
    root = await opfs.getDirectoryHandle('same-bytes', { create: true });
  } else root = await api.grantRoot({ clear: true });
  for (const f of files) {
    const parts = f.path.split('/'); const name = parts.pop()!;
    let dir = root; for (const s of parts) dir = await dir.getDirectoryHandle(s, { create: true });
    const w = await (await dir.getFileHandle(name, { create: true })).createWritable();
    await w.write(Uint8Array.from(atob(f.b64), c => c.charCodeAt(0))); await w.close();
  }
  const store = new api.FsFolderStore({ tabId: 'same-bytes-tab', disableHeartbeat: true, clock: () => '2026-11-27T12:00:00.000Z' });
  await store.open(root);
  await store.listElements();
  await store.updateElement(editId, { description: 'One scripted update.' });
  await store.awaitTidies();
  await store.close();
  if (!readBack) return null;
  const out: Record<string, string> = {};
  const walk = async (dir: FileSystemDirectoryHandle, at: string) => {
    let any = false;
    for await (const [n, h] of (dir as any).entries()) {
      any = true;
      const p = at ? `${at}/${n}` : n;
      if (h.kind === 'directory') await walk(h, p);
      else { const b = new Uint8Array(await (await h.getFile()).arrayBuffer()); let s = ''; for (const x of b) s += String.fromCharCode(x); out[p] = btoa(s); }
    }
    if (!any && at) out[at + '/'] = '<empty dir>';
  };
  await walk(root, '');
  return out;
};

test('the web build on private storage and the shell on a real folder write the same bytes', async () => {
  const files = fixtureFiles();
  // the web build on the dev server, as Atlas's own e2e runs it
  let dev: ChildProcess | null = null;
  const up = async () => { try { return (await fetch('http://localhost:3045/')).ok; } catch { return false; } };
  if (!(await up())) {
    // vite itself (`npm run dev` is `vite`), with no shell between: its own pid is stopped at the end. Through npm and
    // a shell, `taskkill /T` on npm's pid left vite running after the run (gate 3's report; a vite of this case was
    // still listening on 3045 at the start of gate 5's session)
    dev = spawn(process.execPath, [join(REPO, 'node_modules', 'vite', 'bin', 'vite.js')], { cwd: REPO, stdio: 'ignore', windowsHide: true });
    for (let i = 0; i < 1200 && !(await up()); i++) await new Promise(r => setTimeout(r, 500));
  }
  const browser = await chromium.launch();
  let web: Record<string, string>;
  try {
    const page = await (await browser.newContext()).newPage();
    await page.goto('http://localhost:3045/');
    await page.waitForFunction(() => Boolean((window as any).__atlasTestApi));
    web = (await page.evaluate(SCRIPT, { files, editId: EDIT_ID, readBack: true, root: 'opfs' }))!;
  } finally {
    await browser.close();
    if (dev) { const d = dev; await new Promise<void>(res => { d.once('exit', () => res()); if (!d.kill()) res(); }); }
  }
  const app = await launchApp();
  try {
    await app.page.evaluate(SCRIPT, { files, editId: EDIT_ID, readBack: false, root: 'grant' });
  } finally { await app.close().catch(() => app.kill()); }
  const shell = readTreeBytes(app.grant!);
  const skip = (o: Record<string, string>) => Object.fromEntries(Object.entries(o).filter(([k]) => k !== '.atlas/lock'));
  const a = skip(web), b = skip(shell);
  const diff = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(k => a[k] !== b[k]).sort();
  console.log(`P2: ${Object.keys(a).length} entries on private storage, ${Object.keys(b).length} on the folder, ${diff.length} different`);
  expect(diff).toEqual([]);
  // the update reached both
  const edited = Object.entries(b).find(([, v]) => Buffer.from(v, 'base64').toString('utf8').includes('One scripted update.'));
  expect(edited).toBeTruthy();
});
