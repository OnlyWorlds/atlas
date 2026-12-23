/*
 * The app's page (job 2): the bar, the row above Atlas, the panel and the status strip, drawn from
 * what the shell gives it (§8.3). It listens first, then asks for the state (§2k); every press is
 * drawn taken at once and the page goes on answering while the work behind it runs.
 */

import './style.css';
import { call, errorOf, listen } from './shell';
import { Store } from './store';
import { patch, patchKids, h } from './vdom';
import { announcements, bar, newUi, panel, rowAbove, rowsOf, strip, tabOn, titleOf, topOf, windowList, windowOf, worldSide, MAX_DRAWN, type Filter } from './view';
import { SAY } from './words';
import type { Line, PanelEvent, PanelState } from './types';

const store = new Store();
const ui = newUi();

const $ = (id: string) => document.getElementById(id)!;
const elBar = $('bar');
const elRow = $('row');
const elWorld = $('world');
const elTop = $('ptop');
const elScroll = $('pscroll');
const elStrip = $('strip');
const elLive = $('live');

// ---- layout from the shell's numbers (§2b): the page never works the split out again ----

function layout() {
  const r = store.state?.rect;
  if (!r || !r.scale) return;
  const sc = r.scale;
  const root = document.documentElement.style;
  root.setProperty('--world-w', `${r.width / sc}px`);
  root.setProperty('--atlas-top', `${r.y / sc}px`);
  root.setProperty('--strip-top', `${(r.y + r.height) / sc}px`);
  root.setProperty('--panel-w', `${r.panel_width / sc}px`);
}

// ---- drawing ----

let drawQueued = false;
/**
 * While a press is down under the pointer, nothing is redrawn: a line or a question arriving then
 * would move the press from under the pointer, and it would not land (§2k; gate 1, B-M2, B-M3). The
 * page draws what came as soon as the pointer comes up, after the press's own click.
 */
let pressDown = false;
let drawHeld = false;
let pressTimer: ReturnType<typeof setTimeout> | null = null;
function pressUp() {
  if (!pressDown) return;
  pressDown = false;
  if (pressTimer) clearTimeout(pressTimer);
  pressTimer = null;
  if (drawHeld) {
    drawHeld = false;
    setTimeout(draw, 0);
  }
}
document.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || !(e.target as HTMLElement).closest?.('[data-a]')) return;
  pressDown = true;
  // a pointer that never comes up (it left the window) holds nothing for long
  if (pressTimer) clearTimeout(pressTimer);
  pressTimer = setTimeout(pressUp, 5000);
}, true);
document.addEventListener('pointerup', pressUp, true);
document.addEventListener('pointercancel', pressUp, true);
window.addEventListener('blur', pressUp);

/**
 * At most one draw each 16 ms, however fast the news comes: each message is folded into the store at
 * once, and the drawing follows. A draw costs tens of milliseconds with thousands of lines read, so a
 * draw for each message (a resize's state, a read's events) fell behind a drag for good (gate 1, A-M1).
 */
const DRAW_EVERY_MS = 16;
let lastDraw = -Infinity;
function draw() {
  if (pressDown) {
    drawHeld = true;
    return;
  }
  if (drawQueued) return;
  drawQueued = true;
  setTimeout(() => {
    drawQueued = false;
    if (pressDown) {
      drawHeld = true;
      return;
    }
    drawNow();
  }, Math.max(0, DRAW_EVERY_MS - (performance.now() - lastDraw)));
}
// a page whose timers slowed while it was not shown (a minimized window) draws at once when it is
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && !pressDown) drawNow();
});

function anchor(): { key: string; top: number } | null {
  const box = elScroll.getBoundingClientRect();
  const items = elScroll.querySelectorAll<HTMLElement>('[data-n]');
  for (const el of items) {
    const r = el.getBoundingClientRect();
    if (r.bottom > box.top + 1) return { key: el.getAttribute('data-n')! + (el.classList.contains('stand') ? 's' : ''), top: r.top - box.top };
  }
  return null;
}
function findAnchor(key: string): HTMLElement | null {
  const stand = key.endsWith('s');
  const n = stand ? key.slice(0, -1) : key;
  for (const el of elScroll.querySelectorAll<HTMLElement>(`[data-n="${CSS.escape(n)}"]`)) {
    if (el.classList.contains('stand') === stand) return el;
  }
  return null;
}

