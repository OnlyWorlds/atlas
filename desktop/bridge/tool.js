/*
 * The shell's own script in a tool's view, before the tool's code runs, on the tool's own origin and
 * in its main frame only:
 * - window.owHost, the one thing the tool sees of the app: `world()` answers the folder world Atlas
 *   has open (`unlisted`: the folders of it that are there and could not be listed, when there are any),
 *   `onLook(cb)` calls back when another answer would be given now, and `onTab(cb)` when its tab goes off
 *   (`false`) or is on again (`true`). A tool with no owHost
 *   is the web tool it was. The mapper's has one thing more, `picture(world, id)`: the picture that a
 *   Map keeps in the folder. And Tangle's has another, `record(world, record)`: one battle, which Atlas writes
 *   into the folder. In any other tool there is no such name;
 * - F6, which goes to the app's page, and the focus it gives back here.
 * The two commands behind `world` and `onLook` take no argument, so a tool can name no folder and no
 * world. The mapper's one names a world it was given and a Map's id, and never a file; Tangle's, a world it
 * was given and what is to be written.
 */
(() => {
  'use strict';
  // the tool's own origin, written here by the shell
  if (location.origin !== '__OW_TOOL_ORIGIN__' || window.top !== window) return;
  const internals = window.__TAURI_INTERNALS__;
  if (!internals || typeof internals.invoke !== 'function') return;
  const invoke = internals.invoke.bind(internals);

  // ---- F6 out, and back to where focus was (as observe.js in Atlas's view) ----
  let lastFocus = null;
  document.addEventListener('focusin', (e) => { lastFocus = e.target; }, true);
  window.addEventListener('keydown', (e) => {
    if (e.key === 'F6' && !e.ctrlKey && !e.altKey && !e.metaKey) {
      e.preventDefault();
      e.stopImmediatePropagation();
      invoke('tool_focus_out').catch(() => {});
    }
  }, true);

  // ---- the open world ----
  const keyOf = (a) => JSON.stringify([a.state, a.world ?? null, a.stamp ?? null]);
  /** Whether every file came with its bytes and every folder could be listed. A file let go again leaves the stamp
   *  as it was, so an answer with one missing is read again at the next look, until it was read three times and the first of them is
   *  a minute old: a file held for a while comes in, and one that can never be read does not make every look
   *  read the whole world for ever. */
  const whole = (a) => !a.unlisted?.length && (!a.files || a.files.every((f) => f.bytes));
  const READINGS = 3;
  const HELD_MS = 60_000;
  /** The readings one after another that ended with this stamp and a file missing, and when the first did. */
  let short = { key: null, n: 0, since: 0 };
  const settles = (a) => {
    const key = keyOf(a);
    if (whole(a)) { short = { key: null, n: 0, since: 0 }; return key; }
    short = short.key === key ? { ...short, n: short.n + 1 } : { key, n: 1, since: Date.now() };
    return short.n >= READINGS && Date.now() - short.since >= HELD_MS ? key : null;
  };
  /** An answer with something missing is looked at again by itself, these long after it: a file let go, or a folder that
   *  can be listed again, comes in with no press and no write of Atlas's. The last is past the minute above, and so ends it. */
  const LOOK_AFTER = [2_000, 8_000, HELD_MS + 1_000];
  /** The answer being looked at again: once each, so that nothing which stays held keeps the disk busy. */
  let missing = { key: null, timer: 0 };
  /** Whether this tool's tab is on, by the shell's word: its timers go on in a hidden view, once a second, and would
   *  go on reading. (`visibilityState` says it too, but never while a debugging port is open.) */
  let on = true;
  const lookLater = (a) => {
    const key = a.state === 'unreadable' || !whole(a) ? keyOf(a) : null;
    if (key !== null && key === missing.key) return;
    clearTimeout(missing.timer);
    const mine = missing = { key, timer: 0 };
    if (key === null || !on) return;
    const wait = (n) => {
      mine.timer = setTimeout(() => {
        if (n + 1 < LOOK_AFTER.length) wait(n + 1);
        void look();
      }, LOOK_AFTER[n] - (LOOK_AFTER[n - 1] ?? 0));
    };
    wait(0);
  };
  /** The last answer the tool was given that stands, as `tool_stamp` would name it; null when it has none. */
  let given = null;
  let asking = null;

  /** An answer's header, and where the bytes after it begin. */
  const opened = (buf) => {
    const n = new DataView(buf).getUint32(0, true);
    return { said: JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, n))), body: 4 + n };
  };
  /** The header as it came, `unlisted` with it, then each file's own bytes; a file another program holds has none. */
  const unpack = (buf) => {
    const { said: { files, ...head }, body } = opened(buf);
    if (!files) return head;
    return { ...head, files: files.map((f) => ({ path: f.path, bytes: f.unreadable ? null : new Uint8Array(buf.slice(body + f.offset, body + f.offset + f.len)) })) };
  };
  const world = () => {
    const mine = invoke('tool_world').then(unpack).then(
      (a) => { if (asking === mine) { given = settles(a); lookLater(a); } return a; },
      (e) => { if (asking === mine) given = null; throw e; },
    );
    asking = mine;
    return mine;
  };

  // ---- a Map's picture out of the folder, for the mapper alone ----
  // `yes` or `no`, written here by the shell, which refuses the command to every other tool all the same
  const PICTURES = '__OW_TOOL_PICTURES__' === 'yes';
  /** `world` as `world()` gave it: `{ state: 'ok', type, w, h, bytes }`, or a state alone: `none`, `gone`, `refused`. */
  const picture = (world, id) => invoke('tool_picture', { world, id }).then((buf) => {
    const { said, body } = opened(buf);
    return said.state === 'ok' ? { ...said, bytes: new Uint8Array(buf.slice(body)) } : said;
  });

  // ---- a battle's record into the folder, for Tangle alone ----
  // written here by the shell, which refuses this command too to every other tool
  const RECORDS = '__OW_TOOL_RECORDS__' === 'yes';
  /** `world` as `world()` gave it, `what` as `{ object, event, narrative }`, `object` null for a day with no turning point: a promise of `{ state }`, never rejected.
   *  It goes as one text, so the shell can weigh it before anything of it is read. */
  const record = async (world, what) => {
    let text;
    try { text = JSON.stringify(what); } catch (_) { /* a circle: no record */ }
    if (typeof world !== 'string' || typeof text !== 'string') return { state: 'refused' };
    try { return await invoke('tool_record', { world, record: text }); } catch (_) { return { state: 'failed' }; }
  };

  // ---- its own tab ----
  let onTab = null;
  /** The shell's last word, and the last that `onTab` was given. A page begins with its tab on, and is told only of
   *  another word than the one it has: `false` at the press on another tab and before the app ends, `true` once its view has
   *  drawn again. Not `on` above, which is about looking: that ends when the view is hidden, up to a second later. */
  let tab = true;
  let told = true;
  const tellTab = () => {
    if (!onTab || told === tab) return;
    told = tab;
    // the shell waits for this to come back: a fault of the tool's own is the tool's, and is said in its console
    try { onTab(tab); } catch (e) { reportError(e); }
  };

  let onLook = null;
  let looking = false;
  let again = false;
  /** Asked by the shell, or by `lookLater`: the stamp is read, and the tool is called back only when it is another one. */
  const look = async () => {
    if (!onLook) return; // the tool has not started: it asks for the world itself
    if (looking) { again = true; return; }
    looking = true;
    try {
      do {
        again = false;
        // an answer on its way may already be the newest
        for (let a = null; a !== asking;) { a = asking; await Promise.resolve(a).catch(() => {}); }
        const s = await invoke('tool_stamp').catch(() => null);
        if (s && keyOf(s) !== given) onLook();
      } while (again);
    } finally { looking = false; }
  };

  const define = (name, value) => Object.defineProperty(window, name, { value, writable: false, configurable: false, enumerable: false });
  define('owHost', Object.freeze({
    world,
    onLook(cb) { if (typeof cb === 'function') onLook = cb; },
    // one given while the tab is off hears so, once the script that gave it is done
    onTab(cb) { if (typeof cb === 'function' && cb !== onTab) { onTab = cb; told = true; queueMicrotask(tellTab); } },
    ...(PICTURES ? { picture } : {}),
    ...(RECORDS ? { record } : {}),
  }));
  define('__owToolTab', (on) => { tab = on; tellTab(); });
  define('__owToolLook', () => { on = true; void look(); });
  // the tab's next press looks, and begins the looking again anew
  define('__owToolOff', () => { on = false; clearTimeout(missing.timer); missing = { key: null, timer: 0 }; });
  define('__owFocusBack', () => {
    const el = lastFocus && lastFocus.isConnected ? lastFocus : document.querySelector('button, a[href], input, [tabindex]:not([tabindex="-1"])');
    // the page stays where it stands: a press on the tab gives it the keyboard, and is no wish to see that button
    if (el && typeof el.focus === 'function') el.focus({ preventScroll: true });
  });
})();
