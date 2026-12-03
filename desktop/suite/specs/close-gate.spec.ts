/**
 * S4 and §8 "The close gate means the work was written": the window closes
 * only when flushBeforeLeavingWorld says every flush wrote. An edit pending
 * while its file is held by another process, the close pressed: the window
 * stays and asks. The writing room (§8's named change) and the knowledge room
 * (Ask 1: seen by the shell's own write watch, no change to the room) both.
 */
import { test, expect } from 'playwright/test';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { closeWindowOf, launchApp, NEEDS_VISIBLE, sleep, VISIBLE, type App } from '../lib/app';
import { holdFile } from '../lib/hold';
import { dialogsOf, pressDialog, waitDialog } from '../lib/native-dialog';
import { createElement, freshAtlas, gotoWriting, makeFolderWorld } from '../lib/world';

test.describe.configure({ mode: 'serial' });
// the lost-changes dialog is a native window, read and pressed by UI Automation (the owner's ruling)
test.skip(!VISIBLE, NEEDS_VISIBLE);
test.setTimeout(240_000);
let app: App;
test.afterAll(async () => { await app?.close().catch(() => app.kill()); });

function fileOf(root: string, id: string): string {
  const walk = (d: string): string | null => {
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      if (statSync(p).isDirectory()) { const r = walk(p); if (r) return r; } else if (n.endsWith('.json') && readFileSync(p, 'utf8').includes(`"id": "${id}"`)) return p;
    }
    return null;
  };
  const f = walk(root);
  if (!f) throw new Error('no file for ' + id);
  return f;
}

async function gateHolds(room: 'writing' | 'knowledge') {
  app = await launchApp();
  await freshAtlas(app.page);
  await makeFolderWorld(app.page, 'Gate World ' + room);
  const id = await createElement(app.page, 'narrative', room === 'writing' ? { name: 'Scene', supertype: 'Book' } : { name: 'Entry', supertype: 'Knowledge' });
  if (room === 'writing') await gotoWriting(app.page, id);
  else {
    await app.page.evaluate((nid) => { const m = location.hash.match(/#\/w\/([^/]+)/)!; location.hash = `#/w/${m[1]}/knowledge/${nid}`; }, id);
    await app.page.locator('.ProseMirror').first().click();
  }
  await app.page.waitForTimeout(1500); // the element's file settles
  const file = fileOf(app.grant!, id);
  const words = `held words ${room} ${Date.now()}`;
  const release = await holdFile(file, 'ReadWrite', 'None');
  try {
    await app.page.keyboard.type(words);
    await app.page.waitForTimeout(200);
    closeWindowOf(app.pid);
    const d = await waitDialog(app.pid, 30000);
    expect(d.texts.join(' ')).toContain('Your last changes did not save');
    expect(d.buttons).toEqual(expect.arrayContaining(['Keep the window open', 'Close and lose them']));
    expect(pressDialog(app.pid, 'Keep the window open')).toBe(true);
    await sleep(1500);
    expect(app.proc.exitCode).toBeNull();
  } finally { await release(); }
  // the hold gone: the next close writes, then closes
  const code = await app.close(30000);
  expect(code).toBe(0);
  expect(readFileSync(file, 'utf8')).toContain(words);
  expect(dialogsOf(app.pid)).toEqual([]);
}

test('writing room: an edit pending on a held file keeps the window open and asks', async () => { await gateHolds('writing'); });
test('knowledge room: the same, though the room swallows its own failure', async () => { await gateHolds('knowledge'); });