/**
 * The scroll the page itself added to the panel when the pinned top grew (B-M3), so nothing under the
 * pointer moved. It is not the person's: it never freezes the record or counts `<n> new` (gate 2,
 * B2-N3). The person's own place is the scroll less this.
 */
let pageScroll = 0;
function ownScroll(): number {
  return Math.max(0, elScroll.scrollTop - pageScroll);
}

function drawNow() {
  lastDraw = performance.now();
  layout();
  const focused = document.activeElement as HTMLElement | null;
  const focusKey = focused && focused !== document.body ? pressId(focused) : null;
  const scrolledAway = ownScroll() > 2;
  const topBefore = elTop.offsetHeight;
  const a = scrolledAway ? anchor() : null;
  patchKids(elBar, bar(store));
  const name = elBar.querySelector('.wn.fit');
  patchKids(elRow, rowAbove(store, ui));
  patchKids(elWorld, worldSide(store));
  const p = panel(store, ui);
  // a system with no service draws no panel (Atlas has its width, the shell's numbers)
  $('panel').hidden = store.state?.service.look === 'no_service';
  patchKids(elTop, p.top);
  patchKids(elScroll, p.body);
  ui.stripHidden = 0;
  patchKids(elStrip, strip(store, ui));
  fitStrip();
  document.title = titleOf(store);
  void name;
  // the reading place holds (§2k): the line that was at the top of the view stays where it was
  if (a) {
    const el = findAnchor(a.key);
    if (el) {
      const now = el.getBoundingClientRect().top - elScroll.getBoundingClientRect().top;
      if (Math.abs(now - a.top) > 0.5) elScroll.scrollTop += now - a.top;
    }
  }
  sizeQuestions();
  // the pinned top grew (a question came) or shrank: the scroll takes the difference where it can, so
  // nothing drawn under the pointer moves (§2k; gate 1, B-M3). Where it cannot, a press that is down
  // holds the draw until it comes up (`draw`).
  const grew = elTop.offsetHeight - topBefore;
  if (grew !== 0 && topBefore > 0) {
    const was = elScroll.scrollTop;
    elScroll.scrollTop += grew;
    pageScroll = Math.max(0, pageScroll + (elScroll.scrollTop - was));
  }
  stampQuestions();
  keepFocus(focused, focusKey);
  announce();
}

/** §2i: the rows that fit, then `+<n>`. */
function fitStrip() {
  let hidden = 0;
  const rows = rowsOf(store).length;
  while (elStrip.scrollWidth > elStrip.clientWidth + 1 && hidden < rows) {
    hidden++;
    ui.stripHidden = hidden;
    patchKids(elStrip, strip(store, ui));
  }
}

/** §2g: the questions scroll inside their own area once the pinned part would pass half the panel. */
function sizeQuestions() {
  const q = document.getElementById('pinq');
  if (!q) return;
  const panelH = $('panel').clientHeight;
  const headH = elTop.offsetHeight - q.offsetHeight;
  const first = q.firstElementChild as HTMLElement | null;
  const firstH = first ? first.offsetHeight + 16 : 0;
  q.style.maxHeight = `${Math.max(firstH, panelH / 2 - headH)}px`;
}

function stampQuestions() {
  const now = performance.now();
  const seen = new Set<string>();
  for (const el of document.querySelectorAll<HTMLElement>('[data-q]')) {
    const id = el.getAttribute('data-q')!;
    seen.add(id);
    if (!ui.drawnAt.has(id)) ui.drawnAt.set(id, now);
  }
  for (const id of [...ui.drawnAt.keys()]) if (!seen.has(id)) ui.drawnAt.delete(id);
}

// ---- focus (§2k): it stays where it was; when its press goes, the next press in order, else the head ----

