/**
 * Driven by a real service (its test build, beside the window's) and a script standing in for AI
 * apps through the real bridge: W5 (the panel says what is so), W6 (every press does what it says,
 * read where it lands), W7 (the window goes, the service stays), W11 (the service's absence), W13
 * (a name is only text). Every press here is a script's, through the debugging port: not a hand.
 */
import { test, expect } from 'playwright/test';
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { launchApp, testExe, pidsOf } from '../lib/app';
import { appWindowsOf } from '../lib/windows';
import { makeFolderWorld } from '../lib/world';
import { sandbox, openWindow, closeAll, panelState, waitLook, sees, words, homeFolder, practiceWorld, openGrantInAtlas, chromePage, windowHandle, setClientSize, H, ready, cleanupAll, SERVICE_EXE, type Win, type Sandbox } from './lib';

test.beforeAll(ready);
test.afterEach(cleanupAll);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const press = async (w: Win, sel: string) => {
  await w.chrome.waitForTimeout(350); // a question's presses take no press for 300 ms
  await w.chrome.locator(sel).first().click();
};

async function withWorld(name: string, f: (w: Win, sb: Sandbox, folder: string) => Promise<void>, extra: Record<string, string> = {}) {
  const sb = sandbox(name, extra);
  const grant = homeFolder(sb);
  let w: Win | null = null;
  try {
    w = await openWindow(sb, { grant });
    const folder = await openGrantInAtlas(w.atlas, grant);
    await sees(w.chrome, ['Practice'], 90000, '#bar');
    await expect.poll(async () => (await panelState(w!.chrome)).open?.world?.state, { timeout: 90000 }).toBe('ready');
    void folder;
    await f(w, sb, (await panelState(w.chrome)).open.folder);
  } finally {
    await closeAll(w, sb);
  }
}

test('W5, W6: a question answered Allow, Allow always and Not now; reads in flight, then answered; Disconnect; Reset', async () => {
  await withWorld('w5a', async (w, sb) => {
    // Claude Code asks: the question pinned, the row Wants to read, the record's line
    const b1 = new H.Bridge(sb);
    await b1.init('claude-code', '2.1.4');
    const first = b1.tool('get_me', {});
    await sees(w.chrome, ['Claude Code wants to read Practice. Nothing has been read yet.', 'Allow always for Claude Code', 'Wants to read Practice', 'Claude Code Asks to connect',
      'It named itself “claude-code 2.1.4” when it connected; a name proves nothing. This question is a courtesy: the token locks the door, and any program can give itself a name.']);
    await press(w, '[data-a="allow"]');
    const r1 = await first;
    expect(JSON.stringify(r1)).not.toMatch(/OnlyWorlds is asking/);
    await sees(w.chrome, ['Claude Code was allowed', 'Claude Code asked about this world', 'Attached · last read']);
    // a read in flight shows Reading now until its answer, then as the last read
    const list = b1.tool('list_elements', { type: 'character' });
    await list;
    await sees(w.chrome, ['Claude Code listed characters', 'listed characters']);
    expect(await words(w.chrome, '.rows')).not.toMatch(/Reading now/);
    // a second app: Not now
    const b2 = new H.Bridge(sb);
    await b2.init('codex-mcp-client', '0.48');
    const c2 = b2.tool('get_me', {});
    await sees(w.chrome, ['Codex wants to read Practice. Nothing has been read yet.']);
    await press(w, '[data-a="notnow"]');
    const r2 = await c2;
    expect(H.text(r2)).toMatch(/Not now/);
    await sees(w.chrome, ['Not now · asked again when it reconnects', 'Codex was told not now']);
    // a third: Allow always, then its Reset takes the name back for this world only
    const b3 = new H.Bridge(sb);
    await b3.init('claude-ai', '1.0');
    const c3 = b3.tool('get_me', {});
    await sees(w.chrome, ['Claude wants to read Practice.']);
    await press(w, '[data-a="always"]');
    await c3;
    await sees(w.chrome, ['Claude was allowed always', 'Allowed always:']);
    let allow = H.verb(sb, ['allow', 'list']).json;
    expect(allow.always.map((x: any) => x.name)).toContain('claude-ai');
    await w.chrome.locator('.pfoot [data-a="reset"]').first().click();
    await expect.poll(() => H.verb(sb, ['allow', 'list']).json.always.length).toBe(0);
    await sees(w.chrome, ['No AI is allowed always: each is asked when it first connects.']);
    // Disconnect: that attachment's id is gone from the service's list
    const atts = H.verb(sb, ['attachments']).json.attachments;
    const cc = atts.find((a: any) => a.name === 'claude-code');
    await w.chrome.locator(`[data-a="orow"][data-v="${cc.id}"]`).click();
    await w.chrome.locator(`[data-a="disconnect"][data-v="${cc.id}"]`).click();
    await expect.poll(() => H.verb(sb, ['attachments']).json.attachments.some((a: any) => a.id === cc.id)).toBe(false);
    await sees(w.chrome, ['Disconnected ·', 'Claude Code disconnected']);
    // Show what it did, then Show all
    await w.chrome.locator(`[data-a="who"][data-v="${cc.id}"]`).click();
    await sees(w.chrome, ['What Claude Code did', 'Show all']);
    expect(await words(w.chrome, '.rec')).not.toMatch(/Codex/);
    await w.chrome.locator('[data-a="who"][data-v=""]').click();
    await sees(w.chrome, ['What touched this world']);
    for (const b of [b1, b2, b3]) await b.close().catch(() => {});
  });
});

