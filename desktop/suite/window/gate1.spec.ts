/**
 * Code gate 1's findings that need the shell, each a plant of its own: a check that read red on the
 * test build of 46797047 (the branch as the gate read it), then green with the finding fixed. Named
 * by finding (RULINGS-gate-1.md): `npx playwright test -c suite/playwright.window.config.ts gate1 -g "A-M1"`.
 * Every run is hidden, with the sandbox's own service, pipe and Connect folders.
 */
import { test, expect } from 'playwright/test';
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { basename, join } from 'node:path';
import { freshDir, testExe } from '../lib/app';
import { makeFolderWorld } from '../lib/world';
import { sandbox, openWindow, closeAll, panelState, waitLook, sees, words, homeFolder, openGrantInAtlas, windowHandle, ps, H, ready, cleanupAll, type Win, type Sandbox } from './lib';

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

/** What Atlas's script would tell the shell for the open world (§8.4), read from Atlas's own storage. */
async function observation(w: Win): Promise<{ entry: string; name: string; browser: boolean; vault: string | null }> {
  return w.atlas.evaluate(async () => {
    const id = /^#\/w\/([^/]+)/.exec(location.hash)![1];
    const e = JSON.parse(localStorage.getItem('atlas_worlds_registry')!).worlds.find((x: any) => x.id === id);
    const vault = await new Promise<string | null>((res) => {
      const r = indexedDB.open('atlas-handles');
      r.onsuccess = () => { const g = r.result.transaction('handles', 'readonly').objectStore('handles').get(e.folder.handle_key); g.onsuccess = () => { r.result.close(); res(g.result ?? null); }; };
      r.onerror = () => res(null);
    });
    return { entry: id, name: e.name, browser: false, vault };
  });
}