function pressId(el: HTMLElement): string | null {
  const a = el.getAttribute('data-a');
  if (!a) return null;
  return a + '|' + (el.getAttribute('data-v') ?? '');
}
let lastFocusOrder: HTMLElement[] = [];
function presses(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>('button, [tabindex="0"]')].filter((b) => !b.hasAttribute('disabled'));
}
function keepFocus(was: HTMLElement | null, key: string | null) {
  if (!was || was === document.body) {
    lastFocusOrder = presses();
    return;
  }
  if (was.isConnected) {
    lastFocusOrder = presses();
    return;
  }
  // the press that held focus went: the next in the order it had, else the panel's head
  const same = key ? presses().find((b) => pressId(b) === key) : null;
  if (same) {
    same.focus();
  } else {
    const i = lastFocusOrder.indexOf(was);
    let next: HTMLElement | null = null;
    for (let j = i + 1; j < lastFocusOrder.length && i >= 0; j++) {
      if (lastFocusOrder[j].isConnected) { next = lastFocusOrder[j]; break; }
    }
    (next ?? ($('svc') as HTMLElement | null) ?? document.body).focus();
  }
  lastFocusOrder = presses();
}

// ---- announcements (§2k): a question and a problem, once each in a run of the service ----

const announced = new Set<string>();
let announcedRun: string | null = null;
function announce() {
  if (store.run !== announcedRun) {
    announcedRun = store.run;
    announced.clear();
  }
  for (const a of announcements(store)) {
    if (announced.has(a.id)) continue;
    announced.add(a.id);
    const p = document.createElement('p');
    p.textContent = a.text;
    elLive.appendChild(p);
    setTimeout(() => p.remove(), 10_000);
  }
}

// ---- the record: read the newest 200, older ones as the person scrolls (§2g) ----

let reading = false;
/**
 * A read asked while one is in flight: run when it ends (B-S2). A read of the newest lines wins over a
 * gap's, and a gap's over an older one.
 */
type ReadKind = 'fresh' | 'gap' | 'older';
const RANK: Record<ReadKind, number> = { older: 0, gap: 1, fresh: 2 };
let readAgain: ReadKind | null = null;
/**
 * A gap read that failed is tried again at the next 5 s look, not only at the next subscription:
 * its floor stays until a read reaches it (gate 3, G3-N3).
 */
const GAP_RETRY_MS = 5000;
let gapRetry: ReturnType<typeof setTimeout> | null = null;
async function readRecord(kind: ReadKind) {
  if (reading) {
    if (readAgain === null || RANK[kind] > RANK[readAgain]) readAgain = kind;
    return;
  }
  const st = store.state;
  const wid = store.openWorldId();
  if (!st?.door || !wid) return;
  const older = kind === 'older';
  if (older && (!store.more || store.oldest === null || store.recordWorld !== wid)) return;
  if (kind === 'gap' && store.gapFloor === null) kind = 'fresh';
  reading = true;
  const run = st.door.started;
  let failed = false;
  try {
    if (kind === 'gap') {
      // a subscription made again, or a world come back in the same run: the newest lines, then older,
      // down to the gap's floor, so no hole is left and a read left not yet is completed (gate 2,
      // B2-M1; gate 3, G3-S1)
      const seq = store.gapSeq;
      const floor = store.gapFloor!;
      let before: number | null = null;
      for (;;) {
        const args: Record<string, unknown> = { world: wid, limit: 200 };
        if (before !== null) args.before = before;
        const r = await call<{ started: string; lines: Line[]; more: boolean }>('panel_record', args);
        if (r.started !== store.run || run !== store.run) return;
        if (store.takeGap(wid, r.lines, r.more, floor)) break;
        before = Math.min(...r.lines.map((l) => l.n));
      }
      if (store.gapSeq === seq) store.gapFloor = null;
    } else {
      const args: Record<string, unknown> = { world: wid, limit: 200 };
      if (older) args.before = store.oldest;
      const r = await call<{ started: string; lines: Line[]; more: boolean }>('panel_record', args);
      // an answer from another run, or for a world no longer the open one, is dropped (§2k)
      if (r.started !== store.run || run !== store.run) return;
      store.takeRecord(wid, r.lines, r.more, older);
    }
    if (!older) {
      const p = await call<{ started: string; problems: Line[] }>('panel_problems', { world: wid });
      if (p.started === store.run) store.takeProblems(wid, p.problems);
    }
  } catch {
    // the next state reads it again; a gap's read, which no state may ask again, in 5 s (G3-N3)
    failed = kind === 'gap';
  } finally {
    reading = false;
    if (readAgain !== null) {
      const o = readAgain;
      readAgain = null;
      void readRecord(o);
    } else if (failed && store.gapFloor !== null) {
      if (gapRetry) clearTimeout(gapRetry);
      gapRetry = setTimeout(() => {
        gapRetry = null;
        if (store.gapFloor !== null) void readRecord('gap');
      }, GAP_RETRY_MS);
    }
  }
}
store.onReread = (kind) => {
  ui.heads.clear();
  void readRecord(kind);
};