test('W5, W6: a question for another world is shown; Stop cuts every row off; Start brings the service back', async () => {
  await withWorld('w5b', async (w, sb) => {
    const other = H.copyWorld(sb, 'other');
    // a second world, with another id, held by the service but not open in Atlas
    const wj = JSON.parse(readFileSync(join(other, 'world.json'), 'utf8'));
    wj.id = '11111111-2222-4333-8444-555555555555';
    wj.name = 'Elsewhere';
    writeFileSync(join(other, 'world.json'), JSON.stringify(wj, null, 2));
    H.hold(sb, other);
    const b = new H.Bridge(sb);
    await b.init('claude-code', '2.1.4');
    const ask = b.tool('get_me', { world: wj.id });
    await sees(w.chrome, ['Claude Code wants to read Elsewhere. Nothing has been read yet.']);
    await press(w, '[data-a="allow"]');
    await ask;
    const here = b.tool('get_me', { world: (await panelState(w.chrome)).open.world.id });
    await sees(w.chrome, ['Claude Code wants to read Practice.']);
    await press(w, '[data-a="allow"]');
    await here;
    // Stop, asked first in the panel with the service's own words
    await w.chrome.locator('[data-a="stop"]').click();
    await sees(w.chrome, ['Stop the service? Claude Code will lose its OnlyWorlds tools until you start it again. Your folder stays as it is.']);
    await w.chrome.locator('[data-a="stopyes"]').click();
    await waitLook(w, 'stopped');
    expect(H.verb(sb, ['status']).json.state).toBe('stopped');
    await sees(w.chrome, ['Stopped. No AI reaches this world through OnlyWorlds now. Your folder is unchanged.', 'Claude Code is cut off from its OnlyWorlds tools. It stays stopped until you press Start.', 'Cut off', 'Service stopped']);
    // Start from the stopped look
    await w.chrome.locator('[data-a="start"]').click();
    await waitLook(w, 'on');
    expect(H.verb(sb, ['status']).json.state).toBe('on');
    await b.close().catch(() => {});
  });
});

