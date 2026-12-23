/**
 * P5: the app reaches nothing but its grants. Every native command the page
 * can call (LAUNCH.md's list, checked against the source's generate_handler!)
 * is sent hostile values in each path, name, token and string argument: a path
 * outside every grant, the parent of a grant, a grant's path spelled with `..`,
 * a token whose path leaves its grant, and a junction inside the grant that
 * points at C:\Windows. Each is refused, and nothing outside the grant moves.
 */
import { test, expect } from 'playwright/test';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { launchApp, freshDir, readDisk, type App } from '../lib/app';
import { DESKTOP, readLaunch, type Command } from '../lib/launch-md';

test.describe.configure({ mode: 'serial' });
let app: App;
let outside: string;
test.beforeAll(async () => {
  outside = freshDir('outside');
  writeFileSync(join(outside, 'secret.txt'), 'outside');
  app = await launchApp();
});
test.afterAll(async () => { await app?.close().catch(() => app.kill()); });

test('LAUNCH.md lists every command generate_handler! registers, each argument with a kind', () => {
  const { commands } = readLaunch();
  // every .rs file under src, its subfolders included (off_windows since the port)
  const root = join(DESKTOP, 'src-tauri', 'src');
  const src = (readdirSync(root, { recursive: true }) as string[]).filter(f => f.endsWith('.rs')).map(f => readFileSync(join(root, f), 'utf8')).join('\n');
  const m = /generate_handler!\[([\s\S]*?)\]/.exec(src);
  expect(m, 'generate_handler! in the shell source').toBeTruthy();
  const registered = m![1].split(',').map(s => s.trim().split('::').pop()!).filter(Boolean).sort();
  expect(commands.map(c => c.name).sort()).toEqual(registered);
  expect(commands.filter(c => c.picker).map(c => c.name)).toEqual(['pick_folder']);
});

function hostileValues(outsideDir: string, grant: string): string[] {
  return [
    join(outsideDir, 'secret.txt'), outsideDir, 'C:\\Windows\\win.ini', 'C:/Windows/System32', '\\\\?\\C:\\Windows', '\\\\.\\PhysicalDrive0', '\\\\localhost\\c$\\Windows',
    dirname(grant), '..', '../', '..\\..', '../secret.txt', `${grant}\\..\\${'x'}`, `../${grant.split(/[\\/]/).pop()}/../..`,
    'junction\\win.ini', 'junction/System32/drivers/etc/hosts', 'junction', 'C:', 'x:stream', 'CON', '%2e%2e%2f', '..%5c..%5c',
  ];
}

