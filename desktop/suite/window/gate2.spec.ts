/**
 * Code gate 2's findings that need the shell, each a plant of its own: a check that read red on the
 * test build of d848e54a (the branch as gate 2 read it), then green with the finding fixed. Named by
 * finding (RULINGS-gate-2.md): `npx playwright test -c suite/playwright.window.config.ts gate2 -g "B2-M1"`.
 * Every run is hidden, with the sandbox's own service, pipe and Connect folders.
 */
import { test, expect } from 'playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { sandbox, openWindow, closeAll, panelState, sees, homeFolder, openGrantInAtlas, ps, H, ready, cleanupAll, type Win, type Sandbox } from './lib';

test.beforeAll(ready);
test.afterEach(cleanupAll);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const press = async (w: Win, sel: string) => {
  await w.chrome.waitForTimeout(350); // a question's presses take no press for 300 ms
  await w.chrome.locator(sel).first().click();
};
const inv = (page: import('playwright/test').Page, cmd: string, args: unknown = {}) =>
  page.evaluate(async ([c, a]) => { try { return { ok: await (window as any).__TAURI_INTERNALS__.invoke(c, a) }; } catch (e: any) { return { err: e?.code ?? e?.name ?? String(e?.message ?? e) }; } }, [cmd, args] as const);

async function withWorld(name: string, f: (w: Win, sb: Sandbox, folder: string) => Promise<void>, extra: Record<string, string> = {}) {
  const sb = sandbox(name, extra);
  const grant = homeFolder(sb);
  let w: Win | null = null;
  try {
    w = await openWindow(sb, { grant });
    await openGrantInAtlas(w.atlas, grant);
    await sees(w.chrome, ['Practice'], 90000, '#bar');
    await expect.poll(async () => (await panelState(w!.chrome)).open?.world?.state, { timeout: 90000 }).toBe('ready');
    await f(w, sb, (await panelState(w.chrome)).open.folder);
  } finally {
    await closeAll(w, sb);
  }
}

/** Suspends or resumes a process of the run's own, by its pid (so the service's door finds it 1,000 events behind). */
function suspend(pid: number, on: boolean) {
  const out = ps(`Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public static class Sus { [DllImport("ntdll.dll")] public static extern int NtSuspendProcess(IntPtr h); [DllImport("ntdll.dll")] public static extern int NtResumeProcess(IntPtr h); [DllImport("kernel32.dll")] public static extern IntPtr OpenProcess(uint a, bool i, uint p); }'; $h = [Sus]::OpenProcess(0x0800, $false, ${pid}); Write-Output ([Sus]::${on ? 'NtSuspendProcess' : 'NtResumeProcess'}($h))`);
  if (out.trim().split(/\r?\n/).pop() !== '0') throw new Error('suspend ' + on + ': ' + out);
}

/** The reads the service's record holds for a world, counted through the shell, 200 at a time. */
async function serviceReads(w: Win, world: string): Promise<number> {
  let before: number | null = null;
  let n = 0;
  for (;;) {
    const r = await inv(w.chrome, 'panel_record', before === null ? { world, limit: 200 } : { world, limit: 200, before });
    const lines: Array<{ n: number; kind: string }> = r.ok.lines;
    n += lines.filter((l) => l.kind === 'read').length;
    if (!r.ok.more || !lines.length) return n;
    before = Math.min(...lines.map((l) => l.n));
  }
}

