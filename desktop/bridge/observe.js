/*
 * The shell's own script in the `atlas` view (job 2's §8.4), beside the adapter: it learns which
 * world Atlas has open without changing Atlas. At every change of the address or of the page's
 * title, and once a second besides, it reads three things Atlas keeps at the pin:
 * - the address: a world is open only while the hash begins `#/w/<entry id>`, then `/` or the end;
 *   it counts once the title also ends `<the entry's name> · Atlas` and both have stayed so for
 *   half a second (with no registry entry, once the address alone has stayed so);
 * - the entry: `localStorage.atlas_worlds_registry`'s `worlds`, the one with that `id`;
 * - the folder: the value under the entry's `folder.handle_key` in IndexedDB `atlas-handles`,
 *   store `handles` (the shell's own vault token; the shell trusts nothing else of it).
 * It tells the shell through `window_observed`, on each change only. `F6` goes through
 * `window_focus_other`. Nothing here is a path, and nothing is written.
 */
(() => {
  'use strict';
  // the app's own origin, written here by the shell: http://tauri.localhost on Windows, tauri://localhost elsewhere
  let appOrigin = null;
  try { appOrigin = new URL('__OW_APP_ORIGIN__'); } catch (_) { /* not written: nothing here installs */ }
  if (!appOrigin || location.protocol !== appOrigin.protocol || location.hostname !== appOrigin.hostname || window.top !== window) return;
  const internals = window.__TAURI_INTERNALS__;
  if (!internals || typeof internals.invoke !== 'function') return;
  const invoke = internals.invoke.bind(internals);

  // F6 (§2k): focus to the other view; back here, focus returns to where it last was. First, before
  // anything that could throw (the owner's run 1, M2: this part came last, after a watch of
  // `document.documentElement`, which is null when this script runs; that line threw, and neither
  // this listener nor `__owFocusBack` was ever installed)
  let lastFocus = null;
  document.addEventListener('focusin', (e) => { lastFocus = e.target; }, true);
  window.addEventListener('keydown', (e) => {
    if (e.key === 'F6' && !e.ctrlKey && !e.altKey && !e.metaKey) {
      e.preventDefault();
      e.stopImmediatePropagation();
      invoke('window_focus_other', {}).catch(() => {});
    }
  }, true);
  Object.defineProperty(window, '__owFocusBack', {
    value: () => {
      const el = lastFocus && lastFocus.isConnected ? lastFocus : document.querySelector('button, a[href], input, [tabindex]:not([tabindex="-1"])');
      // the page stays where it was left
      if (el && typeof el.focus === 'function') el.focus({ preventScroll: true });
    },
    configurable: false, enumerable: false, writable: false,
  });

  const QUIET_MS = 500;
  let candidate = null; // { key, since, entry, name, browser, handleKey }
  let said = null;
  // this page's own number, and its sightings counted. The number is read once: WebKit works it out anew at
  // each reading, and a clock set right meanwhile would make it another page's
  const page = performance.timeOrigin;
  let turn = 0;

  const entryOfHash = () => {
    const m = /^#\/w\/([^/]+)(\/|$)/.exec(location.hash || '');
    if (!m) return null;
    try { return decodeURIComponent(m[1]); } catch (_) { return m[1]; }
  };
  const registry = () => {
    try {
      const r = JSON.parse(localStorage.getItem('atlas_worlds_registry') || 'null');
      return r && Array.isArray(r.worlds) ? r.worlds : [];
    } catch (_) { return []; }
  };
  const vaultValue = (key) => new Promise((resolve) => {
    let req;
    try { req = indexedDB.open('atlas-handles'); } catch (_) { resolve(null); return; }
    req.onerror = () => resolve(null);
    req.onupgradeneeded = () => { try { req.transaction.abort(); } catch (_) { /* */ } resolve(null); };
    req.onsuccess = () => {
      const db = req.result;
      try {
        if (!db.objectStoreNames.contains('handles')) { db.close(); resolve(null); return; }
        const g = db.transaction('handles', 'readonly').objectStore('handles').get(key);
        g.onsuccess = () => { db.close(); resolve(typeof g.result === 'string' ? g.result : null); };
        g.onerror = () => { db.close(); resolve(null); };
      } catch (_) { db.close(); resolve(null); }
    };
  });

  const read = () => {
    const id = entryOfHash();
    if (!id) return { key: 'none', entry: null };
    const e = registry().find((w) => w && w.id === id);
    if (!e) return { key: 'noentry|' + id, entry: id, name: null, browser: true, handleKey: null, ready: true };
    const name = typeof e.name === 'string' ? e.name : '';
    const handleKey = e.folder && typeof e.folder.handle_key === 'string' && e.folder.handle_key ? e.folder.handle_key : null;
    // `where` absent is a folder world at the pin; `browser`, any other `where`, or no handle key: no folder
    const browser = e.where !== undefined || !handleKey;
    const titled = (document.title || '').endsWith(name + ' · Atlas');
    return { key: [id, name, browser, handleKey, titled].join('|'), entry: id, name, browser, handleKey, ready: titled };
  };

  const tell = async (c) => {
    const vault = c.entry && !c.browser && c.handleKey ? await vaultValue(c.handleKey) : null;
    const msg = c.entry ? { entry: c.entry, name: c.name, browser: !!c.browser, vault } : { entry: null, name: null, browser: false, vault: null };
    const s = JSON.stringify(msg);
    if (s === said) return;
    said = s;
    // which of this page's sightings it is: a folder that is slow to look up must not come over a later world
    invoke('window_observed', { ...msg, page, turn: ++turn }).catch(() => { said = null; });
  };

  const look = () => {
    const c = read();
    const now = Date.now();
    if (!candidate || candidate.key !== c.key) candidate = { ...c, since: now };
    if (c.entry === null) { void tell(c); return; }
    if (!candidate.ready) return;
    if (now - candidate.since >= QUIET_MS) void tell(candidate);
    else setTimeout(look, QUIET_MS - (now - candidate.since) + 5);
  };

  for (const m of ['pushState', 'replaceState']) {
    const orig = history[m];
    history[m] = function (...args) { const r = orig.apply(this, args); setTimeout(look, 0); return r; };
  }
  window.addEventListener('hashchange', look);
  window.addEventListener('popstate', look);
  const watchTitle = () => {
    const t = document.querySelector('title');
    if (t) new MutationObserver(look).observe(t, { childList: true, characterData: true, subtree: true });
    else setTimeout(watchTitle, 100);
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', watchTitle); else watchTitle();
  // the page's root, once there is one: this script runs before the document has its element
  const watchRoot = () => {
    if (document.documentElement) new MutationObserver(() => { if (document.querySelector('title')) look(); }).observe(document.documentElement, { childList: true });
    else setTimeout(watchRoot, 20);
  };
  watchRoot();
  setInterval(look, 1000);
  setTimeout(look, 0);

})();
