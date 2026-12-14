/**
 * The Linux walk: what a person's first hour crosses, in the test build on Linux, driven through
 * WebDriver (lib/app.mjs), each case pictured into the evidence folder. One data folder and one home
 * folder (the test grant, which the shell's folder picker answers) carry the cases from the first
 * screen to the second start, as one person's hour would; the same-bytes case has its own start.
 *
 * Ported from the Windows suite (`suite/specs`): the first screen and the app's words (words), a
 * new world in a folder with no where-question (folders-only), an element's file read by its bytes
 * from outside (same-bytes), the close gate's question and Keep (close-gate), the start where it
 * stopped and a save a kill left open (restart), the shell's own dialog for a page's confirm() (titles). What is not ported,
 * and why, is said in the leg's report.
 *
 *   node --test --test-concurrency=1 walk/walk.test.mjs   (walk.sh runs it under the display)
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fileOf, freshDir, keyTo, launchApp, picture, readTreeBytes, say, sleep, waitDialog } from './lib/app.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const data = freshDir('data');
const home = freshDir('home');
let app = null;
let explore = null; // { id, name, folder }
let made = null;    // { id, name, folder, elementId, narrativeId, hash }

after(async () => { if (app && app.alive()) await app.kill(); });

// P11's list and its allowed senses, as suite/specs/words.spec.ts reads them
const LIST = /\b(browsers?|browser's|tabs?|site|sites|site's|site data|web ?pages?|private (browsing|window)|install prompt|chrome|edge|firefox|safari|brave|webview2?)\b/i;
const OTHER_SENSE = [
  /\byour browser\b/i,
  /\b(the )?(Worlds|OnlyWorlds|Web|Context|map|Maps|Elements|Graph|Writing|Settings)( room's)? tab\b/i,
  /\bTab\b(-| key| to | links| completes|-links)/, /\bShift-Tab\b/, /\bhover \+ Tab\b/i, /\bTAB\b/,
  /\bedge colou?r\b/i, /\bedges?\b.*\b(graph|link|line)s?\b/i,
  /\bworld browser and editor\b/i,
];
const red = (lines) => lines.filter(l => LIST.test(l) && !OTHER_SENSE.some(r => r.test(l)));
const shown = () => app.eval(() => {
  for (const d of document.querySelectorAll('details')) d.open = true;
  const out = (document.body.innerText || '').split(/\n+/);
  for (const el of document.querySelectorAll('[title], [aria-label], [placeholder]')) {
    for (const a of ['title', 'aria-label', 'placeholder']) { const v = el.getAttribute(a); if (v) out.push(v); }
  }
  return out.map(s => s.trim()).filter(Boolean);
});
const state = () => app.eval(() => {
  const st = window.__atlasTestApi.getState();
  return { active: st.active?.worldId ?? null, worlds: st.registry.worlds.map(w => ({ id: w.id, name: w.name, folder: w.folder?.folder_name ?? null })) };
});
/**
 * The world's folder under the home folder, read from outside the app: a folder of the registry's
 * folder name holding a world.json, waited for (a new world lands, then moves into its folder).
 */
async function worldFolderOnDisk(folderName, ms = 60000) {
  const find = (d, depth) => {
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      if (!statSync(p).isDirectory()) continue;
      if (n === folderName && existsSync(join(p, 'world.json'))) return p;
      if (depth < 3) { const r = find(p, depth + 1); if (r) return r; }
    }
    return null;
  };
  if (!folderName) return null;
  const until = Date.now() + ms;
  do {
    const f = find(home, 0);
    if (f) return f;
    if (ms) await sleep(500);
  } while (Date.now() < until);
  if (ms) say('the home folder holds:', tree(home, 3));
  return null;
}
function tree(d, depth) {
  return readdirSync(d).map(n => {
    const p = join(d, n);
    return statSync(p).isDirectory() ? (depth > 0 ? { [n + '/']: tree(p, depth - 1) } : n + '/') : n;
  });
}
/** A start left running by a case that failed is ended before the next start (one session at a time). */
async function endLeftover() {
  if (app && app.alive()) { say('a start left running by an earlier case: killed'); await app.kill(); }
  app = null;
}