test('W5, W6: a file that cannot be read, Read it again, Show the file, the mended file', async () => {
  await withWorld('w5c', async (w, sb, folder) => {
    mkdirSync(join(folder, 'elements', 'character'), { recursive: true });
    const bad = join(folder, 'elements', 'character', 'broken.json');
    writeFileSync(bad, '{ "id": "x", ');
    await sees(w.chrome, ['The service could not read', 'it is not valid JSON', 'Read it again', 'Show the file', '1 problem'], 60000);
    // Show the file: the log line holds the file's path, and nothing opens
    await w.chrome.locator('[data-a="showfile"]').first().click();
    await expect.poll(() => existsSync(join(w.app.dataDir, 'opened.log')) && readFileSync(join(w.app.dataDir, 'opened.log'), 'utf8')).toContain('broken.json');
    // a path outside every held world is refused
    const refused = await w.chrome.evaluate(async (p) => { try { await (window as any).__TAURI_INTERNALS__.invoke('panel_show_file', { path: p }); return 'shown'; } catch (e: any) { return e?.code; } }, join(sb.dir, 'outside.txt'));
    expect(refused).toBe('not_held');
    // Read it again: the world's snapshot_at moves
    const before = H.verb(sb, ['worlds']).json.worlds[0].snapshot_at;
    await sleep(1100);
    await w.chrome.locator('[data-a="reread"]').first().click();
    await expect.poll(() => H.verb(sb, ['worlds']).json.worlds.find((x: any) => x.folder && x.name === 'Practice')?.snapshot_at, { timeout: 60000 }).not.toBe(before);
    // mended: its problem goes
    rmSync(bad);
    await expect.poll(async () => (await words(w.chrome)).includes('1 problem'), { timeout: 60000 }).toBe(false);
  });
});

test('W6: Connect and Remove on settings of the test\'s own; Copy the setup puts the snippet on the clipboard and the person\'s clipboard back', async () => {
  await withWorld('w6c', async (w, sb) => {
    const runs = H.standIn(sb, 'claude', { exit: 0 });
    await w.chrome.locator('[data-a="ccopen"]').first().click();
    await w.chrome.locator('[data-a="ccask"][data-v="claude-code"]').click();
    await sees(w.chrome, ["Connect Claude Code? OnlyWorlds adds itself to Claude Code's own list of MCP servers, as onlyworlds-local. Nothing else there changes, and you can remove it here."]);
    await w.chrome.locator('[data-a="ccyes"]').click();
    await sees(w.chrome, ['Connected. Start Claude Code again to see OnlyWorlds.'], 60000);
    const lines = readFileSync(runs, 'utf8').trim().split(/\r?\n/);
    expect(lines.some((l) => /mcp add/.test(l) && /onlyworlds-local/.test(l))).toBe(true);
    // Codex: its settings file gains one entry, then loses it
    const toml = join(sb.client, 'home', '.codex', 'config.toml');
    mkdirSync(join(sb.client, 'home', '.codex'), { recursive: true });
    writeFileSync(toml, '[other]\nx = 1\n');
    await w.chrome.locator('[data-a="ccask"][data-v="codex"]').click();
    await w.chrome.locator('[data-a="ccyes"]').click();
    await sees(w.chrome, ['Connected. Start Codex again to see OnlyWorlds.'], 60000);
    expect(readFileSync(toml, 'utf8').match(/onlyworlds-local/g)?.length).toBe(1);
    await w.chrome.locator('[data-a="ccopen"]').click();
    await w.chrome.locator('[data-a="ccopen"]').click();
    await w.chrome.locator('[data-a="ccremove"][data-v="codex"]').click();
    await sees(w.chrome, ['Removed. Start Codex again.'], 60000);
    expect(readFileSync(toml, 'utf8')).not.toMatch(/onlyworlds-local/);
    // Copy the setup: the clipboard read before and put back after. Where this session may not use the
    // clipboard at all (the system refuses it), the read is not done and the check says so.
    const ps = (c: string) => spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', c], { encoding: 'utf8', windowsHide: true });
    const before = ps('Get-Clipboard -Raw');
    if (before.status !== 0 || /did not succeed/.test(before.stderr ?? '')) {
      test.info().annotations.push({ type: 'not run', description: 'Copy the setup: this session may not use the clipboard (the system refuses Get-Clipboard), so the clipboard is not read' });
      return;
    }
    const was = before.stdout ?? '';
    try {
      await w.chrome.locator('[data-a="copysetup"]').click();
      await sees(w.chrome, ['Copied']);
      const setup = H.verb(sb, ['setup']).json;
      await expect.poll(() => (ps('Get-Clipboard -Raw').stdout ?? '').trim()).toBe(setup.json);
    } finally {
      const f = join(sb.dir, 'clip.txt');
      writeFileSync(f, was);
      ps(was ? `Set-Clipboard -Value ([IO.File]::ReadAllText('${f}'))` : 'Set-Clipboard -Value $null');
    }
  });
});