test('A-M1: a hidden window resized in a stream while events and holds arrive never freezes (bound: 60 s)', async () => {
  test.setTimeout(300_000);
  await withWorld('am1', async (w, sb) => {
    const hwnd = windowHandle(w.app.pid);
    expect(hwnd).toBeGreaterThan(0);
    // every call answered from now on, so the reads make events without a question
    const b = new H.Bridge(sb);
    await b.init('claude-code', '2.1.4');
    const first = b.tool('get_me', {});
    await press(w, '[data-a="always"]');
    await first;
    const obs = await observation(w);
    // the resize stream, as W2 resizes it (async, so the watcher itself never waits on the window),
    // and a watcher: a window that answers no message for 5 s is frozen
    const watch = spawn('powershell', ['-NoProfile', '-NonInteractive', '-Command', `
      Add-Type -TypeDefinition @"
      using System; using System.Runtime.InteropServices;
      public static class F {
        [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr a, int x, int y, int cx, int cy, uint f);
        [DllImport("user32.dll")] public static extern IntPtr SendMessageTimeout(IntPtr h, uint m, IntPtr w, IntPtr l, uint f, uint t, out IntPtr r);
      }
"@
      $h = [IntPtr]${hwnd}; $end = (Get-Date).AddSeconds(60); $i = 0; $next = Get-Date
      while ((Get-Date) -lt $end) {
        $i++; $cx = 1000 + ($i % 7) * 37; $cy = 700 + ($i % 5) * 29
        [void][F]::SetWindowPos($h, [IntPtr]::Zero, 0, 0, $cx, $cy, 0x4000 -bor 0x0002 -bor 0x0004 -bor 0x0010)
        if ((Get-Date) -ge $next) {
          $r = [IntPtr]::Zero
          if ([F]::SendMessageTimeout($h, 0, [IntPtr]::Zero, [IntPtr]::Zero, 0x0002, 5000, [ref]$r) -eq [IntPtr]::Zero) {
            # frozen: does it ever answer again (a flood) or never (a deadlock)? 30 s more, nothing sent
            $t0 = Get-Date; $back = $false
            while (((Get-Date) - $t0).TotalSeconds -lt 30) { if ([F]::SendMessageTimeout($h, 0, [IntPtr]::Zero, [IntPtr]::Zero, 0x0002, 1000, [ref]$r) -ne [IntPtr]::Zero) { $back = $true; break }; Start-Sleep -Milliseconds 500 }
            if ($back) { Write-Output ("frozen after $i resizes, answering again after {0:N1} s" -f ((Get-Date) - $t0).TotalSeconds) } else { Write-Output "frozen after $i resizes, still frozen 30 s later" }
            exit 3
          }
          $next = (Get-Date).AddMilliseconds(250)
        }
        Start-Sleep -Milliseconds 4
      }
      Write-Output "answered through $i resizes"`], { windowsHide: true });
    let said = '';
    watch.stdout.on('data', (d) => { said += String(d); });
    const watched = new Promise<number | null>((r) => watch.on('exit', r));
    // holds and title changes: Atlas's observation, then none, again and again (each one a new state, each
    // world's one a hold); and reads, each a few events
    await w.atlas.evaluate((o) => {
      const i = (window as any).__TAURI_INTERNALS__;
      let k = 0;
      (window as any).__stream = setInterval(() => { k++; i.invoke('window_observed', k % 2 ? o : { entry: null, name: null, browser: false, vault: null }).catch(() => {}); }, 250);
    }, obs);
    let reads = 0;
    const reading = (async () => {
      const end = Date.now() + 58_000;
      while (Date.now() < end && watch.exitCode === null) {
        // four reads, then a tenth of a second: some fifty events a second, as W8 sends them
        const done = await Promise.race([Promise.all([0, 1, 2, 3].map(() => b.tool('list_worlds', {}))).then(() => true, () => false), sleep(3000).then(() => false)]);
        if (done) reads += 4;
        await sleep(100);
      }
    })();
    const code = await watched;
    await reading;
    await w.atlas.evaluate(() => clearInterval((window as any).__stream)).catch(() => {});
    test.info().annotations.push({ type: 'stream', description: `${said.trim()}; ${reads} reads` });
    console.log(`A-M1: ${said.trim()}; ${reads} reads`);
    expect(said, 'the window stopped answering').not.toMatch(/frozen/);
    expect(code).toBe(0);
    // diagnostics: the page's own script, and the shell through Atlas's view
    const t0 = Date.now();
    const pageJs = await Promise.race([w.chrome.evaluate(() => 1).then(() => `${Date.now() - t0} ms`), sleep(10000).then(() => 'not in 10 s')]);
    const t1 = Date.now();
    const shellA = await Promise.race([inv(w.atlas, 'window_focus_other').then(() => `${Date.now() - t1} ms`), sleep(10000).then(() => 'not in 10 s')]);
    console.log(`A-M1 diag: chrome's script ${pageJs}; the shell from atlas ${shellA}`);
    // and the shell still answers the page
    const st = await Promise.race([panelState(w.chrome), sleep(5000).then(() => null)]);
    if (st === null) {
      const later = await Promise.race([panelState(w.chrome).then(() => 'answered'), sleep(30000).then(() => 'not in 30 s more')]);
      console.log(`A-M1: ${said.trim()}; ${reads} reads; panel_state not in 5 s, then ${later}`);
    }
    expect(st, 'the shell did not answer panel_state').not.toBeNull();
    await b.close().catch(() => {});
  }, {});
});

test('A-S1: the service\'s data folder is fenced from Atlas: a pick that is it, holds it or sits inside it is refused', async () => {
  test.setTimeout(240_000);
  for (const which of ['holds', 'is', 'inside'] as const) {
    const sb = sandbox('as1-' + which);
    mkdirSync(join(sb.data, 'inner'), { recursive: true });
    const grant = which === 'holds' ? sb.dir : which === 'is' ? sb.data : join(sb.data, 'inner');
    let w: Win | null = null;
    try {
      w = await openWindow(sb, { grant });
      const r = await w.atlas.evaluate(async () => {
        try {
          const t = await (window as any).__owShell.test.rootToken();
          return 'granted ' + JSON.stringify(await (window as any).__TAURI_INTERNALS__.invoke('fs_list', { token: t })).slice(0, 80);
        } catch (e: any) { return 'refused'; }
      });
      expect(r, `a pick that ${which} the service's data folder`).toBe('refused');
    } finally {
      await closeAll(w, sb);
    }
  }
});

