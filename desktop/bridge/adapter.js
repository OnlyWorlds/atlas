/*
 * The shell's adapter (contract §2b), installed in the main window before
 * Atlas's scripts run, on the app's own origin only:
 * - the tab id and the browser id Atlas's folder lock carries (sessionStorage.atlas_tab_id,
 *   localStorage.atlas_browser_id);
 * - the address restored once per start, and recorded at every change;
 * - one road to the disk: showDirectoryPicker and showSaveFilePicker are the
 *   shell's, returning objects in the handle's shape; showOpenFilePicker and a
 *   dropped item's getAsFileSystemHandle are taken off the window;
 * - window.__owShell: the vault (S1), the leave flush handed over (S4) and asked
 *   for alone when a tool's tab is pressed, a battle's record handed on to Atlas, the write watch the close
 *   gate reads (§8), the gate itself.
 * A handle's token is kept in a WeakMap, out of the page's reach.
 */
(() => {
  'use strict';
  const boot = window.__owBoot || {};
  try { delete window.__owBoot; } catch (_) { window.__owBoot = undefined; }
  // the app's own origin, written here by the shell: http://tauri.localhost on Windows, tauri://localhost elsewhere
  let appOrigin = null;
  try { appOrigin = new URL('__OW_APP_ORIGIN__'); } catch (_) { /* not written: the adapter installs nothing */ }
  if (!appOrigin || location.protocol !== appOrigin.protocol || location.hostname !== appOrigin.hostname || window.top !== window) return;
  const internals = window.__TAURI_INTERNALS__;
  if (!internals || typeof internals.invoke !== 'function') return;
  const invokeRaw = internals.invoke.bind(internals);

  // ---- errors: what the native side answers becomes the DOMException Chrome throws ----
  const toError = (e) => {
    if (e instanceof Error || e instanceof DOMException) return e;
    if (e && typeof e === 'object' && typeof e.name === 'string') {
      return e.name === 'TypeError' ? new TypeError(e.message) : new DOMException(String(e.message || ''), e.name);
    }
    // Only Tauri's own string rejections land here (a refused or unknown command, an argument it could
    // not read, a closing view): a fault of the app, never a folder's refusal, which the shell answers
    // as NotAllowedError by name. The page reads this name as an unexpected problem and offers the report.
    return new DOMException(String(e), 'OperationError');
  };
  const call = async (cmd, args, opts) => {
    try { return await invokeRaw(cmd, args, opts); } catch (e) { throw toError(e); }
  };

  // ---- the tab id: the same at every start (§2b) ----
  try { if (boot.tabId) sessionStorage.setItem('atlas_tab_id', boot.tabId); } catch (_) { /* storage refused */ }
  // ---- the browser id (round B §0): Atlas's per-profile id, the same at every start, per Windows user ----
  try { if (boot.browserId) localStorage.setItem('atlas_browser_id', boot.browserId); } catch (_) { /* storage refused */ }

  // ---- where it starts: restored once per start, recorded at every change ----
  try {
    if (boot.restoreHash && !sessionStorage.getItem('__ow_restored')) {
      sessionStorage.setItem('__ow_restored', '1');
      if (!location.hash || location.hash === '#' || location.hash === '#/') {
        history.replaceState(history.state, '', location.pathname + location.search + boot.restoreHash);
      }
    } else if (!sessionStorage.getItem('__ow_restored')) {
      sessionStorage.setItem('__ow_restored', '1');
    }
  } catch (_) { /* no restore */ }
  let lastSaid = null;
  const record = () => {
    const h = location.hash;
    if (h === lastSaid) return;
    lastSaid = h;
    invokeRaw('shell_hash', { hash: h }).catch(() => {});
  };
  for (const m of ['pushState', 'replaceState']) {
    const orig = history[m];
    history[m] = function (...args) { const r = orig.apply(this, args); record(); return r; };
  }
  window.addEventListener('hashchange', record);
  window.addEventListener('popstate', record);
  record();

  // ---- a link to the web in this window: to the person's browser ----
  // As a new window's address, which the shell sends on and which never touches this page. The shell refuses
  // the navigation itself too (`navigation_policy`), but the web view may have drawn a page of its own over
  // Atlas by then, for an address that does not resolve. Heard last, so what Atlas answers itself is left. A
  // link that saves a file (`download`) goes nowhere, and is pressed by script once its address is known: a
  // new window then may be blocked, since the person's own press is over.
  window.addEventListener('click', (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const a = e.composedPath().find((n) => n instanceof HTMLAnchorElement || n instanceof HTMLAreaElement);
    if (!a || !a.href || a.hasAttribute('download') || (a.target && a.target !== '_self' && a.target !== '_top' && a.target !== '_parent')) return;
    let to;
    try { to = new URL(a.href); } catch (_) { return; }
    if ((to.protocol !== 'https:' && to.protocol !== 'http:') || (to.protocol === appOrigin.protocol && to.hostname === appOrigin.hostname)) return;
    e.preventDefault();
    window.open(to.href, '_blank', 'noopener');
  });

  // ---- one road to the disk ----
  const take = (obj, key) => { try { delete obj[key]; } catch (_) { /* */ } try { if (key in obj) Object.defineProperty(obj, key, { value: undefined, configurable: true }); } catch (_) { /* */ } };
  take(Window.prototype, 'showOpenFilePicker'); take(window, 'showOpenFilePicker');
  take(Window.prototype, 'showDirectoryPicker'); take(window, 'showDirectoryPicker');
  take(Window.prototype, 'showSaveFilePicker'); take(window, 'showSaveFilePicker');
  if (typeof DataTransferItem !== 'undefined') take(DataTransferItem.prototype, 'getAsFileSystemHandle');

  const tokens = new WeakMap();
  const tokenOf = (h) => (h && typeof h === 'object' ? tokens.get(h) : undefined);

  // the write watch (§8): each destination's last outcome while a watch runs
  const watches = new Set();
  const outcome = (token, ok) => { for (const w of watches) w.set(token, ok); };

  const MIME = { json: 'application/json', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', svg: 'image/svg+xml', avif: 'image/avif', bmp: 'image/bmp', ico: 'image/x-icon', txt: 'text/plain', md: 'text/markdown', html: 'text/html', htm: 'text/html', css: 'text/css', js: 'text/javascript', mjs: 'text/javascript', csv: 'text/csv', xml: 'text/xml', zip: 'application/zip', pdf: 'application/pdf', mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', mp4: 'video/mp4', webm: 'video/webm' };
  const mimeOf = (name) => { const m = /\.([^.]+)$/.exec(name); return (m && MIME[m[1].toLowerCase()]) || ''; };

  const unframe = (buf) => {
    const view = new DataView(buf);
    const n = view.getUint32(0, true);
    const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, n)));
    return { head, body: new Uint8Array(buf, 4 + n) };
  };

  /** A file another program holds: its stat is known, its bytes refuse as Chrome's do. */
  class UnreadableFile extends File {
    constructor(st, err) { super([], st.name, { lastModified: st.lastModified, type: mimeOf(st.name) }); this._err = err; this._size = st.size; }
    get size() { return this._size; }
    text() { return Promise.reject(toError(this._err)); }
    arrayBuffer() { return Promise.reject(toError(this._err)); }
    bytes() { return Promise.reject(toError(this._err)); }
    stream() { const err = toError(this._err); return new ReadableStream({ start(c) { c.error(err); } }); }
  }

  class Handle {
    constructor(token, name, kind) {
      tokens.set(this, token);
      Object.defineProperty(this, 'name', { value: name, enumerable: true });
      Object.defineProperty(this, 'kind', { value: kind, enumerable: true });
    }
    async isSameEntry(other) {
      const o = tokenOf(other);
      if (!o || other.kind !== this.kind) return false;
      if (o === tokens.get(this)) return true;
      return call('fs_same', { token: tokens.get(this), other: o }).catch(() => false);
    }
    async queryPermission() { return 'granted'; }
    async requestPermission() { return 'granted'; }
  }

  const fromDesc = (d) => (d.kind === 'directory' ? new DirectoryHandle(d.token, d.name) : new FileHandle(d.token, d.name));

  class DirectoryHandle extends Handle {
    constructor(token, name) { super(token, name, 'directory'); }
    async getDirectoryHandle(name, opts = {}) { return this._child(name, 'directory', !!(opts && opts.create)); }
    async getFileHandle(name, opts = {}) { return this._child(name, 'file', !!(opts && opts.create)); }
    async _child(name, kind, create) {
      const key = 'child:' + tokens.get(this) + '/' + String(name);
      try {
        const d = await call('fs_child', { token: tokens.get(this), name: String(name), kind, create });
        if (create) outcome(key, true);
        return fromDesc(d);
      } catch (e) {
        // a create that failed is a write that did not land (SHOULD-4); a lookup that finds nothing is not
        if (create) outcome(key, false);
        throw e;
      }
    }
    async removeEntry(name, opts = {}) {
      const key = 'remove:' + tokens.get(this) + '/' + String(name);
      try {
        await call('fs_remove', { token: tokens.get(this), name: String(name), recursive: !!(opts && opts.recursive) });
        outcome(key, true);
      } catch (e) {
        // a remove of what is already gone changed nothing; any other refusal is a change that did not land
        outcome(key, e && e.name === 'NotFoundError');
        throw e;
      }
    }
    async resolve(possibleDescendant) {
      const o = tokenOf(possibleDescendant);
      if (!o) return null;
      return call('fs_resolve', { token: tokens.get(this), descendant: o });
    }
    _list() { return call('fs_list', { token: tokens.get(this) }); }
    async *entries() { for (const d of await this._list()) yield [d.name, fromDesc(d)]; }
    async *keys() { for (const d of await this._list()) yield d.name; }
    async *values() { for (const d of await this._list()) yield fromDesc(d); }
    [Symbol.asyncIterator]() { return this.entries(); }
  }

  // ---- reading: files asked for together come together ----
  // A call to the shell costs about the same whatever it carries, and all of them pass the window's one
  // thread: 22,000 files read one by one held the window for a quarter of a minute. So a read goes out at
  // once while few are out, and those asked for meanwhile go together in the next call. Nothing is kept:
  // each file is read from the disk after it was asked for.
  const ONE_BY_ONE = boot.oneByOne === true;
  const CALLS = 4, MANY = 256;
  let waiting = [], out = 0, due = false;
  const readFile = (token) => new Promise((ok, no) => {
    waiting.push({ token, ok, no });
    if (!due) { due = true; queueMicrotask(() => { due = false; sendReads(); }); }
  });
  const readAlone = (r) => invokeRaw('fs_read', { token: r.token }).then(unframe).then(r.ok, r.no);
  // those the shell left for a call of their own, by the folder they are in: so many of one folder at a time,
  // and a folder whose drive never answers holds up its own alone
  const ALONE = 32;
  const alone = new Map(); // folder -> { out, waiting }
  const sendAlone = (folder) => {
    const a = alone.get(folder);
    while (a.waiting.length && a.out < ALONE) {
      a.out++;
      void readAlone(a.waiting.shift()).then(() => { a.out--; sendAlone(folder); });
    }
    if (!a.out) alone.delete(folder);
  };
  const readMany = async (some) => {
    let head, body;
    try {
      ({ head, body } = unframe(await invokeRaw('fs_read_many', { tokens: some.map(r => r.token) })));
      // the rows carry no names: with one missing, those behind it would be another file's
      if (!Array.isArray(head) || head.length !== some.length) throw new Error('the answer does not match what was asked');
    } catch (e) { for (const r of some) r.no(e); return; }
    let at = 0;
    const slow = new Set();
    some.forEach((r, i) => {
      const row = head[i];
      if (row.later) waiting.push(r); // behind those not asked for yet
      else if (row.slow !== undefined) { // not counted among those out: the others go on without it
        if (!alone.has(row.slow)) alone.set(row.slow, { out: 0, waiting: [] });
        alone.get(row.slow).waiting.push(r);
        slow.add(row.slow);
      }
      else if (row.error) r.no(row.error);
      else { r.ok({ head: row, body: body.subarray(at, at + row.size) }); at += row.size; }
    });
    for (const folder of slow) sendAlone(folder);
  };
  const sendReads = () => {
    while (waiting.length && (out < CALLS || ONE_BY_ONE)) {
      const some = waiting.splice(0, ONE_BY_ONE ? 1 : MANY);
      out++;
      // one that a drive holds up gives its place away after a second, as the shell does for those it reads together
      const over = some.length === 1 ? Promise.race([readAlone(some[0]), new Promise((r) => setTimeout(r, 1000))]) : readMany(some);
      const free = () => { out--; sendReads(); };
      over.then(free, free);
    }
  };

  class FileHandle extends Handle {
    constructor(token, name) { super(token, name, 'file'); }
    async getFile() {
      const token = tokens.get(this);
      try {
        const { head, body } = await readFile(token);
        return new File([body], head.name, { lastModified: head.lastModified, type: mimeOf(head.name) });
      } catch (e) {
        if (e && e.name === 'NotReadableError') {
          const st = await invokeRaw('fs_stat', { token }).catch(() => null);
          if (st) return new UnreadableFile(st, e);
        }
        throw toError(e);
      }
    }
    async createWritable(opts = {}) {
      const token = tokens.get(this);
      const keep = !!(opts && opts.keepExistingData);
      let size = 0;
      if (keep) { const st = await call('fs_stat', { token }).catch(() => null); size = st ? st.size : 0; }
      let id;
      try { id = await call('fs_write_open', { token, keepExisting: keep }); } catch (e) { outcome(token, false); throw e; }
      return new Writable(id, token, size);
    }
  }

  const toBytes = async (data) => {
    if (typeof data === 'string') return new TextEncoder().encode(data);
    if (data instanceof Blob) return new Uint8Array(await data.arrayBuffer());
    if (data instanceof ArrayBuffer) return new Uint8Array(data);
    if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    throw new TypeError("Failed to execute 'write' on 'FileSystemWritableFileStream': Invalid params passed.");
  };
  const checkPos = (n) => { if (typeof n !== 'number' || !Number.isFinite(n) || n < 0 || !Number.isInteger(n)) throw new TypeError("Failed to execute 'write' on 'FileSystemWritableFileStream': Invalid position."); return n; };

  /** A write staged natively, committed whole at close (§8 "Staged writes"). */
  class Writable extends WritableStream {
    constructor(id, token, size) {
      const st = { pos: 0, size };
      super({
        write: async (chunk) => {
          try {
            if (chunk && typeof chunk === 'object' && !(chunk instanceof Blob) && !(chunk instanceof ArrayBuffer) && !ArrayBuffer.isView(chunk) && 'type' in chunk) {
              if (chunk.type === 'seek') { st.pos = checkPos(chunk.position); return; }
              if (chunk.type === 'truncate') {
                const s = checkPos(chunk.size);
                await call('fs_truncate', { writer: id, size: s });
                st.size = s; if (st.pos > s) st.pos = s;
                return;
              }
              if (chunk.type === 'write') {
                if (chunk.position !== undefined && chunk.position !== null) st.pos = checkPos(chunk.position);
                await writeAt(await toBytes(chunk.data));
                return;
              }
              throw new TypeError("Failed to execute 'write' on 'FileSystemWritableFileStream': Invalid params passed.");
            }
            await writeAt(await toBytes(chunk));
          } catch (e) {
            // a failed write errors the stream, and the stream calls no abort: the staging goes here, the old file stays whole
            outcome(token, false);
            await call('fs_write_abort', { writer: id }).catch(() => {});
            throw e;
          }
        },
        close: async () => {
          try { await call('fs_write_close', { writer: id }); outcome(token, true); } catch (e) { outcome(token, false); throw e; }
        },
        abort: async () => { await call('fs_write_abort', { writer: id }).catch(() => {}); },
      });
      const writeAt = async (bytes) => {
        if (bytes.byteLength > 0) {
          const copy = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength ? bytes : bytes.slice();
          await call('fs_write', copy, { headers: { 'x-writer': encodeURIComponent(id), 'x-position': encodeURIComponent(String(st.pos)) } });
        }
        st.pos += bytes.byteLength;
        if (st.pos > st.size) st.size = st.pos;
      };
    }
    async write(data) { const w = this.getWriter(); try { return await w.write(data); } finally { w.releaseLock(); } }
    async seek(position) { return this.write({ type: 'seek', position }); }
    async truncate(size) { return this.write({ type: 'truncate', size }); }
  }

  const define = (name, fn) => Object.defineProperty(window, name, { value: fn, writable: true, configurable: true, enumerable: false });
  define('showDirectoryPicker', async function showDirectoryPicker(opts = {}) {
    const startIn = opts && typeof opts.startIn === 'string' ? opts.startIn : undefined;
    const startInToken = opts && opts.startIn && typeof opts.startIn === 'object' ? tokenOf(opts.startIn) : undefined;
    const d = await call('pick_folder', { startIn, startInToken });
    return new DirectoryHandle(d.token, d.name);
  });
  define('showSaveFilePicker', async function showSaveFilePicker(opts = {}) {
    const t = opts && Array.isArray(opts.types) && opts.types[0];
    const exts = t && t.accept ? Object.values(t.accept).flat().map(String).join(',') : undefined;
    const d = await call('pick_save_file', { suggestedName: opts && opts.suggestedName ? String(opts.suggestedName) : undefined, filterName: t && t.description ? String(t.description) : undefined, filterExts: exts });
    return new FileHandle(d.token, d.name);
  });

  // ---- window.__owShell ----
  let leaveFlush = null;
  let saving = { n: 0, state: 'done' };
  let recorder = null;
  let recording = { n: 0, state: 'unknown' };
  const shell = {
    isAdapterHandle: (h) => tokens.has(h),
    vault: {
      /** S1: a token the shell minted from the handle, kept in its data folder before this resolves. */
      async keep(handle) {
        const t = tokenOf(handle);
        if (!t) throw new TypeError('not a handle of this app');
        return call('vault_keep', { token: t });
      },
      /** A token the shell does not know answers undefined, never a throw. */
      async rebuild(vt) {
        if (typeof vt !== 'string') return undefined;
        const d = await invokeRaw('vault_load', { token: vt }).catch(() => null);
        return d ? fromDesc(d) : undefined;
      },
      async drop(vt) { if (typeof vt === 'string') await invokeRaw('vault_drop', { token: vt }).catch(() => {}); },
    },
    /** P16: Explorer at a folder the app was given, named by its handle (a token), never a path. */
    async showFolder(handle) {
      const t = tokenOf(handle);
      if (!t || handle.kind !== 'directory') throw new TypeError('not a folder of this app');
      return call('reveal_folder', { token: t });
    },
    /**
     * P12: Sign in with OnlyWorlds through a loopback return. The shell listens on 127.0.0.1 at a
     * port it picks now, opens the person's own browser at keel's sign-in page, and hands the page
     * each answer on the callback path; the page checks its state and says whether it takes it.
     */
    signIn: Object.freeze({
      listen: () => call('signin_listen', {}),
      open: (session, url) => call('signin_open', { session: String(session), url: String(url) }),
      next: (session) => call('signin_next', { session: String(session) }),
      reply: (session, accepted) => call('signin_reply', { session: String(session), accepted: accepted === true }),
      cancel: (session) => call('signin_cancel', { session: String(session) }),
    }),
    /** S4: the shell build hands flushBeforeLeavingWorld over; the gate waits for it. */
    setLeaveFlush(fn) { if (typeof fn === 'function') leaveFlush = fn; },
    /** Atlas's door for a battle's record: given the open world's entry id and the record's text, it promises a state. */
    setRecord(fn) { if (typeof fn === 'function') recorder = fn; },
    /** §8: a write that failed while the watch ran means the work was not written. */
    watchWrites() {
      const m = new Map();
      watches.add(m);
      return { failed: () => [...m.values()].some(v => v === false), stop: () => { watches.delete(m); } };
    },
    /**
     * A press on a tool's tab: what waits is saved now, by the same flush, and nothing else of the
     * gate: the app is not leaving. Asked again and again with the press's number `n`: the first
     * asking starts the flush, each says how it stands (`waiting`, then `done` or `failed`).
     */
    __saveWaiting(n) {
      if (saving.n !== n) {
        const mine = { n, state: leaveFlush ? 'waiting' : 'done' };
        saving = mine;
        if (leaveFlush) Promise.resolve().then(() => leaveFlush()).then((r) => { mine.state = r === false ? 'failed' : 'done'; }, () => { mine.state = 'failed'; });
      }
      return saving.state;
    },
    /**
     * A battle's record out of Tangle's tab, the shell's `n`th: sent once, handed on to Atlas, and its answer then asked
     * for by that number, as often as it takes: `waiting`, then Atlas's state. `unknown`: this page never had it, or
     * was loaded again since.
     */
    __record(n, world, text) {
      if (recording.n === n) return;
      const mine = { n, state: recorder ? 'waiting' : 'failed' };
      recording = mine;
      if (recorder) Promise.resolve().then(() => recorder(world, text)).then((s) => { mine.state = String(s); }, () => { mine.state = 'failed'; });
    },
    __recorded: (n) => (recording.n === n ? recording.state : 'unknown'),
    async __gate(purpose, gen) {
      const began = Date.now();
      let ok = true;
      try {
        if (leaveFlush) {
          const r = await Promise.race([Promise.resolve().then(() => leaveFlush()), new Promise(res => setTimeout(() => res('timeout'), 10000))]);
          ok = r !== false && r !== 'timeout';
        }
      } catch (_) { ok = false; }
      // Atlas asks "Leave site?" while a world is still landing (land-behind.ts): its own handler says so,
      // for a close and for an update alike (SHOULD-2: an update's gate is the same gate). A world moving
      // into its folder (core/move-hold.ts) sets the event's `owMoving` instead, a promise that settles
      // once no move is left before its commit, and prevents nothing: a move beside a landing (another
      // world still being saved inside the app) is "moving-landing".
      let settles = null;
      const ask = () => {
        const ev = new Event('beforeunload', { cancelable: true });
        window.dispatchEvent(ev);
        settles = ev.owMoving && typeof ev.owMoving.then === 'function' ? ev.owMoving : null;
        if (ev.owMoving) return ev.defaultPrevented ? 'moving-landing' : 'moving';
        return ev.defaultPrevented ? 'landing' : 'saved';
      };
      let said = ok ? ask() : 'failed';
      // A move often commits within seconds: waited for up to 5 s, and asked again once it settles,
      // never past 10 s from the gate's start (the shell's ceiling, 11.5 s, asks the lost-changes
      // question). One timer for the whole wait, not a chain of short ones, which a hidden window's
      // timer throttling could stretch.
      const until = Math.min(Date.now() + 5000, began + 10000);
      while ((said === 'moving' || said === 'moving-landing') && Date.now() < until) {
        const left = until - Date.now();
        await Promise.race([
          settles ? settles.then(() => {}, () => {}) : new Promise(res => setTimeout(res, Math.min(left, 250))),
          new Promise(res => setTimeout(res, left)),
        ]);
        said = ask();
      }
      invokeRaw('shell_leave', { outcome: said, gen: Number(gen) || 0 }).catch(() => {});
      return said;
    },
  };
  /*__OW_TEST__*/
  Object.defineProperty(window, '__owShell', { value: Object.freeze(shell), writable: false, configurable: false, enumerable: false });
})();