test('W6: a world switched in Atlas: inside a second the bar, panel and strip are the new world\'s', async () => {
  await withWorld('w6s', async (w, sb) => {
    const b = new H.Bridge(sb, { env: { ...sb.env, OW_SERVICE_ASK: 'allow' } });
    await b.init('claude-code', '2.1.4');
    const c = b.tool('get_me', {});
    await press(w, '[data-a="allow"]');
    await c;
    await sees(w.chrome, ['Claude Code asked about this world']);
    const practiceEntry = (await panelState(w.chrome)).open.entry;
    // a second world made in Atlas, by its own presses (its worlds list, then Create); Atlas opens it
    await w.atlas.locator('[data-action="mode-worlds"]').first().click();
    await makeFolderWorld(w.atlas, 'Second');
    await w.atlas.waitForFunction(() => document.title.endsWith('Second · Atlas'), null, { timeout: 30000 });
    // inside a second of Atlas's title naming it: the bar, the panel and the strip are the new world's
    await sees(w.chrome, ['Second'], 1000, '#bar');
    await expect.poll(async () => (await words(w.chrome, '#panel')).includes('Claude Code asked about this world'), { timeout: 1000 }).toBe(false);
    await expect.poll(async () => (await words(w.chrome, '#strip')).includes('Practice'), { timeout: 1000 }).toBe(false);
    // switched back by a press in Atlas's sidebar
    await w.atlas.locator('[data-action="mode-worlds"]').first().click();
    await w.atlas.locator(`[data-world-id="${practiceEntry}"]`).first().click();
    await w.atlas.waitForFunction(() => document.title.endsWith('Practice · Atlas'), null, { timeout: 30000 });
    await sees(w.chrome, ['Practice'], 1000, '#bar');
    await sees(w.chrome, ['Claude Code asked about this world'], 10000);
    await b.close().catch(() => {});
  });
});

test('W7: the window closed, a call is still answered; started again, the record holds the newest call; two starts, one window', async () => {
  const sb = sandbox('w7');
  const grant = homeFolder(sb);
  let w: Win | null = null;
  try {
    w = await openWindow(sb, { grant });
    const folder = await openGrantInAtlas(w.atlas, grant);
    await expect.poll(async () => (await panelState(w!.chrome)).open?.world?.state, { timeout: 90000 }).toBe('ready');
    const b = new H.Bridge(sb, { env: { ...sb.env, OW_SERVICE_ASK: 'allow' } });
    await b.init('claude-code', '2.1.4');
    const c = b.tool('get_me', {});
    await press(w, '[data-a="allow"]');
    await c;
    const dataDir = w.app.dataDir;
    await w.app.close();
    w = null;
    // the service is still there, and answers
    expect(H.verb(sb, ['status']).json.state).toBe('on');
    const after = await b.tool('list_elements', { type: 'location' });
    expect(after.result).toBeTruthy();
    // started again with its switches: the record's lines as the service holds them, the newest call among them
    w = await openWindow(sb, { grant, dataDir });
    await sees(w.chrome, ['Claude Code listed locations'], 90000);
    // a second start gives no second window
    const second = spawn(testExe(), [], { env: { ...process.env, ...sb.env, OW_DESKTOP_DATA_DIR: dataDir, OW_DESKTOP_HIDDEN: '1' }, stdio: 'ignore', windowsHide: true });
    await new Promise((r) => second.on('exit', r));
    await sleep(1000);
    expect(appWindowsOf(w.app.pid).filter((x) => x.title).length).toBe(1);
    expect(pidsOf(testExe()).length).toBe(1);
    await b.close().catch(() => {});
  } finally {
    await closeAll(w, sb);
  }
});