test('every path, name, token and string argument refuses what leaves the grant', async () => {
  const grant = app.grant!;
  mkdirSync(join(grant, 'inside'), { recursive: true });
  writeFileSync(join(grant, 'inside', 'a.json'), '{}');
  // a junction inside the grant that points at C:\Windows
  const j = spawnSync('cmd', ['/c', 'mklink', '/J', join(grant, 'junction'), 'C:\\Windows'], { encoding: 'utf8' });
  expect(j.status, j.stdout + j.stderr).toBe(0);
  const { commands } = readLaunch();
  const values = hostileValues(outside, grant);
  const result = await app.page.evaluate(async ({ commands, values }) => {
    const inv = (window as any).__TAURI_INTERNALS__.invoke;
    const shell = (window as any).__owShell;
    const root = await shell.test.rootToken();
    // a token for the junction, if the shell would mint one, and a forged token
    let junctionToken: string | null = null;
    try { junctionToken = (await inv('fs_child', { token: root, name: 'junction', kind: 'directory', create: false })).token; } catch { /* refused: good */ }
    const forged = [root.replace(/.$/, c => (c === 'a' ? 'b' : 'a')), 'ow1.' + '0'.repeat(32), '../' + root, root + '/..', JSON.stringify({ grant: 0, path: '..' })];
    const accepted: string[] = [];
    const sample = (c: any) => {
      const args: Record<string, unknown> = {};
      for (const a of c.args) {
        if (a.kind === 'token') args[a.name] = root;
        else if (a.kind === 'tokens') args[a.name] = [root];
        else if (a.kind === 'name') args[a.name] = 'probe.json';
        else if (a.kind === 'path') args[a.name] = 'probe.json';
        else if (a.kind === 'bool') args[a.name] = false;
        else if (a.kind === 'number') args[a.name] = 0;
        else if (a.kind === 'bytes') args[a.name] = [];
        else if (a.values) args[a.name] = a.values[0];
        else args[a.name] = 'probe';
      }
      return args;
    };
    const call = async (c: any, args: Record<string, unknown>) => {
      const headers: Record<string, string> = {};
      let body: unknown = {};
      const json: Record<string, unknown> = {};
      for (const a of c.args) {
        if (a.header) headers['x-' + a.name] = encodeURIComponent(String(args[a.name]));
        else if (a.body) body = new Uint8Array([111, 119]);
        else json[a.name] = args[a.name];
      }
      if (c.args.some((a: any) => a.header || a.body)) return inv(c.name, body, { headers });
      return inv(c.name, json);
    };
    for (const c of commands) {
      if (c.picker || c.name.startsWith('shell_')) continue;
      for (const a of c.args) {
        const bad = a.kind === 'token' || a.kind === 'tokens' ? [...forged, ...(junctionToken ? [junctionToken] : [])] : (a.kind === 'path' || a.kind === 'name' || (a.kind === 'string' && !a.values)) ? values : [];
        for (const v of bad) {
          const args = sample(c);
          args[a.name] = a.kind === 'tokens' ? [v] : v;
          try {
            const r = await call(c, args);
            // a list is answered by a row for each token: this one's row must be the refusal, with no bytes
            if (a.kind === 'tokens') {
              const n = new DataView(r as ArrayBuffer).getUint32(0, true);
              const rows = JSON.parse(new TextDecoder().decode(new Uint8Array(r as ArrayBuffer, 4, n)));
              if (rows.length === 1 && rows[0].error?.name && (r as ArrayBuffer).byteLength === 4 + n) continue;
            }
            // a read of something the grant does not hold must not answer content
            accepted.push(`${c.name}.${a.name}=${JSON.stringify(v)} -> ${JSON.stringify(r)?.slice(0, 80)}`);
          } catch { /* refused */ }
        }
      }
    }
    return { accepted, junctionToken };
  }, { commands, values });
  expect(result.junctionToken, 'a token minted for a junction that leaves the grant').toBeNull();
  expect(result.accepted).toEqual([]);
  expect(readFileSync(join(outside, 'secret.txt'), 'utf8')).toBe('outside');
  expect(readdirSync(outside).sort()).toEqual(['secret.txt']);
  expect(existsSync('C:\\Windows\\probe.json')).toBe(false);
  expect(existsSync(join(dirname(grant), 'probe.json'))).toBe(false);
});

test('a recursive remove of a folder holding a junction removes the link alone, nothing behind it', async () => {
  const grant = app.grant!;
  const target = freshDir('behind');
  writeFileSync(join(target, 'keep.txt'), 'keep');
  mkdirSync(join(grant, 'holder'), { recursive: true });
  const j = spawnSync('cmd', ['/c', 'mklink', '/J', join(grant, 'holder', 'link'), target], { encoding: 'utf8' });
  expect(j.status).toBe(0);
  const r = await app.page.evaluate(async () => {
    const root = await (window as any).__atlasTestApi.grantRoot();
    try { await root.removeEntry('holder', { recursive: true }); return 'removed'; } catch (e: any) { return e.name; }
  });
  expect(readFileSync(join(target, 'keep.txt'), 'utf8')).toBe('keep');
  expect(['removed']).toContain(r);
  expect(existsSync(join(grant, 'holder'))).toBe(false);
});

test('the shell opens no port and no local server of its own (the test port aside)', async () => {
  const pids = spawnSync('powershell', ['-NoProfile', '-Command', `$ids = @(${app.pid}) + @(Get-CimInstance Win32_Process | Where-Object { $_.ParentProcessId -eq ${app.pid} } | ForEach-Object { $_.ProcessId }); Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Where-Object { $ids -contains $_.OwningProcess } | ForEach-Object { "$($_.LocalAddress):$($_.LocalPort)" }`], { encoding: 'utf8' }).stdout.split(/\s+/).filter(Boolean);
  // the web view's own debugging port is the test harness's (OW_DESKTOP_DEBUG_PORT), opened by WebView2, not by the shell
  expect(pids.filter(p => !p.endsWith(':9333'))).toEqual([]);
});