test('A-S2: beside an exe run in place, the service\'s three files cannot be written', async () => {
  const sb = sandbox('as2');
  const dir = freshDir('as2-exe');
  const exe = join(dir, basename(testExe()));
  copyFileSync(testExe(), exe);
  for (const f of ['onlyworlds-service.mjs', 'onlyworlds-service.exe', 'node.exe']) writeFileSync(join(dir, f), 'original ' + f);
  writeFileSync(join(dir, 'notes.txt'), 'a person\'s file\n');
  let w: Win | null = null;
  try {
    w = await openWindow(sb, { exe, grant: dir, env: { OW_DESKTOP_SERVICE_EXE: join(sb.dir, 'nothing-here.exe') }, waitService: false });
    const r = await w.atlas.evaluate(async () => {
      const root = await window.showDirectoryPicker();
      const tryWrite = async (name: string): Promise<string> => {
        try {
          const f = await root.getFileHandle(name, { create: true });
          const wr = await f.createWritable(); await wr.write('planted'); await wr.close();
          return 'written';
        } catch (e: any) { return e?.name ?? 'error'; }
      };
      return { mjs: await tryWrite('onlyworlds-service.mjs'), MJS: await tryWrite('OnlyWorlds-Service.MJS'), svc: await tryWrite('onlyworlds-service.exe'), node: await tryWrite('node.exe'), txt: await tryWrite('notes.txt') };
    });
    expect(r.txt).toBe('written');
    for (const k of ['mjs', 'MJS', 'svc', 'node'] as const) expect(r[k], k).toBe('NotAllowedError');
    for (const f of ['onlyworlds-service.mjs', 'onlyworlds-service.exe', 'node.exe']) expect(readFileSync(join(dir, f), 'utf8')).toBe('original ' + f);
  } finally {
    await closeAll(w, sb);
  }
});

test('A-S3: the shell refuses a Reset with no world: the always list keeps the name in every world', async () => {
  await withWorld('as3', async (w, sb) => {
    const other = H.copyWorld(sb, 'other');
    const wj = JSON.parse(readFileSync(join(other, 'world.json'), 'utf8'));
    wj.id = '11111111-2222-4333-8444-555555555555';
    wj.name = 'Elsewhere';
    writeFileSync(join(other, 'world.json'), JSON.stringify(wj, null, 2));
    H.hold(sb, other);
    const b = new H.Bridge(sb);
    await b.init('claude-code', '2.1.4');
    const one = b.tool('get_me', { world: wj.id });
    await sees(w.chrome, ['Claude Code wants to read Elsewhere.']);
    await press(w, '[data-a="always"]');
    await one;
    const two = b.tool('get_me', { world: (await panelState(w.chrome)).open.world.id });
    await sees(w.chrome, ['Claude Code wants to read Practice.']);
    await press(w, '[data-a="always"]');
    await two;
    await expect.poll(() => H.verb(sb, ['allow', 'list']).json.always.length).toBe(2);
    const r = await inv(w.chrome, 'panel_allow_reset', { name: 'claude-code' });
    expect(r.err, 'a Reset with no world was answered').toBeTruthy();
    await sleep(500);
    expect(H.verb(sb, ['allow', 'list']).json.always.length, 'a Reset took the name back everywhere').toBe(2);
    await b.close().catch(() => {});
  });
});

test('B-M4: Start from the stopped look with no door: the service starts, and nothing says it did not', async () => {
  const sb = sandbox('bm4');
  let w: Win | null = null;
  try {
    await H.startService(sb);
    H.verb(sb, ['stop']);
    H.verb(sb, ['quit']);
    await sleep(800);
    w = await openWindow(sb, { waitService: false });
    await waitLook(w, 'stopped');
    await w.chrome.locator('[data-a="start"]').click();
    await waitLook(w, 'on', 30000);
    expect(H.verb(sb, ['status']).json.state).toBe('on');
    await sleep(1500);
    expect(await words(w.chrome), 'a Start that worked said it did not').not.toContain('The service did not start, so it is still stopped. Try again.');
    await sees(w.chrome, ['Running']);
  } finally {
    await closeAll(w, sb);
  }
});

