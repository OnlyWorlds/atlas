/**
 * P3: it starts where it stopped. A folder world open, the app closed by its
 * window's close and started again: the same world, the same room, writable,
 * with no dialog. Ten restarts; a restart inside 90 s of the close (the lock's
 * time: the tab id must be the same at every start); a restart after a kill;
 * text typed and the window closed inside the save delay, then the file read;
 * an address left on a one-time door. §9.11: a staging file a kill left behind
 * is unlisted and gone at the next start.
 */
import { test, expect } from 'playwright/test';
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { launchApp, type App } from '../lib/app';
import { createElement, freshAtlas, gotoWriting, makeFolderWorld, waitWorld, whereIsIt } from '../lib/world';

test.describe.configure({ mode: 'serial' });
test.setTimeout(600_000);

let app: App;
let worldId = '';
let roomHash = '';
test.afterAll(async () => { await app?.close().catch(() => app.kill()); });

async function restart(how: 'close' | 'kill' = 'close'): Promise<void> {
  const { dataDir, grant } = app;
  if (how === 'close') await app.close(); else await app.kill();
  app = await launchApp({ dataDir, grant });
}

function findFiles(dir: string, pred: (p: string) => boolean, acc: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) findFiles(p, pred, acc); else if (pred(p)) acc.push(p);
  }
  return acc;
}

test('a folder world made, a room open, then closed and started: same world, same room, writable, no dialog', async () => {
  app = await launchApp();
  await freshAtlas(app.page);
  ({ worldId } = await makeFolderWorld(app.page, 'Restart World'));
  await createElement(app.page, 'character', { name: 'Aralia' });
  await app.page.evaluate(() => { const m = location.hash.match(/#\/w\/([^/]+)/)!; location.hash = `#/w/${m[1]}/timeline`; });
  await app.page.waitForTimeout(800);
  roomHash = await app.page.evaluate(() => location.hash);
  const started = Date.now();
  await restart('close');
  await waitWorld(app.page, worldId);
  const w = await whereIsIt(app.page);
  expect(Date.now() - started).toBeLessThan(90_000);
  expect(w).toEqual({ hash: roomHash, worldId, writable: true, modal: false });
});

test('ten restarts, each inside 90 s of the close', async () => {
  for (let i = 0; i < 10; i++) {
    const t = Date.now();
    await restart('close');
    await waitWorld(app.page, worldId);
    expect(await whereIsIt(app.page), `restart ${i + 1}`).toEqual({ hash: roomHash, worldId, writable: true, modal: false });
    expect(Date.now() - t).toBeLessThan(90_000);
  }
});

test('a restart after the process was killed', async () => {
  await restart('kill');
  await waitWorld(app.page, worldId);
  expect(await whereIsIt(app.page)).toEqual({ hash: roomHash, worldId, writable: true, modal: false });
});

test('text typed and the window closed inside the save delay reaches the file', async () => {
  const id = await createElement(app.page, 'narrative', { name: 'The crossing', supertype: 'Book' });
  await gotoWriting(app.page, id);
  const words = 'the ferry left at dawn ' + Date.now();
  await app.page.keyboard.type(words);
  // inside the 1 s save delay
  await restart('close');
  const files = findFiles(app.grant!, p => p.endsWith('.json') && readFileSync(p, 'utf8').includes(id));
  const story = files.map(f => readFileSync(f, 'utf8')).find(t => t.includes('"story"')) ?? '';
  expect(story).toContain(words);
  await waitWorld(app.page, worldId);
});

test('an address left on a one-time door starts at #/ (where Atlas, as in Chrome, opens no world by itself)', async () => {
  for (const door of ['#/bring-in', '#/start', '#/try-demo', '#/open/abc', '#/join/abc']) {
    // The app closed with its address on the door: Atlas moves off a door at once while it runs,
    // so the state a kill or a close mid-door leaves is set as the shell's last record.
    const { dataDir, grant } = app;
    await app.close();
    writeFileSync(join(dataDir, 'address'), door);
    app = await launchApp({ dataDir, grant });
    await app.page.waitForSelector('.atlas-shell');
    // what the shell restored, read before Atlas's own doors move the address
    const restored = await app.page.evaluate(() => (window as any).__owShell.test.restoredHash);
    expect(restored, `${door} restored as`).toBe('#/');
    expect(await app.page.evaluate(() => location.hash)).toBe('#/');
  }
});

test('a staging file a kill left behind is never listed and is gone at the next start', async () => {
  const world = await app.page.evaluate(() => (window as any).__atlasTestApi.getState().registry.worlds[0].folder.folder_name);
  // a write left open, then the kill
  await app.page.evaluate(async () => {
    const root = await (window as any).__atlasTestApi.grantRoot();
    const w = await (await root.getFileHandle('left-open.json', { create: true })).createWritable();
    await w.write('half'); (window as any).__keepOpen = w;
  });
  const stagedBefore = findFiles(app.grant!, p => /owstage/i.test(p));
  expect(stagedBefore.length).toBe(1);
  const listed = await app.page.evaluate(async () => { const out: string[] = []; for await (const k of (await (window as any).__atlasTestApi.grantRoot()).keys()) out.push(k); return out; });
  expect(listed.some(n => /owstage/i.test(n))).toBe(false);
  await restart('kill');
  await app.page.waitForSelector('.atlas-shell');
  expect(findFiles(app.grant!, p => /owstage/i.test(p))).toEqual([]);
  expect(readFileSync(join(app.grant!, 'left-open.json'), 'utf8')).toBe('');
  expect(world).toBeTruthy();
});