/** A sentence under the head: it stays until the next press or the next state whose look differs (B-N9). */
function sayHead(text: string) {
  ui.headSaid = text;
  ui.headSaidLook = store.state?.service.look ?? null;
}

let lastOpen: string | null = null;
store.onChange = () => {
  if (ui.headSaid && (store.state?.service.look ?? null) !== ui.headSaidLook) ui.headSaid = null;
  // a world switched in Atlas: no row and no line of the old one's own is left (W6). Keyed on Atlas's
  // entry alone: the world's id gone and back (a subscription made again) takes nothing (B-M5)
  const now = store.state?.open?.entry ?? '';
  if (now !== lastOpen) {
    lastOpen = now;
    ui.who = null;
    ui.openRows.clear();
    ui.winTop = null;
    ui.newN = 0;
    elScroll.scrollTop = 0;
    pageScroll = 0;
  }
  if (store.state?.service.look !== 'missing' && ui.cc.out?.kind === 'missing') ui.cc.out = null;
  noteNew();
  draw();
};

/** The person scrolled: near the end of the drawn lines, draw further (and read older lines). */
elScroll.addEventListener('scroll', () => {
  // the person scrolled up into the page's own scroll: from there on, it is theirs
  if (elScroll.scrollTop < pageScroll) pageScroll = elScroll.scrollTop;
  const list = windowList(store, ui);
  const atTop = ownScroll() <= 2;
  if (atTop) {
    if (ui.winTop !== null || ui.newN) {
      ui.winTop = null;
      ui.newN = 0;
      draw();
    }
    return;
  }
  // scrolled away from the record's first line: the window holds where it is
  if (ui.winTop === null && list.length) ui.winTop = topOf(list[0]);
  const nearEnd = elScroll.scrollTop + elScroll.clientHeight > elScroll.scrollHeight - 400;
  const nearStart = elScroll.scrollTop < 400;
  const { from, to } = windowOf(list, ui);
  if (nearEnd) {
    if (to < list.length) {
      const step = Math.min(MAX_DRAWN / 2, list.length - to);
      ui.winTop = topOf(list[from + step]);
      draw();
    } else if (store.more) void readRecord('older');
  } else if (nearStart && from > 0) {
    const back = Math.max(0, from - MAX_DRAWN / 2);
    ui.winTop = topOf(list[back]);
    draw();
  }
}, { passive: true });

// ---- the shell's news ----

let newestSeen = 0;
function noteNew() {
  // lines arriving while the person reads below the record's first line: `<n> new`, counting only
  // the lines the chosen filter and the narrowing show (gate 1, B-N6)
  const wid = store.openWorldId();
  const shows = (l: Line) => (ui.filter === 'all' || (ui.filter === 'read' ? l.kind === 'read' : ui.filter === 'change' ? l.kind === 'change' : l.kind === 'problem'))
    && (!ui.who || ((l.kind === 'read' || l.kind === 'connection') && l.attachment === ui.who));
  let newest = 0;
  for (const l of store.lines.values()) if ((l.world === null || l.world === wid) && l.n > newest) newest = l.n;
  if (ui.winTop !== null && newest > newestSeen) {
    let n = 0;
    for (const l of store.lines.values()) if ((l.world === null || l.world === wid) && l.n > newestSeen && shows(l)) n++;
    ui.newN += n;
  }
  newestSeen = Math.max(newestSeen, newest);
}