/** Suspends or resumes a process of the run's own, by its pid (so the service's door finds it 1,000 events behind). */
function suspend(pid: number, on: boolean) {
  const out = ps(`Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public static class Sus { [DllImport("ntdll.dll")] public static extern int NtSuspendProcess(IntPtr h); [DllImport("ntdll.dll")] public static extern int NtResumeProcess(IntPtr h); [DllImport("kernel32.dll")] public static extern IntPtr OpenProcess(uint a, bool i, uint p); }'; $h = [Sus]::OpenProcess(0x0800, $false, ${pid}); Write-Output ([Sus]::${on ? 'NtSuspendProcess' : 'NtResumeProcess'}($h))`);
  if (out.trim().split(/\r?\n/).pop() !== '0') throw new Error('suspend ' + on + ': ' + out);
}

test('B-M5: a dropped subscription made again keeps the open world: no state without it, the opened row and its narrowing kept', async () => {
  test.setTimeout(300_000);
  await withWorld('bm5', async (w, sb) => {
    const b = new H.Bridge(sb);
    await b.init('claude-code', '2.1.4');
    const first = b.tool('get_me', {});
    await press(w, '[data-a="always"]');
    await first;
    await sees(w.chrome, ['Claude Code asked about this world']);
    const id = (await panelState(w.chrome)).door.attachments[0].id;
    await w.chrome.locator(`[data-a="orow"][data-v="${id}"]`).click();
    await w.chrome.locator(`[data-a="who"][data-v="${id}"]`).click();
    await sees(w.chrome, ['What Claude Code did']);
    // every state the page gets from now on
    await w.chrome.evaluate(() => {
      const i = (window as any).__TAURI_INTERNALS__;
      (window as any).__states = [];
      const h = i.transformCallback((e: any) => (window as any).__states.push({ world: e.payload.open?.world?.id ?? null, last: e.payload.door?.last ?? null }));
      i.invoke('plugin:event|listen', { event: 'panel:state', target: { kind: 'Any' }, handler: h });
    });
    // the shell stops reading (its process suspended) while the service makes thousands of events:
    // the door drops a subscriber 1,000 events behind; resumed, the shell subscribes again at once
    suspend(w.app.pid, true);
    try {
      for (let k = 0; k < 20; k++) await Promise.all(Array.from({ length: 50 }, () => b.tool('list_worlds', {})));
    } finally {
      suspend(w.app.pid, false);
    }
    await expect.poll(async () => (await w.chrome.evaluate(() => (window as any).__states.length)), { timeout: 30000, message: 'no new subscription (the door kept the shell)' }).toBeGreaterThan(0);
    await sleep(3000);
    const states: Array<{ world: string | null }> = await w.chrome.evaluate(() => (window as any).__states);
    test.info().annotations.push({ type: 'states', description: JSON.stringify(states).slice(0, 400) });
    expect(states.filter((s) => s.world === null), 'a state with the open world gone').toEqual([]);
    await expect(w.chrome.locator(`[data-a="orow"][data-v="${id}"]`)).toHaveAttribute('aria-expanded', 'true');
    await sees(w.chrome, ['What Claude Code did']);
    await b.close().catch(() => {});
  });
});

test('B-S3: a held world opened again while the service is stopped: its foot and its lines, as the service holds them', async () => {
  await withWorld('bs3', async (w, sb) => {
    const b = new H.Bridge(sb);
    await b.init('claude-code', '2.1.4');
    const first = b.tool('get_me', {});
    await press(w, '[data-a="always"]');
    await first;
    await sees(w.chrome, ['Claude Code asked about this world', 'Allowed always:']);
    const practiceEntry = (await panelState(w.chrome)).open.entry;
    await w.atlas.locator('[data-action="mode-worlds"]').first().click();
    await makeFolderWorld(w.atlas, 'Second');
    await w.atlas.waitForFunction(() => document.title.endsWith('Second · Atlas'), null, { timeout: 30000 });
    await expect.poll(async () => (await panelState(w.chrome)).open?.world?.name, { timeout: 60000 }).toBe('Second');
    // stopped, then Practice opened again in Atlas's sidebar
    H.verb(sb, ['stop']);
    await waitLook(w, 'stopped');
    await w.atlas.locator('[data-action="mode-worlds"]').first().click();
    await w.atlas.locator(`[data-world-id="${practiceEntry}"]`).first().click();
    await w.atlas.waitForFunction(() => document.title.endsWith('Practice · Atlas'), null, { timeout: 30000 });
    await sees(w.chrome, ['Practice'], 5000, '#bar');
    await sees(w.chrome, ['Stopped. No AI reaches this world through OnlyWorlds now. Your folder is unchanged.', 'Allowed always:', 'Claude Code asked about this world'], 10000);
    expect(await words(w.chrome)).not.toContain('No AI is allowed always: each is asked when it first connects.');
    await b.close().catch(() => {});
  });
});