test('1. the first screen, in the app\'s own words', async () => {
  await endLeftover();
  app = await launchApp({ dataDir: data, grant: home });
  await app.waitFor(() => Boolean(document.querySelector('.atlas-landing [data-action="start-world"]')), null, 30000, 'the first screen');
  await sleep(1500);
  const f = await app.eval(() => ({
    text: document.body.innerText,
    sigil: document.querySelector('.atlas-landing-siglink')?.getAttribute('aria-label') ?? null,
    storageNote: document.querySelector('[data-role="storage-note"]')?.hidden ?? null,
  }));
  say('first screen text:', f.text.replace(/\s+/g, ' ').trim().slice(0, 300));
  say('the sigil\'s label:', f.sigil);
  picture('walk-1-first-screen.png');
  await app.viewPicture('walk-1-first-screen-atlas-view.png');
  for (const w of ['Create a world', 'In a folder on your drive', 'Explore']) assert.ok(f.text.includes(w), `the first screen says "${w}"`);
  // the app's words where the web's would be wrong (src/core/app-words.ts): the sigil opens the
  // person's browser, and the create door's caption names the drive, not "this browser"
  assert.equal(f.sigil, 'Open onlyworlds.com in your browser');
  assert.ok(!/this browser/i.test(f.text), 'no "this browser" on the first screen');
  const r = red(await shown());
  assert.deepEqual(r, [], 'P11: no browser word on the first screen');
});

test('2. Explore: its world made in the home folder, listed, an element opened', async () => {
  await app.click('[data-action="try-demo"]');
  // the app keeps every new world in its home folder (P13): the where-question asks for it first
  await app.waitFor(() => [...document.querySelectorAll('button')].some(b => b.innerText.trim() === 'Choose a folder'), null, 20000, 'the question for a home folder');
  picture('walk-2-explore-asks-where.png');
  await app.click('button', 'Choose a folder');
  await app.waitFor(() => {
    const st = window.__atlasTestApi.getState();
    const w = st.registry.worlds.find(x => x.id === st.active?.worldId);
    return Boolean(w && w.folder?.folder_name && window.__atlasTestApi.getActiveStore());
  }, null, 120000, 'Explore\'s world open in a folder');
  const st = await state();
  const w = st.worlds.find(x => x.id === st.active);
  explore = w;
  say('Explore\'s world:', w);
  // the row's folder can change once while the world settles (measured: the row first named
  // "moppetopia-0695db52-e62e", then the folder on the disk, "moppetopia-0695db52"), so the row is
  // read again until the folder it names is on the disk
  let folder = null, row = null;
  for (const until = Date.now() + 90000; Date.now() < until && !folder;) {
    row = await app.eval((id) => window.__atlasTestApi.getState().registry.worlds.find(x => x.id === id), w.id);
    folder = await worldFolderOnDisk(row?.folder?.folder_name, 0);
    if (!folder) await sleep(1000);
  }
  say('the registry\'s row for it, settled:', row);
  say('on the disk:', folder);
  if (!folder) say('the home folder holds:', tree(home, 3));
  assert.ok(folder && folder.startsWith(home), `Explore's world is the folder its row names (${row?.folder?.folder_name}) under the home folder`);
  explore = { ...w, folder: row.folder.folder_name };
  await app.waitFor(() => document.querySelectorAll('[data-element-id]').length > 0, null, 30000, 'its elements listed');
  const listed = await app.eval(() => [...document.querySelectorAll('[data-element-id]')].slice(0, 5).map(e => ({ id: e.getAttribute('data-element-id'), text: e.innerText.trim().split('\n')[0] })));
  say('listed:', listed);
  await app.click(`[data-element-id="${listed[0].id}"]`);
  await app.waitFor((id) => location.hash.includes(id), listed[0].id, 20000, 'the element open');
  await sleep(1500);
  const open = await app.eval(() => ({ hash: location.hash, name: document.querySelector('[data-role="element-name"]')?.value ?? document.querySelector('[data-role="element-name"]')?.innerText ?? null }));
  say('opened:', open);
  picture('walk-2-explore-element-open.png');
  assert.ok(open.hash.includes(listed[0].id));
});

