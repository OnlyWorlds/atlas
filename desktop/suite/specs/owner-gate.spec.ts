/**
 * The owner's gate of 2026-11-28 (branch at 33112fab): each finding the owner
 * ruled to be confirmed is a case here, first read red on the branch as handed
 * in, then green on its fix.
 * - MUST-1: a folder that is, contains or sits inside the app's data or install
 *   folder, the home folder and a drive's root are refused; a grant the
 *   refusals would refuse is dropped at start, with its tokens; nothing inside
 *   the app's folders is reachable by any command.
 * - SHOULD-1: an earlier gate's ceiling never answers a later gate.
 * - SHOULD-2: an update's gate runs Atlas's landing check, as a close's does.
 * - SHOULD-4: the write watch sees a failure before `createWritable` (a create, a remove).
 * - SHOULD-6: no frame or window of the app's own origin keeps WebView2's own
 *   pickers or `getAsFileSystemHandle`.
 */
import { test, expect, chromium } from 'playwright/test';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, parse } from 'node:path';
import { closeWindowOf, freshDir, launchApp, NEEDS_VISIBLE, PORT, sleep, testExe, VISIBLE } from '../lib/app';
import { dialogsOf, pressDialog, waitDialog } from '../lib/native-dialog';

test.setTimeout(180_000);

async function pickIn(grant: string, dataDir?: string): Promise<string> {
  const app = await launchApp({ grant, dataDir });
  try {
    return await app.page.evaluate(async () => {
      try { const h = await (window as any).showDirectoryPicker({ mode: 'readwrite' }); return 'granted ' + h.name; } catch (e: any) { return e.name; }
    });
  } finally { await app.close().catch(() => app.kill()); }
}

test.describe('MUST-1: the app\'s own folders are never under a grant', () => {
  test('a test grant on a folder that contains the data folder is refused, and the page cannot write grants.json', async () => {
    const grant = freshDir('contains-data');
    const dataDir = join(grant, 'app-data');
    mkdirSync(dataDir, { recursive: true });
    const before = JSON.stringify({ version: 1, grants: [], vault: {} });
    writeFileSync(join(dataDir, 'grants.json'), before);
    const app = await launchApp({ grant, dataDir });
    let answer = '';
    try {
      answer = await app.page.evaluate(async () => {
        let root: any;
        try { root = await (window as any).showDirectoryPicker({ mode: 'readwrite' }); } catch (e: any) { return 'pick ' + e.name; }
        try {
          const f = await (await root.getDirectoryHandle('app-data')).getFileHandle('grants.json', { create: true });
          const w = await f.createWritable();
          await w.write(JSON.stringify({ version: 1, grants: [{ id: 'x', path: 'C:\\', kind: 'directory' }], vault: { 'owv1.forged': { grant: 'x', rel: [] } } }));
          await w.close();
          return 'wrote grants.json';
        } catch (e: any) { return 'write ' + e.name; }
      });
    } finally { await app.close().catch(() => app.kill()); }
    const after = existsSync(join(dataDir, 'grants.json')) ? readFileSync(join(dataDir, 'grants.json'), 'utf8') : '';
    expect(after.includes('owv1.forged'), 'grants.json holds the page\'s forged grant').toBe(false);
    expect(answer).toBe('pick AbortError');
  });

  test('a grant in grants.json that the refusals would refuse is dropped at start, with its tokens', async () => {
    const outer = freshDir('stored-outer');
    const dataDir = join(outer, 'app-data');
    mkdirSync(dataDir, { recursive: true });
    // a grant over the folder that holds the data folder, and a stored token under it, as a page could have forged them
    writeFileSync(join(dataDir, 'grants.json'), JSON.stringify({
      version: 1,
      grants: [{ id: 'g1', path: outer, kind: 'directory', test: false }],
      vault: { 'owv1.stored-over-data': { grant: 'g1', rel: [] } },
    }, null, 2));
    const app = await launchApp({ dataDir });
    let rebuilt: string | null;
    try {
      rebuilt = await app.page.evaluate(async () => {
        const h = await (window as any).__owShell.vault.rebuild('owv1.stored-over-data');
        if (!h) return null;
        // a handle came back: reach the grant list through it
        try { const f = await (await h.getDirectoryHandle('app-data')).getFileHandle('grants.json'); return 'reached ' + (await (await f.getFile()).text()).length + ' bytes'; } catch (e: any) { return 'handle, then ' + e.name; }
      });
    } finally { await app.close().catch(() => app.kill()); }
    expect(rebuilt).toBeNull();
    expect(readFileSync(join(dataDir, 'grants.json'), 'utf8').includes('owv1.stored-over-data')).toBe(false);
  });

  test('the home folder and a drive\'s root are refused; a folder holding a test exe run in place is not (round B, P18)', async () => {
    expect(await pickIn(homedir()), 'the home folder').toBe('AbortError');
    expect(await pickIn(parse(homedir()).root), 'the drive root').toBe('AbortError');
    // round B, P18 (over round A's §9.3, and this case's first form): only an exe run from the installer's
    // folder fences it whole; a test exe run in place does not, and beside it nothing is planted (round-b.spec.ts)
    expect(await pickIn(dirname(dirname(testExe()))), 'a folder that holds the test exe\'s folder').toMatch(/^granted /);
  });
});

