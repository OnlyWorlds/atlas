/**
 * The Linux walk's close gate under Wayland: a headless weston with the walk's seat (walk.sh walk
 * wayland; weston/walk-seat.c), the app a Wayland client (GDK_BACKEND=wayland, no X server). One
 * start: a world made in a folder on the first screen (the home folder asked for when the app asks,
 * the test grant answering), then the close gate's case as under X11 (close-gate.mjs): the close is
 * the compositor's own xdg_toplevel close, Escape a key on the seat's keyboard to the dialog that
 * holds its focus, the pictures weston's.
 *
 *   node --test --test-concurrency=1 walk/wayland.test.mjs   (walk.sh walk wayland runs it)
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { freshDir, launchApp, picture, say, sleep } from './lib/app.mjs';
import { SEAT } from './lib/wl.mjs';
import { closeGate } from './close-gate.mjs';

const home = freshDir('wayland-home');
let app = null;

after(async () => { if (app && app.alive()) await app.kill(); });

test('4w. under Wayland: an unsaved change, then the compositor\'s close: the gate asks, Escape keeps the app; a close with nothing unsaved exits 0', async () => {
  assert.ok(SEAT, 'a Wayland session with the walk\'s seat (WAYLAND_DISPLAY, no DISPLAY, OW_WESTON_WALK_SOCKET)');
  app = await launchApp({ dataDir: freshDir('wayland-data'), grant: home, env: { GDK_BACKEND: 'wayland' } });
  // a Wayland client: its window is at weston's own list (launchApp found it there; there is no X
  // server, and no Xwayland is loaded)
  await app.waitFor(() => Boolean(document.querySelector('.atlas-landing [data-action="start-world"]')), null, 30000, 'the first screen');
  picture('wayland-4-first-screen.png');
  await app.click('[data-action="start-world"]');
  // a world in a folder: the create dialog, and the home folder's question when the app asks it
  let named = false;
  const until = Date.now() + 60000;
  while (Date.now() < until) {
    const at = await app.eval(() => {
      const st = window.__atlasTestApi.getState();
      const w = st.registry.worlds.find(x => x.id === st.active?.worldId);
      if (w && w.folder?.folder_name && window.__atlasTestApi.getActiveStore() && !document.querySelector('[data-modal]')) return 'open';
      if (document.querySelector('[data-modal="home-folder"] [data-action="choose"]')) return 'where';
      if (document.querySelector('[data-modal="create-world"] input[name="world-name"]')) return 'create';
      return 'waiting';
    });
    if (at === 'open') break;
    if (at === 'where') { say('the app asks where worlds live: Choose a folder'); await app.click('[data-modal="home-folder"] [data-action="choose"]'); }
    if (at === 'create' && !named) { await app.type('[data-modal="create-world"] input[name="world-name"]', 'Wayland World'); await app.click('[data-modal="create-world"] [data-action="pick"]'); named = true; say('the create dialog: Wayland World'); }
    await sleep(500);
  }
  const w = await app.eval(() => { const st = window.__atlasTestApi.getState(); return st.registry.worlds.find(x => x.id === st.active?.worldId) ?? null; });
  say('the world open:', w);
  assert.equal(w?.name, 'Wayland World', 'the new world is open');
  assert.ok(w.folder?.folder_name, 'in a folder');
  await closeGate(app, home, 'wayland-4');
  app = null;
});