test('3. a world in a folder: made with no where-question, an element made, its file read from outside', async () => {
  await app.eval(() => { location.hash = '#/'; });
  // the first screen's Create a world, or, with worlds listed, the list's own create row
  await app.waitFor(() => Boolean(document.querySelector('[data-action="start-world"], [data-action="create-local"]')), null, 20000, 'a create door');
  await sleep(800);
  picture('walk-3-first-screen-with-a-world.png');
  const door = await app.eval(() => document.querySelector('[data-action="start-world"]') ? '[data-action="start-world"]' : '[data-action="create-local"]');
  say('the create door:', door);
  await app.click(door);
  await app.waitFor(() => Boolean(document.querySelector('[data-modal="create-world"] input[name="world-name"]')), null, 20000, 'the create dialog');
  // folders-only: the where-question is not shown, the home folder (set by Explore) is used
  const modals = await app.eval(() => [...document.querySelectorAll('[data-modal]')].filter(m => !m.hidden).map(m => m.getAttribute('data-modal')));
  await app.type('[data-modal="create-world"] input[name="world-name"]', 'Walk World');
  picture('walk-3-create-dialog.png');
  await app.click('[data-modal="create-world"] [data-action="pick"]');
  await app.waitFor(() => !document.querySelector('[data-modal="create-world"]') && Boolean(window.__atlasTestApi.getState().active?.worldId && window.__atlasTestApi.getActiveStore()), null, 30000, 'the new world open');
  const st = await state();
  const w = st.worlds.find(x => x.id === st.active);
  assert.equal(w.name, 'Walk World');
  assert.deepEqual(modals, ['create-world'], 'the create dialog alone: no where-question');
  const folder = await worldFolderOnDisk(w.folder);
  say('on the disk:', folder);
  assert.ok(folder, 'the new world is a folder under the home folder');
  const elementId = await app.eval(async () => {
    const api = window.__atlasTestApi;
    const store = api.getActiveStore();
    const created = await store.createElement('character', { name: 'Aralia', description: 'Made on Linux.' });
    api.patchData(await store.listElements());
    return created.id;
  });
  await sleep(1500);
  // its file, read by its bytes from outside the app, and the same bytes as the app reads through its grant
  const file = fileOf(home, elementId);
  const bytes = readFileSync(file);
  const json = JSON.parse(bytes.toString('utf8'));
  say(`the element's file: ${relative(home, file)} (${bytes.length} bytes)`);
  assert.equal(json.id, elementId);
  assert.equal(json.name, 'Aralia');
  const rel = relative(home, file).split(sep);
  const inApp = await app.eval(async (parts) => {
    let dir = await window.__atlasTestApi.grantRoot();
    for (const p of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(p);
    const b = new Uint8Array(await (await (await dir.getFileHandle(parts[parts.length - 1])).getFile()).arrayBuffer());
    let s = ''; for (const x of b) s += String.fromCharCode(x);
    return btoa(s);
  }, rel);
  assert.equal(inApp, bytes.toString('base64'), 'the app reads the bytes the disk holds');
  await app.click(`[data-element-id="${elementId}"]`).catch(() => {});
  await sleep(1000);
  picture('walk-3-folder-world-element.png');
  say('the window page says:', await app.evalChrome(() => document.body.innerText.replace(/\s+/g, ' ').trim()));
  made = { ...w, folderPath: folder, elementId };
});

test('3b. the folder world in the app\'s words: its home, every Settings tab, Storage\'s doors (P11, P17)', async () => {
  const places = [`#/w/${made.id}`, ...['general', 'onlyworlds', 'storage', 'elements', 'maps', 'world', 'writing', 'context'].map(t => `#/w/${made.id}/settings/${t}`)];
  const found = {};
  for (const h of places) {
    await app.eval((x) => { location.hash = x; }, h);
    await sleep(1200);
    const r = red(await shown());
    if (r.length) found[h] = r;
  }
  await app.eval((x) => { location.hash = x; }, `#/w/${made.id}/settings/storage`);
  await sleep(1200);
  picture('walk-3b-settings-storage.png');
  const p17 = await app.eval(async () => ({
    doors: document.querySelectorAll('[data-action="ask-persist"], [data-role="browser-persist-actions"], [data-role="browser-persist-note"], [data-role="browser-persisted"]').length,
    text: document.body.innerText,
    permission: await (async () => { const h = await window.showDirectoryPicker(); return [await h.queryPermission({ mode: 'readwrite' }), await h.requestPermission({ mode: 'readwrite' })].join(','); })(),
  }));
  assert.deepEqual(found, {}, 'P11: no browser word in the folder world\'s places');
  assert.equal(p17.doors, 0, 'P17: no storage permission doors');
  assert.ok(!/Firefox|Ask the browser/i.test(p17.text));
  assert.equal(p17.permission, 'granted,granted', 'a folder world\'s permission is never asked');
});

test('4. an unsaved change, then a close: the gate asks, Keep holds the app open; a close with nothing unsaved exits 0', async () => {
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
    picture('walk-4-typed.png');
    const t0 = Date.now();
    const { execFileSync } = await import('node:child_process');
    execFileSync('python3', [join(dirname(fileURLToPath(import.meta.url)), 'lib', 'x.py'), 'close', String(app.win)]);
    const d = await waitDialog(app, 30000);
    assert.ok(d, 'the gate asks');
    say(`the gate asked ${Date.now() - t0} ms after the close: window ${d.win}, titled "${d.title}"`);
    await sleep(800);
    picture('walk-4-gate-asks.png');
    assert.equal(d.title, 'OnlyWorlds');
    // Keep the window open: the question's no. Escape closes GTK's dialog with no button pressed,
    // which the shell reads as its no (shell.rs, ask_in), the answer that keeps the window
    const keptAt = Date.now();
    keyTo(d.win, 'Escape');
    await sleep(2000);
    picture('walk-4-kept-open.png');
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
  made.narrativeId = narrativeId;
  made.hash = hash;
  // nothing unsaved now: the next close writes the change, then closes
  const code = await app.close(30000);
  say('the second close: exit', code);
  assert.equal(code, 0, 'the app exits 0');
  assert.ok(readFileSync(file, 'utf8').includes(words), 'the kept change reached its file');
  app = null;
});

test('5. a start after that: both worlds listed by name; where it stopped, writable, no dialog', async () => {
  await endLeftover();
  app = await launchApp({ dataDir: data, grant: home });
  await app.waitFor((id) => window.__atlasTestApi.getState().active?.worldId === id && Boolean(window.__atlasTestApi.getActiveStore()), made.id, 30000, 'the folder world open again');
  const where = await app.eval(async () => {
    const api = window.__atlasTestApi;
    const st = api.getState();
    const store = api.getActiveStore();
    let writable = false;
    try { const el = await store.createElement('character', { name: 'probe ' + Date.now() }); await store.deleteElement(el.id); writable = true; } catch { writable = false; }
    const modal = Boolean(document.querySelector('.atlas-modal-backdrop, [data-modal]:not([hidden])'));
    return { hash: location.hash, worldId: st.active?.worldId ?? null, writable, modal };
  });
  say('where it opened:', where);
  picture('walk-5-second-start.png');
  assert.deepEqual(where, { hash: made.hash, worldId: made.id, writable: true, modal: false });
  const st = await state();
  say('listed:', st.worlds);
  say('the home folder holds:', tree(home, 1));
  const names = st.worlds.map(w => w.name);
  assert.ok(names.includes(explore.name), `Explore's world listed (${explore.name})`);
  assert.ok(names.includes('Walk World'), 'the folder world listed');
  // the room as it settles, and what the window page says (a measure: read, not asserted)
  await sleep(4000);
  picture('walk-5-second-start-settled.png');
  say('settled:', await app.eval(() => ({ hash: location.hash, books: document.querySelector('.atlas-sidebar')?.innerText.replace(/\s+/g, ' ').trim().slice(0, 200) ?? null, main: document.querySelector('main, .atlas-middle')?.innerText.replace(/\s+/g, ' ').trim().slice(0, 200) ?? null })));
  say('the window page says:', await app.evalChrome(() => document.body.innerText.replace(/\s+/g, ' ').trim()));
  // the worlds list: the sidebar's Worlds tab, pressed (the room the app reopened in lists its books there)
  await app.click('[data-action="mode-worlds"]');
  await app.waitFor((n) => n.every(x => document.body.innerText.includes(x)), [explore.name, 'Walk World'], 20000, 'both names on the screen');
  await sleep(800);
  picture('walk-5-both-worlds-listed.png');
});

/** Every file under `dir` whose path `pred` takes (folders followed, links not). */
function filesUnder(dir, pred, acc = []) {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) filesUnder(p, pred, acc); else if (pred(p)) acc.push(p);
  }
  return acc;
}
const STAGED = /\.owstage-[0-9a-f]{16}$/;