test('B-S7: a vault value the shell cannot resolve is tried again on the 5 s clock, resolving it again', async () => {
  const sb = sandbox('bs7');
  const grant = homeFolder(sb);
  let w: Win | null = null;
  const probe = join(grant, 'Probe');
  try {
    w = await openWindow(sb, { grant });
    mkdirSync(probe);
    const vt = await w.atlas.evaluate(async () => {
      const i = (window as any).__TAURI_INTERNALS__;
      const root = await (window as any).__owShell.test.rootToken();
      const child = await i.invoke('fs_child', { token: root, name: 'Probe', kind: 'directory', create: false });
      return i.invoke('vault_keep', { token: child.token });
    });
    // `Probe` made a junction to a world outside the grant: the vault value resolves to nothing the shell may reach
    const world = H.copyWorld(sb, 'probe');
    spawnSync('cmd', ['/c', 'rmdir', probe], { windowsHide: true });
    const mk = spawnSync('cmd', ['/c', 'mklink', '/J', probe, world], { windowsHide: true, encoding: 'utf8' });
    expect(mk.status, mk.stdout + mk.stderr).toBe(0);
    const r = await inv(w.atlas, 'window_observed', { entry: 'probe-entry', name: 'Probe', browser: false, vault: vt });
    expect(r.err).toBeUndefined();
    await expect.poll(async () => (await panelState(w!.chrome)).open?.hold_error, { timeout: 10000 }).toBe('no_folder');
    await sees(w.chrome, ['No AI can read this folder yet. OnlyWorlds will try again.']);
    // the junction gone (the link alone) and the world put in its place: tried again, by itself, with nothing new from Atlas
    spawnSync('cmd', ['/c', 'rmdir', probe], { windowsHide: true });
    expect(existsSync(join(world, 'world.json'))).toBe(true);
    renameSync(world, probe);
    await expect.poll(async () => { const o = (await panelState(w!.chrome)).open; return o?.world ? 'held' : o?.hold_error ?? 'none'; }, { timeout: 20000, message: 'never tried again' }).toBe('held');
  } finally {
    await closeAll(w, sb);
  }
});

test('A-N1: Show the file refuses a pipe and a share by the path\'s words, and a spelling that leaves the world', async () => {
  await withWorld('an1', async (w, sb, folder) => {
    mkdirSync(join(folder, 'elements', 'character'), { recursive: true });
    const file = join(folder, 'elements', 'character', 'shown.json');
    writeFileSync(file, '{ "id": "x", ');
    writeFileSync(join(sb.dir, 'outside.txt'), 'outside');
    // escaped, so each reaches the shell as written (gate 2, A2-S1), the `..` spelled and never
    // collapsed. A real `..` passes the words and is refused after the disk is read, safely (A2-N3);
    // gate2's A2-S1 watches a pipe of its own, so it sees whether anything is reached
    const paths = ['\\\\.\\pipe\\onlyworlds.probe', '\\\\127.0.0.1\\c$\\Windows\\win.ini', folder + '\\..\\..\\outside.txt'];
    expect(paths[0].startsWith(String.raw`\\.\pipe\o`)).toBe(true);
    expect(paths[1].startsWith(String.raw`\\127.0.0.1\c$\W`)).toBe(true);
    expect(paths[2].endsWith(String.raw`\..\..\outside.txt`)).toBe(true);
    for (const p of paths) {
      const t0 = Date.now();
      const r = await inv(w.chrome, 'panel_show_file', { path: p });
      expect(r.err, p).toBe('not_held');
      expect(Date.now() - t0, `${p} took long: something was reached`).toBeLessThan(2000);
    }
    const ok = await inv(w.chrome, 'panel_show_file', { path: file });
    expect(ok.err).toBeUndefined();
  }, { OW_DESKTOP_OPEN_LOG_ONLY: '1' });
});