test('SHOULD-1: an earlier gate\'s ceiling never answers a later gate', async () => {
  // the lost-changes dialog is a native window, pressed by UI Automation (the owner's ruling)
  test.skip(!VISIBLE, NEEDS_VISIBLE);
  const app = await launchApp();
  try {
    // gate 1: the flush says it did not write; the person keeps the window
    await app.page.evaluate(() => (window as any).__owShell.setLeaveFlush(async () => false));
    const t0 = Date.now();
    closeWindowOf(app.pid);
    await waitDialog(app.pid, 15000);
    expect(pressDialog(app.pid, 'Keep the window open')).toBe(true);
    // gate 2, four seconds on: a flush that writes, slowly (Atlas's busy retries), and then says so
    await app.page.evaluate(() => (window as any).__owShell.setLeaveFlush(() => new Promise(r => setTimeout(() => r(true), 9000))));
    await sleep(Math.max(0, 4000 - (Date.now() - t0)));
    closeWindowOf(app.pid);
    // gate 1's ceiling falls at 11.5 s, inside gate 2's flush: no dialog may show, and the app closes once gate 2 says it wrote
    let seen: string[] = [];
    while (Date.now() - t0 < 16000 && app.proc.exitCode === null) {
      const d = dialogsOf(app.pid);
      if (d.length) { seen = d[0].texts; break; }
      await sleep(300);
    }
    expect(seen, 'a dialog shown while gate 2 was still writing').toEqual([]);
    await Promise.race([app.exited, sleep(10000)]);
    expect(app.proc.exitCode).toBe(0);
  } finally {
    if (app.proc.exitCode === null) { pressDialog(app.pid, 'Keep the window open'); await app.kill(); }
  }
});

test('SHOULD-2: an update\'s gate runs Atlas\'s landing check, as a close\'s does', async () => {
  const app = await launchApp();
  try {
    const r = await app.page.evaluate(async () => {
      let asked = 0;
      const onBefore = (e: Event) => { asked++; e.preventDefault(); };
      window.addEventListener('beforeunload', onBefore);
      try { await (window as any).__owShell.__gate('update'); } finally { window.removeEventListener('beforeunload', onBefore); }
      return asked;
    });
    expect(r, 'Atlas\'s beforeunload asked by an update\'s gate').toBe(1);
  } finally { await app.close().catch(() => app.kill()); }
});

test('SHOULD-4: the write watch sees a failed create and a failed remove, not only a failed commit', async () => {
  const app = await launchApp();
  try {
    const r = await app.page.evaluate(async () => {
      const api = (window as any).__atlasTestApi;
      const root = await api.grantRoot({ clear: true });
      await root.getDirectoryHandle('taken', { create: true });
      const full = await root.getDirectoryHandle('full', { create: true });
      await full.getFileHandle('one.json', { create: true });
      const out: Record<string, boolean> = {};
      let w = (window as any).__owShell.watchWrites();
      try { await root.getFileHandle('taken', { create: true }); } catch { /* TypeMismatchError: a file cannot be made where a folder is */ }
      out.create = w.failed(); w.stop();
      w = (window as any).__owShell.watchWrites();
      try { await root.removeEntry('full'); } catch { /* InvalidModificationError: not empty */ }
      out.remove = w.failed(); w.stop();
      // a probe that finds nothing is no failed write
      w = (window as any).__owShell.watchWrites();
      try { await root.getFileHandle('absent.json'); } catch { /* NotFoundError */ }
      try { await root.removeEntry('absent.json'); } catch { /* NotFoundError */ }
      out.probe = w.failed(); w.stop();
      return out;
    });
    expect(r).toEqual({ create: true, remove: true, probe: false });
  } finally { await app.close().catch(() => app.kill()); }
});

