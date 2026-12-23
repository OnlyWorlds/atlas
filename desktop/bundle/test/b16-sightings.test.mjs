// What the shell is told of the open world (bridge/observe.js), in Node with a page of its own: every sighting
// says which page it is of by one number, whatever the clock does, and which of that page's own it is.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const SOURCE = readFileSync(new URL('../../bridge/observe.js', import.meta.url), 'utf8').replace('__OW_APP_ORIGIN__', 'http://tauri.localhost');

test('each sighting has its page\'s own number, though the page would be given a lower one each time', { timeout: 10000 }, async () => {
  const told = [];
  let origin = 5000;
  const worlds = ['a', 'b', 'c'].map((id) => ({ id, name: `World ${id}`, where: 'browser', folder: {} }));
  const w = {
    URL, Date, JSON, Promise, Array, Object, String, setTimeout,
    performance: { get timeOrigin() { return origin--; } },
    location: new URL('http://tauri.localhost/'), history: { pushState() {}, replaceState() {} },
    localStorage: { getItem: () => JSON.stringify({ worlds }) },
    document: { title: '', readyState: 'complete', documentElement: {}, addEventListener() {}, querySelector: () => ({}) },
    MutationObserver: class { observe() {} },
    addEventListener() {}, setInterval() {},
    __TAURI_INTERNALS__: { invoke: async (cmd, args) => { if (cmd === 'window_observed') told.push(args); } },
  };
  w.window = w; w.top = w;
  vm.runInNewContext(SOURCE, w);
  for (const { id, name } of worlds) {
    w.location.hash = `#/w/${id}`;
    w.document.title = `${name} · Atlas`;
    w.history.pushState();
    while (told.at(-1)?.entry !== id) await new Promise((r) => setTimeout(r, 20));
  }
  assert.deepEqual(told.map((t) => t.entry), ['a', 'b', 'c']);
  assert.deepEqual(told.map((t) => t.turn), [1, 2, 3]);
  assert.equal(new Set(told.map((t) => t.page)).size, 1, `numbered ${told.map((t) => t.page)}`);
});