async function boot() {
  // listen first, then ask for the state (§2k)
  await listen('panel:state', (p) => {
    const s = p as PanelState;
    const runBefore = store.run;
    if (store.takeState(s)) {
      // a new run: its line numbers begin again, so nothing opened by number stays open (gate 1, B-N1)
      if (store.run !== runBefore) { newestSeen = 0; ui.heads.clear(); ui.openLines.clear(); ui.probSaid.clear(); }
      const look = s.service.look;
      if (look !== 'starting' && !pendingStart) ui.starting = false;
    }
  });
  await listen('panel:event', (p) => {
    const e = p as PanelEvent;
    const before = store.door?.attachments.length ?? 0;
    if (store.takeEvent(e)) {
      const ev = e.event;
      if (ev.kind === 'record' && (ev.line as Line).kind === 'problem') void refreshProblems();
      // the Connect card closes by itself when a new attachment arrives (§2g)
      if (ev.kind === 'attachment' && ev.attachment && (store.door?.attachments.length ?? 0) > before) ui.cc.open = false;
      if (ev.kind === 'service') ui.stopAsk = false;
    }
  });
  try {
    const s = await call<PanelState>('panel_state');
    store.takeState(s);
  } catch {
    /* the shell sends a state */
  }
}

async function refreshProblems() {
  const wid = store.openWorldId();
  if (!wid) return;
  try {
    const p = await call<{ started: string; problems: Line[] }>('panel_problems', { world: wid });
    if (p.started === store.run) store.takeProblems(wid, p.problems);
  } catch { /* */ }
}

// ---- presses ----

let pendingStart = false;

/**
 * A press just taken is drawn busy at once (§2k, inside 200 ms). Its answer, which may come up to
 * 30 s later, is drawn as any news is: held while another press is down, drawn when the pointer
 * comes up (gate 2, B2-N2).
 */
function busy(id: string, on: boolean) {
  if (on) {
    ui.busy.add(id);
    drawNow();
  } else {
    ui.busy.delete(id);
    draw();
  }
}

async function press<T>(id: string, cmd: string, args: Record<string, unknown>): Promise<T | { error: ReturnType<typeof errorOf> }> {
  busy(id, true);
  try {
    return await call<T>(cmd, args);
  } catch (e) {
    return { error: errorOf(e) };
  } finally {
    busy(id, false);
  }
}
function isErr(x: unknown): x is { error: { code: string; where?: string | string[] | null } } {
  return !!x && typeof x === 'object' && 'error' in (x as object);
}

/** Unknown press codes met, for the report (§2g "Any other error code of a press"). */
const metCodes = new Set<string>();
(window as unknown as { __owMetCodes: Set<string> }).__owMetCodes = metCodes;

/**
 * A press on a tab: drawn on at once, then the shell turns the views. By the keyboard focus stays on the
 * tab; a pointer's press hands it on to the view, where it last was, so the person types on there.
 */
let turns = 0;
async function turnTo(id: string, byPointer: boolean) {
  const mine = ++turns;
  ui.tabPressed = id;
  ui.tabOpened = null;
  ui.tabStop = id;
  drawNow();
  try {
    // presses sent close together may reach the shell in another order: it is told theirs
    await call('panel_tab', { id, page: performance.timeOrigin, turn: mine });
    if (mine === turns && !byPointer && id !== 'atlas') ui.tabOpened = id;
    if (byPointer && mine === turns) await call('panel_focus_atlas', {});
  } catch (e) {
    // what a person needs to know of it is in the shell's state (`lost`)
    metCodes.add('panel_tab:' + errorOf(e).code);
  }
  if (mine !== turns) return;
  ui.tabPressed = null;
  draw();
}

