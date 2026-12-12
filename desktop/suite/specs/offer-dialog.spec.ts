/**
 * The update's offer as a task dialog (P19): with its system menu, its title bar draws the
 * program's icon (the globe) and has an X, and Escape and the X answer as Later. Read by Win32 on
 * the test build's offer alone (`OW_DESKTOP_TEST_OFFER`: the dialog the offer shows, with no feed
 * and no update, shown even in the hidden start), as native-dialog.ts reads the shell's dialogs.
 * Each read is soft where a build without the flag fails it; such a build's dialog is then ended
 * by its Later button, so its answer is read too.
 * A second press during a gate's wait for a move: the offer's Restart pressed mid-move starts the
 * update's gate, which waits up to 5 s for the move; an X posted inside that wait is asked as the
 * close once the update's gate ends held (gate.log says both, dialogs.log holds one MOVING_CLOSE).
 * A build without it drops that X: no gate.log, nothing asked.
 */
import { test, expect } from 'playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { launchApp, sleep, type App } from '../lib/app';
import { KEYS, WS_SYSMENU, dialogWindows, postKey, postMessage, pressRestartThenClose, type DialogWin } from '../lib/keys';
import { dialogs, shellWord, startMove } from '../lib/move';
import { dialogsOf, pressDialog } from '../lib/native-dialog';

test.setTimeout(600_000);

let app: App | null = null;
test.afterEach(async () => { await app?.close().catch(() => app?.kill()); app = null; });

const updateLog = (a: App) => { const f = join(a.dataDir, 'update.log'); return existsSync(f) ? readFileSync(f, 'utf8') : ''; };
const gateLog = (a: App) => { const f = join(a.dataDir, 'gate.log'); return existsSync(f) ? readFileSync(f, 'utf8') : ''; };

async function offerDialog(a: App): Promise<DialogWin> {
  const until = Date.now() + 30_000;
  while (Date.now() < until) {
    const d = dialogWindows(a.pid).find(w => w.visible);
    if (d) return d;
    await sleep(300);
  }
  throw new Error(`no offer dialog from process ${a.pid} within 30 s`);
}

async function gone(a: App, ms = 5000): Promise<boolean> {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (!dialogWindows(a.pid).some(w => w.visible)) return true;
    await sleep(250);
  }
  return false;
}

for (const how of ['Escape', 'the title bar\'s X'] as const) {
  test(`the offer has its system menu, and ${how} answers Later`, async () => {
    app = await launchApp({ env: { OW_DESKTOP_TEST_OFFER: '9.9.9' } });
    const d = await offerDialog(app);
    const read = dialogsOf(app.pid)[0];
    const sysmenu = (d.style & WS_SYSMENU) !== 0;
    console.log(`offer-dialog: the offer ${JSON.stringify(read)}, style 0x${d.style.toString(16)}, system menu ${sysmenu}`);
    expect.soft(sysmenu, 'the offer has its system menu (the globe and the X in its title bar)').toBe(true);
    if (how === 'Escape') postKey(d.hwnd, KEYS.ESCAPE);
    else postMessage(d.hwnd, 0x0112 /* WM_SYSCOMMAND */, 0xf060 /* SC_CLOSE */);
    const ended = await gone(app);
    console.log(`offer-dialog: ${how}: the offer ${ended ? 'ended' : 'is still up 5 s after'}`);
    expect.soft(ended, `${how} ends the offer`).toBe(true);
    if (!ended) {
      // a build without the flag: its Later button ends it, so its answer is read as well
      console.log(`offer-dialog: pressed Later: ${pressDialog(app.pid, 'Later')}`);
      await gone(app, 10_000);
    }
    await sleep(500);
    const log = updateLog(app);
    console.log(`offer-dialog: update.log ${JSON.stringify(log)}`);
    expect(log, 'answered as Later').toContain('test offer: later');
    expect(log).not.toContain('test offer: restart');
  });
}

test('a Restart held by a move, then an X inside its wait: the close is asked once the update\'s gate ends', async () => {
  const WID = '0192a000-0000-7000-8000-0000000c3001';
  const NAME = 'Offer Mid Move';
  app = await launchApp({ env: { OW_DESKTOP_TEST_OFFER: '9.9.9' } });
  await offerDialog(app);
  await startMove(app, WID, NAME);
  const t0 = Date.now();
  const did = pressRestartThenClose(app.pid, 500);
  console.log(`offer-dialog: Restart pressed (${did.pressed} dialog) and an X posted (${did.closed} window) 500 ms after, in ${Date.now() - t0} ms`);
  expect(did.pressed, 'the offer was there to press').toBe(1);
  // the update's gate waits up to 5 s for the move and holds; the close then waits its own 5 s, and asks
  const until = Date.now() + 30_000;
  while (Date.now() < until && dialogs(app).length === 0 && app.proc.exitCode === null) await sleep(250);
  const asked = dialogs(app);
  console.log(`offer-dialog: ${Date.now() - t0} ms after the press: dialogs.log ${JSON.stringify(asked)}; gate.log ${JSON.stringify(gateLog(app))}; update.log ${JSON.stringify(updateLog(app))}; the app ${app.proc.exitCode === null ? 'runs' : `exited ${app.proc.exitCode}`}`);
  expect(updateLog(app), 'the offer answered Restart').toContain('test offer: restart');
  expect.soft(gateLog(app), 'the X during the update\'s gate is logged').toContain("a close while the update's gate runs");
  expect.soft(gateLog(app), 'and asked when that gate ends held').toContain("the update's gate ended held: the close that waited is asked now");
  expect.soft(asked.map(d => d.text), 'one question, the move\'s close words').toEqual([shellWord('MOVING_CLOSE')]);
  expect.soft(app.proc.exitCode, 'the hidden start answers Wait: the app runs on').toBeNull();
  // the move let finish, then a close that asks nothing
  await expect(app.page.locator('.ow-toast', { hasText: `"${NAME}" now lives in a folder on your drive` })).toBeVisible({ timeout: 300_000 });
  const code = await app.close();
  expect.soft(code, 'the close after the move exits 0').toBe(0);
});
