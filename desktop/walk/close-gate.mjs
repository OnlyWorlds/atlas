/**
 * The close gate's case, one body for both displays (walk.test.mjs case 4 under X11,
 * wayland.test.mjs under a headless weston with the walk's seat): an unsaved change in a scene the
 * disk refuses, the window's close (X: WM_DELETE_WINDOW; Wayland: the compositor's xdg_toplevel
 * close), the gate's question in the shell's own dialog, Escape on that dialog (X: XTEST with the
 * pointer in it; Wayland: the seat's keyboard, with the dialog holding its focus) keeps the app,
 * the read-only sentence once and nothing after Keep; then, the file writable again, a second
 * close writes the words and exits 0. `app` is a start of lib/app.mjs with a folder world open
 * under `home`; `prefix` names its pictures. The app has ended when this returns.
 */
import assert from 'node:assert/strict';
import { chmodSync, readFileSync, statSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileOf, picture, pressKey, say, sleep, waitDialog } from './lib/app.mjs';

export async function closeGate(app, home, prefix) {
  const narrativeId = await app.eval(async () => {
    const api = window.__atlasTestApi;
    const store = api.getActiveStore();
    const created = await store.createElement('narrative', { name: 'Scene', supertype: 'Book' });
    api.patchData(await store.listElements());
    return created.id;
  });
  await app.eval((nid) => { const m = location.hash.match(/#\/w\/([^/]+)/); location.hash = `#/w/${m[1]}/writing/${nid}`; }, narrativeId);
  await app.waitFor(() => Boolean(document.querySelector('.atlas-writing-workspace-prose .ProseMirror')), null, 20000, 'the writing room');
  await app.click('.atlas-writing-workspace-prose .ProseMirror');
  await sleep(1500); // the element's file settles
  const file = fileOf(home, narrativeId);
  const folder = dirname(file);
  // the change cannot save: its file and its folder read-only (what a person meets on a disk they
  // cannot write; the Windows case holds the file open from another program, which Linux has no way to)
  const modes = { file: statSync(file).mode & 0o777, folder: statSync(folder).mode & 0o777 };
  chmodSync(file, 0o444);
  chmodSync(folder, 0o555);
  const words = `held words ${Date.now()}`;
  // every toast that appears from here, each element once (a toast taken down and shown again counts
  // twice), and every refused save the writing room logs
  await app.eval(() => {
    const w = window.__walkClose = { toasts: [], refused: [] };
    const known = new WeakSet();
    new MutationObserver(() => {
      for (const t of document.querySelectorAll('.ow-toast')) {
        if (known.has(t)) continue;
        known.add(t);
        w.toasts.push({ at: Date.now(), text: (t.querySelector('.ow-toast-message')?.textContent || '').trim() });
      }
    }).observe(document.body, { childList: true, subtree: true });
    const error = console.error.bind(console);
    console.error = (...a) => { if (String(a[0]).includes('save failed')) w.refused.push({ at: Date.now(), name: a[1]?.name ?? null }); error(...a); };
  });
  try {
    await app.type('.atlas-writing-workspace-prose .ProseMirror', words);
    await sleep(200);
    picture(`${prefix}-typed.png`);
    const t0 = Date.now();
    await app.sendClose();
    const d = await waitDialog(app, 30000);
    assert.ok(d, 'the gate asks');
    say(`the gate asked ${Date.now() - t0} ms after the close: window ${d.win}, titled "${d.title}"`);
    await sleep(800);
    picture(`${prefix}-gate-asks.png`);
    assert.equal(d.title, 'OnlyWorlds');
    // Keep the window open: the question's no. Escape closes GTK's dialog with no button pressed,
    // which the shell reads as its no (shell.rs, ask_in), the answer that keeps the window
    const keptAt = Date.now();
    const to = await pressKey(app, d.win, 'Escape');
    if (to) say('Escape went to:', to);
    await sleep(2000);
    picture(`${prefix}-kept-open.png`);
    assert.ok(app.alive(), 'the app is still running after Keep');
    // the window back in front runs the live folder's pass, whose flush tries the scene again
    await sleep(4000);
    const seen = await app.eval(() => window.__walkClose);
    say('the close, Keep and the window back: toasts', seen.toasts.map(x => ({ ms: x.at - t0, text: x.text })), 'refused saves', seen.refused.map(x => ({ ms: x.at - t0, name: x.name })));
    const READ_ONLY = 'This file is read-only on your computer, so Atlas could not finish saving this scene. Make it writable, then try again.';
    assert.equal(seen.toasts.filter(x => x.text === READ_ONLY).length, 1, 'the read-only sentence, once');
    assert.deepEqual(seen.toasts.filter(x => /did not expect/.test(x.text)), [], 'nothing Atlas "did not expect"');
    assert.deepEqual(seen.toasts.filter(x => x.at >= keptAt), [], 'after Keep, no toast again');
    assert.ok(seen.refused.every(x => x.name === 'FileReadOnlyError'), 'each refused save is a read-only file');
  } finally {
    chmodSync(folder, modes.folder);
    chmodSync(file, modes.file);
  }
  const hash = await app.eval(() => location.hash);
  // nothing unsaved now: the next close writes the change, then closes
  const code = await app.close(30000);
  say('the second close: exit', code);
  assert.equal(code, 0, 'the app exits 0');
  assert.ok(readFileSync(file, 'utf8').includes(words), 'the kept change reached its file');
  return { narrativeId, hash };
}