/** The arrows move along the tabs, Home and End to the first and the last; nothing opens until Enter or Space. */
elRow.addEventListener('keydown', (e) => {
  const tab = (e.target as HTMLElement).closest<HTMLElement>('[role="tab"]');
  if (!tab || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
  const all = [...elRow.querySelectorAll<HTMLElement>('[role="tab"]')];
  const i = all.indexOf(tab);
  const to = { ArrowRight: (i + 1) % all.length, ArrowLeft: (i + all.length - 1) % all.length, Home: 0, End: all.length - 1 }[e.key];
  if (to === undefined) return;
  e.preventDefault();
  ui.tabStop = all[to].getAttribute('data-v');
  all[to].focus();
  draw();
});
// the row left: its tab stop is the tab that is on again
elRow.addEventListener('focusout', (e) => {
  if (elRow.contains(e.relatedTarget as Node | null) || !document.hasFocus()) return;
  ui.tabStop = null;
  draw();
});

async function act(a: string, v: string | null, el: HTMLElement, byPointer: boolean) {
  const id = a + '|' + (v ?? '');
  switch (a) {
    case 'tab':
      return turnTo(v!, byPointer);
    case 'stop':
      ui.stopAsk = !ui.stopAsk;
      ui.headSaid = null;
      return draw();
    case 'stopno':
      ui.stopAsk = false;
      return draw();
    case 'stopyes': {
      ui.headSaid = null;
      const r = await press('stopyes|', 'panel_stop', {});
      ui.stopAsk = false;
      if (isErr(r)) {
        if (r.error.code === 'write_failed') sayHead(SAY.stopFailed);
        else metCodes.add('panel_stop:' + r.error.code);
      }
      return draw();
    }
    case 'start': {
      if (ui.starting) return;
      ui.headSaid = null;
      ui.startFrom = store.state?.service.look ?? null;
      ui.starting = true;
      pendingStart = true;
      drawNow();
      let r: unknown;
      try {
        r = await call('panel_start', {});
      } catch (e) {
        r = { error: errorOf(e) };
      }
      pendingStart = false;
      ui.starting = false;
      if (isErr(r)) {
        if (r.error.code === 'write_failed') sayHead(SAY.startFailed);
        else metCodes.add('panel_start:' + r.error.code);
      } else if (r && typeof r === 'object' && 'rev' in (r as object)) {
        // with no door, the new state and the `start` verb's own answer: one that reads stopped counts
        // as write_failed (§2g.1); the look alone says nothing of it, since the door is found after (B-M4)
        const s = r as PanelState & { verb?: string | null };
        store.takeState(s);
        if (s.verb === 'stopped') sayHead(SAY.startFailed);
      }
      return draw();
    }
    case 'allow': case 'always': case 'notnow': {
      const drawn = ui.drawnAt.get(v ?? '') ?? 0;
      if (performance.now() - drawn < 300) return;
      ui.qSaid.delete(v ?? '');
      const answer = a === 'allow' ? 'allow' : a === 'always' ? 'always' : 'not_now';
      const r = await press(id, 'panel_answer', { question: v, answer });
      if (isErr(r)) {
        if (r.error.code === 'write_failed') ui.qSaid.set(v ?? '', SAY.answerFailed);
        else if (r.error.code !== 'unknown_question') metCodes.add('panel_answer:' + r.error.code);
      }
      return draw();
    }
    case 'orow':
      if (ui.openRows.has(v!)) ui.openRows.delete(v!);
      else ui.openRows.add(v!);
      return draw();
    case 'stripRow': {
      ui.openRows.add(v!);
      drawNow();
      document.querySelector(`[data-row="${CSS.escape(v!)}"]`)?.scrollIntoView({ block: 'nearest' });
      return;
    }
    case 'rowsview':
      document.getElementById('rowsview')?.scrollIntoView({ block: 'start' });
      return;
    case 'who':
      ui.who = v ? v : null;
      ui.winTop = null;
      return draw();
    case 'filter':
      ui.filter = v as Filter;
      ui.winTop = null;
      drawNow();
      if (!el.closest('.seg')) document.querySelector('.rec-h')?.scrollIntoView({ block: 'start' });
      return;
    case 'line': {
      const n = Number(v);
      if (ui.openLines.has(n)) ui.openLines.delete(n);
      else ui.openLines.add(n);
      return draw();
    }
    case 'totop':
      ui.winTop = null;
      ui.newN = 0;
      elScroll.scrollTop = 0;
      pageScroll = 0;
      drawNow();
      document.querySelector('.rec-h')?.scrollIntoView({ block: 'start' });
      return;
    case 'disconnect': {
      const r = await press(id, 'panel_disconnect', { attachment: v });
      if (isErr(r) && r.error.code !== 'unknown_attachment') metCodes.add('panel_disconnect:' + r.error.code);
      return draw();
    }
    case 'reset': {
      // never without a world: a Reset with none would take the name back everywhere (A-S3)
      const world = store.openWorldId();
      if (!world || !v) return;
      ui.footSaid = null;
      const r = await press(id, 'panel_allow_reset', { name: v, world });
      if (isErr(r)) {
        if (r.error.code === 'write_failed') ui.footSaid = SAY.resetFailed;
        else metCodes.add('panel_allow_reset:' + r.error.code);
      }
      return draw();
    }
    case 'reread': {
      const w = store.openWorldId();
      if (!w) return; // no world held: nothing to read again (gate 1, B-N12)
      const r = await press(id, 'panel_reread', { world: w });
      if (isErr(r) && r.error.code !== 'stopped' && r.error.code !== 'unknown_world') metCodes.add('panel_reread:' + r.error.code);
      return draw();
    }
    case 'showfile': {
      const n = Number(v);
      const l = store.standing.get(n) ?? store.lines.get(n);
      const w = store.openWorld();
      if (!l?.path || !w) return;
      ui.probSaid.delete(n);
      const sep = w.folder.includes('\\') ? '\\' : '/';
      const path = w.folder.replace(/[\\/]+$/, '') + sep + l.path.replace(/[\\/]/g, sep);
      const r = await press(id, 'panel_show_file', { path });
      // refused as outside every held world: said; any other code is released with nothing said (B-S5)
      if (isErr(r)) {
        if (r.error.code === 'not_held') ui.probSaid.set(n, SAY.showRefused);
        else metCodes.add('panel_show_file:' + r.error.code);
      }
      return draw();
    }
    case 'ccopen':
      ui.cc.open = !ui.cc.open;
      ui.cc.ask = null;
      ui.cc.out = null;
      ui.cc.copied = null;
      drawNow();
      if (ui.cc.open) void readConnectStatus();
      return;
    case 'ccask':
      ui.cc.ask = v;
      ui.cc.out = null;
      ui.cc.copied = null;
      if (!ui.cc.status) void readConnectStatus();
      return draw();
    case 'ccno':
      ui.cc.ask = null;
      return draw();
    case 'ccyes': {
      const client = v!;
      const r = await press<C>(id, 'panel_connect', { client });
      ui.cc.ask = null;
      ui.cc.out = connectOutcome(client, r, false);
      void readConnectStatus();
      return draw();
    }
    case 'ccremove': {
      const client = v!;
      const r = await press<C>(id, 'panel_unconnect', { client });
      ui.cc.ask = null;
      ui.cc.out = connectOutcome(client, r, true);
      void readConnectStatus();
      return draw();
    }
    case 'copysetup': {
      const r = await press<{ json: string }>(id, 'panel_setup', {});
      if (isErr(r)) {
        if (r.error.code === 'missing') ui.cc.out = { app: '', kind: 'missing' };
        return draw();
      }
      try {
        await navigator.clipboard.writeText(r.json);
        ui.cc.copied = 'setup';
      } catch { /* nothing said: the clipboard refused */ }
      return draw();
    }
    case 'copycmd': {
      const c = ui.cc.out?.copy;
      if (!c) return;
      try {
        await navigator.clipboard.writeText(c);
        ui.cc.copied = 'cmd';
      } catch { /* */ }
      return draw();
    }
  }
}

interface C { client: string; found: boolean; connected: boolean; changed: boolean; by: string; where: string | string[] | null; restart: boolean; copy: string | null }

/** §8.6: what Connect or Remove says, by what the service answered. */
function connectOutcome(client: string, r: C | { error: { code: string; where?: string | string[] | null } }, remove: boolean): typeof ui.cc.out {
  const whereList = (w: unknown): string[] => (Array.isArray(w) ? w.map(String) : typeof w === 'string' ? [w] : []);
  if (isErr(r)) {
    const code = r.error.code;
    const where = whereList(r.error.where);
    switch (code) {
      case 'settings_unreadable': case 'settings_changed': return { app: client, kind: 'unsafe', where };
      case 'write_failed': return { app: client, kind: 'writefailed', where };
      case 'command_timed_out': return { app: client, kind: 'timeout' };
      case 'command_failed': return { app: client, kind: 'cmdfailed' };
      case 'bad_request': return { app: client, kind: 'badrequest' };
      case 'missing': return { app: client, kind: 'missing' };
    }
    // an answer lost with the door: the not-running look says it (§8.6); any other code: released,
    // nothing said, and never an empty box (gate 1, B-N7)
    if (code !== 'not_running') metCodes.add((remove ? 'panel_unconnect:' : 'panel_connect:') + code);
    return null;
  }
  if (remove) return { app: client, kind: r.changed ? 'removed' : 'notconnected' };
  if (r.connected && r.changed) return { app: client, kind: 'done' };
  if (r.connected && !r.changed) return { app: client, kind: 'already' };
  if (client === 'claude-desktop' && r.changed && !r.connected) return { app: client, kind: 'half', where: whereList(r.where) };
  // Claude Code or Codex: changed, and OnlyWorlds not in them (gate 1, B-N10)
  if (r.changed && !r.connected) return { app: client, kind: 'changednotin' };
  if (!r.found) return { app: client, kind: client !== 'claude-desktop' && r.copy ? 'notfound' : 'notfoundNoCopy', copy: r.copy };
  return { app: client, kind: 'nochange' };
}

async function readConnectStatus() {
  try {
    const r = await call<{ clients: C[] }>('panel_connect_status', {});
    const st: Record<string, { connected: boolean }> = {};
    for (const c of r.clients ?? []) st[c.client] = { connected: !!c.connected };
    ui.cc.status = st;
  } catch {
    ui.cc.status = null;
  }
  draw();
}

document.addEventListener('click', (e) => {
  const t = (e.target as HTMLElement).closest<HTMLElement>('[data-a]');
  if (!t || t.getAttribute('aria-disabled') === 'true' || t.getAttribute('aria-busy') === 'true') return;
  void act(t.getAttribute('data-a')!, t.getAttribute('data-v'), t, e.detail > 0);
});

// F6 moves focus to the other view (§2k); Escape closes the Stop question
let lastFocus: HTMLElement | null = null;
document.addEventListener('focusin', (e) => {
  lastFocus = e.target as HTMLElement;
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'F6') {
    e.preventDefault();
    void call('panel_focus_atlas', {}).catch(() => {});
    return;
  }
  if (e.key === 'Escape' && ui.stopAsk) {
    ui.stopAsk = false;
    draw();
  }
});
/** The shell gives focus back to this view: to where it last was, else its first press. */
(window as unknown as { __owFocusBack: () => void }).__owFocusBack = () => {
  const el = lastFocus && lastFocus.isConnected ? lastFocus : elRow.querySelector<HTMLElement>('[role="tab"][tabindex="0"]') ?? presses()[0];
  el?.focus();
};
/** A tool that was on has stopped: focus on its tab, which the row says to press again. */
(window as unknown as { __owFocusTab: (id: string) => void }).__owFocusTab = (id) => {
  const el = elRow.querySelector<HTMLElement>(`[role="tab"][data-v="${CSS.escape(id)}"]`);
  if (!el) return;
  ui.tabStop = id;
  el.focus();
  draw();
};

window.addEventListener('resize', () => draw());
void boot();
void h;
void patch;