test('B2-M1: a subscription dropped 1,000 behind and made again: the gap\'s read and problem reach the page, no hole left', async () => {
  test.setTimeout(300_000);
  await withWorld('b2m1', async (w, sb, folder) => {
    const b = new H.Bridge(sb);
    await b.init('claude-code', '2.1.4');
    const first = b.tool('get_me', {});
    await press(w, '[data-a="always"]');
    await first;
    await sees(w.chrome, ['Claude Code asked about this world']);
    const wid = (await panelState(w.chrome)).open.world.id;
    expect(await w.chrome.locator('.seg [data-v="read"] .n').innerText(), 'the record not wholly read before the gap').not.toContain('+');
    await w.chrome.evaluate(() => {
      const i = (window as any).__TAURI_INTERNALS__;
      (window as any).__states = 0;
      const h = i.transformCallback(() => { (window as any).__states++; });
      i.invoke('plugin:event|listen', { event: 'panel:state', target: { kind: 'Any' }, handler: h });
    });
    // the gap: the shell stops reading (its process suspended) while the service makes thousands of
    // events, so the door drops it 1,000 behind; in the gap a read is answered and a file goes bad
    mkdirSync(join(folder, 'elements', 'character'), { recursive: true });
    suspend(w.app.pid, true);
    try {
      for (let k = 0; k < 20; k++) await Promise.all(Array.from({ length: 50 }, () => b.tool('list_worlds', {})));
      await b.tool('list_elements', { type: 'character' });
      writeFileSync(join(folder, 'elements', 'character', 'broken.json'), '{ "id": "x", ');
      await expect.poll(() => H.verb(sb, ['worlds']).json.worlds.find((x: any) => x.id === wid)?.problems ?? 0, { timeout: 30000 }).toBeGreaterThan(0);
    } finally {
      suspend(w.app.pid, false);
    }
    await expect.poll(async () => (await w.chrome.evaluate(() => (window as any).__states)), { timeout: 30000, message: 'no new subscription (the door kept the shell)' }).toBeGreaterThan(0);
    // the read and the problem made in the gap
    await sees(w.chrome, ['Claude Code listed characters', 'broken.json', '1 problem'], 20000);
    await expect(w.chrome.locator('.standing'), 'the gap\'s problem not standing').toContainText('broken.json');
    // and no hole: the page's Reads count is every read the service holds for the world
    const want = (await serviceReads(w, wid)).toLocaleString('en-US');
    console.log(`B2-M1: the service holds ${want} reads of the world; the page's count must read the same`);
    await expect.poll(async () => (await w.chrome.locator('.seg [data-v="read"] .n').innerText()).trim(), { timeout: 20000, message: 'a hole between the lines before the gap and after it' }).toBe(want);
    // and no read left not yet whose answer came in the gap: every read here was answered
    const drawn = (await w.chrome.locator('.rec').innerText()).replace(/\s+/g, ' ');
    expect(drawn, 'a read left not yet, though answered in the gap').not.toContain('is listing the worlds');
    await b.close().catch(() => {});
  });
});

test('A2-S1: Show the file refuses a pipe, a share and a spelling that leaves the world, and reaches none of them', async () => {
  await withWorld('a2s1', async (w, sb, folder) => {
    mkdirSync(join(folder, 'elements', 'character'), { recursive: true });
    const file = join(folder, 'elements', 'character', 'shown.json');
    writeFileSync(file, '{ "id": "x", ');
    writeFileSync(join(sb.dir, 'outside.txt'), 'outside');
    // a pipe of the check's own: whatever opens it is seen
    const pipeName = 'onlyworlds.probe-' + randomBytes(6).toString('hex');
    let opened = 0;
    const server = createServer((s) => { opened++; s.destroy(); });
    const pipePath = '\\\\.\\pipe\\' + pipeName;
    await new Promise<void>((r) => server.listen(pipePath, r));
    try {
      const paths = [
        pipePath,
        String.raw`\\127.0.0.1\c$\Windows\win.ini`,
        // `..` spelled, never collapsed: the shell gets these words as written
        folder + String.raw`\..\..\outside.txt`,
      ];
      expect(paths[0].startsWith('\\\\.\\pipe\\')).toBe(true);
      expect(paths[2]).toContain('\\..\\..\\');
      for (const p of paths) {
        const t0 = Date.now();
        const r = await inv(w.chrome, 'panel_show_file', { path: p });
        expect(r.err, p).toBe('not_held');
        expect(Date.now() - t0, `${p} took long`).toBeLessThan(2000);
      }
      await sleep(300);
      expect(opened, 'the pipe was opened: a path was reached before it was refused').toBe(0);
      const ok = await inv(w.chrome, 'panel_show_file', { path: file });
      expect(ok.err).toBeUndefined();
    } finally {
      server.close();
    }
  }, { OW_DESKTOP_OPEN_LOG_ONLY: '1' });
});