test.describe('SHOULD-6: no frame or window of the app\'s origin keeps WebView2\'s own pickers', () => {
  const ROADS = `(w) => ({
    showDirectoryPicker: typeof w.showDirectoryPicker === 'function' && !String(w.showDirectoryPicker).includes('pick_folder'),
    showOpenFilePicker: typeof w.showOpenFilePicker === 'function',
    showSaveFilePicker: typeof w.showSaveFilePicker === 'function' && !String(w.showSaveFilePicker).includes('pick_save_file'),
    getAsFileSystemHandle: typeof w.DataTransferItem?.prototype?.getAsFileSystemHandle === 'function',
  })`;
  const NONE = { showDirectoryPicker: false, showOpenFilePicker: false, showSaveFilePicker: false, getAsFileSystemHandle: false };

  test('an about:blank frame and a srcdoc frame made by the page (a frame of a real same-origin page cannot load: the policy has frame-ancestors none)', async () => {
    const app = await launchApp();
    try {
      const r = await app.page.evaluate(`(async () => {
        const of = ${ROADS};
        const blank = document.createElement('iframe');
        document.body.append(blank);
        const viaElement = of(blank.contentWindow);
        let idx = -1; for (let i = 0; i < window.frames.length; i++) if (window.frames[i] === blank.contentWindow) idx = i;
        const viaFrames = of(window.frames[idx]);
        const same = document.createElement('iframe');
        same.srcdoc = '<p>srcdoc</p>';
        await new Promise(res => { same.onload = res; document.body.append(same); });
        const sameOrigin = of(same.contentWindow);
        blank.remove(); same.remove();
        return { viaElement, viaFrames, sameOrigin };
      })()`) as any;
      expect(r).toEqual({ viaElement: NONE, viaFrames: NONE, sameOrigin: NONE });
    } finally { await app.close().catch(() => app.kill()); }
  });

  test('the second window (an address of the app\'s own origin)', async () => {
    const app = await launchApp();
    let second: Awaited<ReturnType<typeof chromium.connectOverCDP>> | null = null;
    try {
      await app.page.evaluate(() => { const a = document.createElement('a'); a.href = 'changelog.html'; a.target = '_blank'; a.rel = 'noopener'; document.body.appendChild(a); a.click(); a.remove(); });
      let aux: any = null;
      for (let i = 0; i < 20 && !aux; i++) {
        await sleep(500);
        const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json() as Array<{ url: string }>;
        if (!list.some(t => t.url.includes('/changelog.html'))) continue;
        second = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`);
        aux = second.contexts().flatMap(c => c.pages()).find(p => p.url().includes('/changelog.html')) ?? null;
      }
      expect(aux, 'the second window').toBeTruthy();
      const r = await aux.evaluate(`(${ROADS})(window)`);
      expect(r).toEqual(NONE);
    } finally { await second?.close(); await app.close().catch(() => app.kill()); }
  });
});

test.describe('SHOULD-5: a cloud placeholder (a reparse point that is not a link) is a folder and a file, as on any disk', () => {
  // Registers a sync root on a folder of the suite's own (no administrator, no sign-in), so it runs only when asked.
  test.skip(process.env.OW_SUITE_CLOUD !== '1', 'OW_SUITE_CLOUD=1 runs it (it registers, then unregisters, a Cloud Files sync root)');
  test('names as the disk spells them; a recursive remove takes the folder; a read and a write go through', async () => {
    const { spawnSync } = await import('node:child_process');
    const grant = freshDir('cloud-root');
    const script = join(__dirname, '..', 'lib', 'cloud-placeholder.ps1');
    const made = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, '-Root', grant, '-Action', 'make'], { encoding: 'utf8' });
    console.log(made.stdout.trim());
    expect(made.stdout).toContain('tag=Reparse Tag Value : 0x9000601a');
    const app = await launchApp({ grant });
    try {
      const r = await app.page.evaluate(async () => {
        const root = await (window as any).__atlasTestApi.grantRoot();
        const out: Record<string, unknown> = {};
        const home = await root.getDirectoryHandle('home of worlds');
        out.name = home.name;
        const full = await home.getDirectoryHandle('FULL');
        out.childName = full.name;
        out.read = await (await (await full.getFileHandle('one.json')).getFile()).text();
        const w = await (await full.getFileHandle('one.json')).createWritable(); await w.write('{"a":1}'); await w.close();
        out.written = await (await (await full.getFileHandle('one.json')).getFile()).text();
        try { await root.removeEntry('Home Of Worlds', { recursive: true }); out.removed = 'removed'; } catch (e: any) { out.removed = e.name; }
        return out;
      });
      expect(r).toEqual({ name: 'Home Of Worlds', childName: 'full', read: '{}', written: '{"a":1}', removed: 'removed' });
      expect(existsSync(join(grant, 'Home Of Worlds'))).toBe(false);
    } finally {
      await app.close().catch(() => app.kill());
      const un = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, '-Root', grant, '-Action', 'unregister'], { encoding: 'utf8' });
      console.log(un.stdout.trim());
    }
  });
});