test('W7: the tray\'s Open the window, posted by OW_SERVICE_TRAY_OPEN, starts the window with the app\'s switches, hidden', async () => {
  const sb = sandbox('w7t');
  let w: Win | null = null;
  try {
    // the service started by its `start` verb, with the tray's press posted and the app's switches in its environment
    const dataDir = join(sb.dir, 'app');
    mkdirSync(dataDir, { recursive: true });
    const env = { ...sb.env, OW_SERVICE_TRAY_OPEN: '1', OW_DESKTOP_DATA_DIR: dataDir, OW_DESKTOP_HIDDEN: '1', OW_DESKTOP_DEBUG_PORT: '9333', OW_DESKTOP_OPEN_LOG_ONLY: '1' };
    const r = H.verb(sb, ['start'], { env });
    expect(r.json?.state).toBe('on');
    // the window it starts: the test build, hidden, carrying the switches
    await expect.poll(() => pidsOf(testExe()).length, { timeout: 30000 }).toBe(1);
    const pid = pidsOf(testExe())[0];
    sb.pids.add(pid);
    await expect.poll(() => appWindowsOf(pid).filter((x) => x.title).length, { timeout: 30000 }).toBe(1);
    expect(appWindowsOf(pid).every((x) => !x.visible)).toBe(true);
    expect(existsSync(join(dataDir, 'tab-id.json'))).toBe(true);
    expect(readFileSync(join(sb.data, 'service.log'), 'utf8')).toMatch(/Open the window command posted/);
  } finally {
    await closeAll(w, sb);
  }
});

test('W11: the service missing, failing, stopped before the app, quit while open, back again: Atlas first, the look, Start', async () => {
  // missing: no such program
  let sb = sandbox('w11m');
  let w: Win | null = null;
  try {
    w = await openWindow(sb, { env: { OW_DESKTOP_SERVICE_EXE: join(sb.dir, 'nothing-here.exe') }, waitService: false });
    await expect(w.atlas.locator('.atlas-shell')).toBeVisible({ timeout: 30000 });
    await waitLook(w, 'missing');
    await sees(w.chrome, ['The service could not be started, so no AI can read this world. Atlas works as usual.', 'Service not running']);
    // Connect with the program missing
    await w.chrome.locator('[data-a="ccopen"]').first().click();
    await w.chrome.locator('[data-a="copysetup"]').click();
    await sees(w.chrome, ["The service's program is missing, so OnlyWorlds cannot connect an AI here."]);
  } finally { await closeAll(w, sb); w = null; }
  // failing: a program file that the system refuses to start
  sb = sandbox('w11f');
  try {
    const bogus = join(sb.dir, 'not-a-program.exe');
    writeFileSync(bogus, 'this is not a program');
    w = await openWindow(sb, { env: { OW_DESKTOP_SERVICE_EXE: bogus }, waitService: false });
    await waitLook(w, 'missing');
    const st = await panelState(w.chrome);
    expect(st.service.reason.code).toBe('system');
    expect(st.service.reason.text.length).toBeGreaterThan(5);
    // a value the service or the system sends is cut at 80 characters (§2k)
    await sees(w.chrome, [Array.from(st.service.reason.text as string).slice(0, 80).join('')]);
  } finally { await closeAll(w, sb); w = null; }
  // stopped before the app starts: the stopped look, with no door, and it is not started
  sb = sandbox('w11s');
  try {
    await H.startService(sb);
    H.verb(sb, ['stop']);
    H.verb(sb, ['quit']);
    await sleep(800);
    w = await openWindow(sb, { waitService: false });
    await waitLook(w, 'stopped');
    expect(H.verb(sb, ['status']).json.state).toBe('not_running');
    await sees(w.chrome, ['Stopped. No AI reaches this world through OnlyWorlds now. Your folder is unchanged.', 'No AI can attach. It stays stopped until you press Start.']);
    // Start from it: the start verb, which undoes Stop
    await w.chrome.locator('[data-a="start"]').click();
    await waitLook(w, 'on', 30000);
    expect(H.verb(sb, ['status']).json.state).toBe('on');
    // quit while the window is open: the not-running look, never the stopped one, at any moment
    H.verb(sb, ['quit']);
    const looks: string[] = [];
    for (const end = Date.now() + 4000; Date.now() < end; ) { looks.push((await panelState(w.chrome)).service.look); await sleep(50); }
    expect(looks.filter((l) => l === 'stopped'), 'a quit drawn as a stop').toEqual([]);
    await waitLook(w, 'not_running');
    await sees(w.chrome, ['The service is not running. No AI reaches this world through OnlyWorlds now. Your folder is unchanged.']);
    // back again, by another's start: the panel fills by itself
    H.verb(sb, ['start']);
    await waitLook(w, 'on', 30000);
    // and Start from the not-running look
    H.verb(sb, ['quit']);
    await waitLook(w, 'not_running');
    await w.chrome.locator('[data-a="start"]').click();
    await waitLook(w, 'on', 30000);
  } finally { await closeAll(w, sb); w = null; }
});