// restart.spec's §9.11 case, off Windows: the start's sweep (grants.rs, StagingJournal) is shared,
// but here the staging file is made with the destination's mode and committed by a rename
// (off_windows/winfs.rs), and a kill is a SIGKILL, so the case is read on Linux too.
// A real element file's save is left open in the shell (its staging file on the disk, its record in
// the data folder's journal), the process is killed, and the start after it is read from outside.
test('5b. a save left mid-write, the process killed: the next start leaves no staging file, the world whole and listed', async () => {
  const t0 = Date.now();
  const file = fileOf(home, made.elementId);
  const before = readFileSync(file);
  const worldJson = () => filesUnder(made.folderPath, p => p.endsWith('.json') && !relative(made.folderPath, p).split(sep).includes('.atlas')).map(p => relative(made.folderPath, p)).sort();
  const jsonBefore = worldJson();
  const countBefore = await app.eval(async () => (await window.__atlasTestApi.getActiveStore().listElements()).length);
  // the save left open: the element's own file, written halfway through the shell's staged write
  const rel = relative(home, file).split(sep);
  const listed = await app.eval(async (parts) => {
    let dir = await window.__atlasTestApi.grantRoot();
    for (const p of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(p);
    const w = await (await dir.getFileHandle(parts[parts.length - 1])).createWritable();
    await w.write('{\n  "id": "half a save');
    window.__keepOpen = w;
    const out = [];
    for await (const k of dir.keys()) out.push(k);
    return out;
  }, rel);
  const mine = filesUnder(dirname(file), p => p.startsWith(join(dirname(file), '.' + rel[rel.length - 1] + '.owstage-')) && STAGED.test(p));
  say('the save left open: staging', mine.map(p => relative(home, p)), `beside ${relative(home, file)}; the page lists ${listed.length} names there`);
  assert.equal(mine.length, 1, 'one staging file beside the element\'s file while the save is open');
  assert.deepEqual(listed.filter(n => /owstage/i.test(n)), [], 'the staging file is never listed to the page');
  const journal = join(data, 'staging');
  // the kill (SIGKILL: no close, no abandon), then the disk as the kill left it
  const pid = app.pid;
  await app.kill();
  app = null;
  const left = existsSync(mine[0]);
  const records = existsSync(journal) ? readdirSync(journal).map(n => readFileSync(join(journal, n), 'utf8').trim()) : [];
  say(`killed pid ${pid}: the staging file ${left ? 'left on the disk' : 'GONE'}; the journal names`, records.map(r => relative(home, r)));
  assert.ok(left, 'the kill left the staging file (a kill abandons nothing)');
  assert.ok(records.some(r => basename(r) === basename(mine[0])),'the journal names the staging file the kill left');
  // the start after it
  app = await launchApp({ dataDir: data, grant: home });
  await app.waitFor((id) => window.__atlasTestApi.getState().active?.worldId === id && Boolean(window.__atlasTestApi.getActiveStore()), made.id, 30000, 'the folder world open again');
  // the sweep runs before the window is made; a staging file seen now can only be a live save of
  // this start's, which settles within its own second: so none may stay past a few seconds
  let staged = [], recorded = [];
  for (const until = Date.now() + 5000; ;) {
    staged = filesUnder(home, p => /owstage/i.test(p));
    recorded = existsSync(journal) ? readdirSync(journal) : [];
    if ((!staged.length && !recorded.length) || Date.now() > until) break;
    await sleep(250);
  }
  const after = readFileSync(file);
  const jsonAfter = worldJson();
  const unparsed = jsonAfter.filter(r => { try { JSON.parse(readFileSync(join(made.folderPath, r), 'utf8')); return false; } catch { return true; } });
  const countAfter = await app.eval(async () => (await window.__atlasTestApi.getActiveStore().listElements()).length);
  const st = await state();
  say(`the start after the kill: staging files under the home folder ${staged.length}; journal ${recorded.length}; the element's file ${after.equals(before) ? 'the same bytes' : 'CHANGED'}; ${jsonAfter.length} JSON files (${jsonBefore.length} before), ${unparsed.length} unparsed; ${countAfter} elements (${countBefore} before); ${Date.now() - t0} ms`);
  picture('walk-5b-after-the-kill.png');
  assert.deepEqual(staged.map(p => relative(home, p)), [], 'no staging file left anywhere in the home folder');
  assert.ok(!existsSync(mine[0]), 'the staging file the kill left is gone');
  assert.deepEqual(recorded, [], 'the journal is empty');
  assert.ok(after.equals(before), 'the element\'s file holds its old bytes, whole');
  assert.deepEqual(jsonAfter, jsonBefore, 'the world\'s files, the same list');
  assert.deepEqual(unparsed, [], 'each of the world\'s JSON files parses');
  assert.equal(countAfter, countBefore, 'the element count as before');
  assert.ok(st.worlds.some(w => w.id === made.id && w.name === 'Walk World'), 'the world listed');
});

test('6. a page\'s confirm(): the shell\'s own dialog, titled OnlyWorlds; OK answers true, Cancel false', async () => {
  for (const [key, want] of [['Return', true], ['Escape', false]]) {
    await app.eval(() => { window.__asked = undefined; setTimeout(() => { window.__asked = window.confirm('Delete "probe"? This cannot be undone.'); }, 50); });
    const d = await waitDialog(app, 15000);
    assert.ok(d, 'a dialog shows');
    say(`confirm: window ${d.win}, titled "${d.title}"; pressed ${key}`);
    if (want) picture('walk-6-confirm.png');
    assert.equal(d.title, 'OnlyWorlds');
    keyTo(d.win, key);
    await app.waitFor(() => window.__asked !== undefined, null, 15000, 'the confirm answered');
    assert.equal(await app.eval(() => window.__asked), want);
  }
  const log = readFileSync(join(data, 'script-dialogs.log'), 'utf8').trim().split('\n').map(l => JSON.parse(l)).filter(l => l.kind === 'confirm');
  say('script-dialogs.log:', log);
  assert.deepEqual(log.slice(-2).map(l => [l.title, l.ok]), [['OnlyWorlds', true], ['OnlyWorlds', false]]);
  const code = await app.close(30000);
  assert.equal(code, 0, 'the app exits 0');
  app = null;
});

// suite/specs/same-bytes.spec.ts's one script: seed the fixture, open it, one update, tidies, close,
// then (on browser storage) read the tree back
const SCRIPT = async ({ files, editId, readBack, root: rootKind }) => {
  const api = window.__atlasTestApi;
  let root;
  if (rootKind === 'opfs') {
    const opfs = await navigator.storage.getDirectory();
    await opfs.removeEntry('same-bytes', { recursive: true }).catch((e) => { if (e?.name !== 'NotFoundError') throw e; });
    root = await opfs.getDirectoryHandle('same-bytes', { create: true });
  } else root = await api.grantRoot({ clear: true });
  for (const f of files) {
    const parts = f.path.split('/'); const name = parts.pop();
    let dir = root; for (const s of parts) dir = await dir.getDirectoryHandle(s, { create: true });
    const w = await (await dir.getFileHandle(name, { create: true })).createWritable();
    await w.write(Uint8Array.from(atob(f.b64), c => c.charCodeAt(0))); await w.close();
  }
  const store = new api.FsFolderStore({ tabId: 'same-bytes-tab', disableHeartbeat: true, clock: () => '2026-11-27T12:00:00.000Z' });
  await store.open(root);
  await store.listElements();
  await store.updateElement(editId, { description: 'One scripted update.' });
  await store.awaitTidies();
  await store.close();
  if (!readBack) return null;
  const out = {};
  const walk = async (dir, at) => {
    let any = false;
    for await (const [n, h] of dir.entries()) {
      any = true;
      const p = at ? `${at}/${n}` : n;
      if (h.kind === 'directory') await walk(h, p);
      else { const b = new Uint8Array(await (await h.getFile()).arrayBuffer()); let s = ''; for (const x of b) s += String.fromCharCode(x); out[p] = btoa(s); }
    }
    if (!any && at) out[at + '/'] = '<empty dir>';
  };
  await walk(root, '');
  return out;
};

test('7. the same bytes: the app\'s folder road and its browser storage write one fixture the same, read from outside', async () => {
  const WORLD = join(REPO, 'tests', 'fixtures', 'folder-conformance', 'world');
  const files = [];
  const walk = (d) => { for (const n of readdirSync(d)) { const p = join(d, n); if (statSync(p).isDirectory()) walk(p); else files.push({ path: relative(WORLD, p).split(sep).join('/'), b64: readFileSync(p).toString('base64') }); } };
  walk(WORLD);
  const grant = freshDir('same-bytes-grant');
  await endLeftover();
  app = await launchApp({ dataDir: freshDir('same-bytes-data'), grant });
  const web = await app.eval(SCRIPT, { files, editId: '11111111-2222-4333-8444-555555555507', readBack: true, root: 'opfs' });
  await app.eval(SCRIPT, { files, editId: '11111111-2222-4333-8444-555555555507', readBack: false, root: 'grant' });
  const code = await app.close(30000);
  app = null;
  const shell = readTreeBytes(grant);
  const skip = (o) => Object.fromEntries(Object.entries(o).filter(([k]) => k !== '.atlas/lock'));
  const a = skip(web), b = skip(shell);
  const diff = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(k => a[k] !== b[k]).sort();
  say(`same bytes: ${Object.keys(a).length} entries in browser storage, ${Object.keys(b).length} in the folder (read from outside), ${diff.length} different${diff.length ? ': ' + diff.join(', ') : ''}`);
  assert.equal(code, 0);
  assert.deepEqual(diff, []);
  assert.ok(Object.values(b).some(v => Buffer.from(v, 'base64').toString('utf8').includes('One scripted update.')), 'the update reached the folder');
});

test('8. reduced motion (a measure, for the logo): GTK\'s animations off, the first screen\'s sigil read', async () => {
  // WebKitGTK answers prefers-reduced-motion from GTK's gtk-enable-animations setting
  const config = freshDir('reduced-motion-config');
  mkdirSync(join(config, 'gtk-3.0'), { recursive: true });
  writeFileSync(join(config, 'gtk-3.0', 'settings.ini'), ['[Settings]', 'gtk-enable-animations=false', ''].join('\n'));
  await endLeftover();
  app = await launchApp({ dataDir: freshDir('reduced-motion-data'), grant: null, env: { XDG_CONFIG_HOME: config } });
  await app.waitFor(() => Boolean(document.querySelector('video.atlas-landing-sigil')), null, 30000, 'the first screen');
  await sleep(4000);
  const read = () => app.eval(() => {
    const v = document.querySelector('video.atlas-landing-sigil');
    return { reduce: matchMedia('(prefers-reduced-motion: reduce)').matches, autoplay: v.autoplay, paused: v.paused, currentTime: v.currentTime, error: v.error ? v.error.code : null, poster: v.getAttribute('poster'), readyState: v.readyState };
  });
  const first = await read();
  await sleep(1500);
  const second = await read();
  say('reduced motion, the sigil:', first, 'then 1.5 s later:', second);
  picture('walk-8-reduced-motion-first-screen.png');
  await app.viewPicture('walk-8-reduced-motion-atlas-view.png');
  const code = await app.close(30000);
  app = null;
  assert.equal(code, 0);
  assert.equal(first.reduce, true, 'the page reads prefers-reduced-motion: reduce');
  // the landing's own rule (welcome-panel.ts, keepSigilStillWhenReduced): no autoplay, paused, on the still
  assert.equal(first.autoplay, false, 'the logo does not autoplay');
  assert.equal(first.paused, true, 'the logo is paused');
  assert.equal(first.poster, '/ow-logo-still.webp', 'the logo rests on its still');
  assert.equal(second.currentTime, first.currentTime, 'no moving frame (the video does not advance)');
});