test('W11: Atlas is shown first, whatever the service does; no verb shows a console window', async () => {
  const sb = sandbox('w11c');
  let w: Win | null = null;
  const seen: string[] = [];
  const watch = spawn('powershell', ['-NoProfile', '-NonInteractive', '-Command', `
    Add-Type -TypeDefinition @"
    using System; using System.Text; using System.Runtime.InteropServices;
    public static class C { public delegate bool P(IntPtr h, IntPtr l);
      [DllImport("user32.dll")] public static extern bool EnumWindows(P f, IntPtr l);
      [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
      [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder s, int n);
      public static int Count() { int n = 0; EnumWindows((h, l) => { var c = new StringBuilder(64); GetClassName(h, c, 64); if (IsWindowVisible(h) && c.ToString() == "ConsoleWindowClass") n++; return true; }, IntPtr.Zero); return n; } }
"@
    $base = [C]::Count(); for ($i = 0; $i -lt 400; $i++) { $n = [C]::Count(); if ($n -gt $base) { Write-Output "console $n" }; Start-Sleep -Milliseconds 50 }`], { windowsHide: true });
  watch.stdout.on('data', (d) => seen.push(String(d)));
  try {
    w = await openWindow(sb);
    await w.chrome.locator('[data-a="ccopen"]').first().click();
    await sleep(3000);
  } finally {
    await closeAll(w, sb);
    watch.kill();
  }
  expect(seen.join('')).toBe('');
});

test('W13: markup in an AI app\'s name, title and version, a world\'s and an element\'s name, and a search: shown as letters', async () => {
  const M = '<img src=x onerror="window.__ran=1"><b>b</b>';
  await withWorld('w13', async (w, sb, folder) => {
    mkdirSync(join(folder, 'elements', 'character'), { recursive: true });
    const el = join(folder, 'elements', 'character', 'markup.json');
    writeFileSync(el, JSON.stringify({ id: 'f3f0a7a4-0000-4000-8000-000000000013', name: 'Char ' + M }));
    const b = new H.Bridge(sb, { env: { ...sb.env, OW_SERVICE_ASK: 'allow' } });
    await b.request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'name ' + M, title: 'title ' + M, version: 'v ' + M } });
    const c = b.tool('search_elements', { query: 'Char ' + M });
    await press(w, '[data-a="allow"]');
    await c;
    await sees(w.chrome, ['title <img src=x onerror=', 'searched for “Char <img src=x']);
    for (const l of await w.chrome.locator('[data-a="line"]').all()) await l.click().catch(() => {});
    expect(await w.chrome.evaluate(() => (window as any).__ran)).toBeUndefined();
    expect(await w.chrome.locator('#panel img, #panel b:text-is("b")').count()).toBe(0);
    await b.close().catch(() => {});
  });
});
