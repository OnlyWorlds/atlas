/*
 * The app's page drawn from what the page knows: the bar (§2e), the row above Atlas (§2f), the
 * panel (§2g, §2h) and the status strip (§2i). Each function returns a description of the DOM
 * (vdom.ts); every value the service sends goes in as text through `val`, never as markup (§2k).
 */

import { h, s, type VNode } from './vdom';
import { APPS, KNOWN_SHOWN, SAY, cut80, dayOf, fill, hhmm, joinNames, num, shown, textOf, type Part } from './words';
import { answeredParts, changeParts, clientOf, connectionTail, group, groupParts, namesParts, problemParts, readTail, readWhat, worldName, FILE_REASONS, type Shown, withoutEchoes } from './lines';
import type { Store } from './store';
import type { A, AWorld, Line, Look, Q, W } from './types';

export const MAX_DRAWN = 500;

export type Filter = 'all' | 'read' | 'change' | 'fail';

/** What the person has done to the page: none of it is the service's. */
export interface Ui {
  filter: Filter;
  who: string | null;
  openRows: Set<string>;
  openLines: Set<number>;
  stopAsk: boolean;
  busy: Set<string>;
  /** a sentence under the head after a Start or Stop the service refused */
  headSaid: string | null;
  /** the look it was said under: a state whose look differs takes it away */
  headSaidLook: Look | null;
  /** a sentence under a question, by question id; under the foot */
  qSaid: Map<string, string>;
  footSaid: string | null;
  /** a sentence under a problem (Show the file refused) */
  probSaid: Map<number, string>;
  starting: boolean;
  startFrom: Look | null;
  cc: {
    open: boolean;
    ask: string | null;
    out: { app: string; kind: string; where?: string[]; copy?: string | null } | null;
    status: Record<string, { connected: boolean }> | null;
    copied: 'setup' | 'cmd' | null;
  };
  /** §2k: the record's window, frozen at a line (or a standing problem) while the person reads below its top */
  winTop: { key: number; stand: boolean } | null;
  newN: number;
  /** each group's first line, once drawn (§7.7) */
  heads: Set<number>;
  /** when each question's presses were drawn (they take no press for 300 ms) */
  drawnAt: Map<string, number>;
  stripHidden: number;
  /** the tab just pressed, drawn on at once; the shell's own word again once its answer is there */
  tabPressed: string | null;
  /** the tool last opened by the keyboard, said once it is there: focus stays on its tab, so nothing else tells of it */
  tabOpened: string | null;
  /** the row's one tab stop, where the arrows left it; none: the tab that is on */
  tabStop: string | null;
}

export function newUi(): Ui {
  return {
    filter: 'all', who: null, openRows: new Set(), openLines: new Set(), stopAsk: false, busy: new Set(),
    headSaid: null, headSaidLook: null, qSaid: new Map(), footSaid: null, probSaid: new Map(), starting: false, startFrom: null,
    cc: { open: false, ask: null, out: null, status: null, copied: null },
    winTop: null, newN: 0, heads: new Set(), drawnAt: new Map(), stripHidden: 0,
    tabPressed: null, tabOpened: null, tabStop: null,
  };
}

// ---- small pieces ----

/** A value the service sends: escaped, cut at 80 with `…`, whole in its tooltip. */
function val(x: unknown, cls?: string): VNode {
  const c = cut80(x);
  return h('span', { class: 'val' + (c.cut ? ' cut' : '') + (cls ? ' ' + cls : ''), title: c.cut ? c.whole : null }, c.text);
}
function parts(p: Part[] | Part): unknown[] {
  const list = Array.isArray(p) ? p : [p];
  return list.map((x) => {
    if (typeof x === 'string') return x;
    if ('v' in x) return val(x.v);
    if ('w' in x) return h('span', { class: 'val whole' }, shown(x.w));
    if ('code' in x) return h('code', null, val(x.code));
    return h('b', null, parts(x.b));
  });
}
const ICON: Record<string, string> = {
  ai: 'M8 1.8 9.5 6.5 14.2 8 9.5 9.5 8 14.2 6.5 9.5 1.8 8 6.5 6.5Z',
  file: 'M4 1.5h5.5L13 5v9.5H4ZM9.5 1.5V5H13M6 9h5M6 11.5h5',
  service: 'M6 1.8v3.4M10 1.8v3.4M4 5.2h8v2.6a4 4 0 0 1-8 0ZM8 11.8v2.6',
};
function ic(k: string): VNode {
  return s('svg', { viewBox: '0 0 16 16', 'aria-hidden': 'true', class: 'i' }, s('path', { d: ICON[k] }));
}
function dot(c: string): VNode {
  return h('i', { class: 'dot ' + c, 'aria-hidden': 'true' });
}

interface BtnOpts {
  cls?: string;
  label?: string | null;
  key?: string;
  busy?: boolean;
  disabled?: boolean;
  expanded?: boolean;
  pressed?: boolean;
}
function btn(text: unknown, a: string, v: string | null, o: BtnOpts = {}): VNode {
  return h('button', {
    type: 'button', key: o.key, class: 'b' + (o.cls ? ' ' + o.cls : '') + (o.busy ? ' busy' : ''),
    'data-a': a, 'data-v': v, 'aria-label': o.label ?? null,
    'aria-busy': o.busy ? 'true' : null, 'aria-expanded': o.expanded === undefined ? null : String(o.expanded),
    'aria-pressed': o.pressed === undefined ? null : String(o.pressed), 'aria-disabled': o.disabled ? 'true' : null,
  }, Array.isArray(text) ? h('span', null, text) : text);
}
/**
 * A space a screen reader reads between two parts laid out apart (the owner's run 1, N6): drawn
 * nowhere, out of the row's grid and the presses' flex, kept as text by `white-space: pre`.
 */
function sp(key: string): VNode {
  return h('span', { class: 'srsp', key }, ' ');
}
/** The file's own name, from a problem's path relative to its world's folder. */
function fileName(path: string): string {
  const parts = path.split(/[\\/]/);
  return parts[parts.length - 1] || path;
}
function pressKey(a: string, v: string | null): string {
  return a + '|' + (v ?? '');
}

// ---- where things stand (§2d) ----

export type Stand =
  | { k: 'none' }
  | { k: 'only'; say: string }
  | { k: 'held'; lead: string | null; world: W | null };

export function where(store: Store): Stand {
  const st = store.state;
  const o = st?.open ?? null;
  if (!o || !o.entry) return { k: 'none' };
  if (o.kind === 'browser' || o.name === null) return { k: 'only', say: SAY.browser };
  if (o.hold_error === 'not_a_world') return { k: 'only', say: SAY.notWorld };
  if (o.hold_error === 'same_world_held') return { k: 'only', say: SAY.sameHeld };
  if (o.hold_error) return { k: 'only', say: SAY.holdLater };
  const w = store.openWorld();
  const look = st!.service.look;
  if (!w) {
    // the hold sent, its answer not yet come; with no door it is lost with the door
    if (look === 'on') return { k: 'held', lead: SAY.reading, world: null };
    if (look === 'stopped' && st!.door) return { k: 'held', lead: null, world: null };
    return { k: 'only', say: SAY.holdLater };
  }
  if (w.state === 'reading') return { k: 'held', lead: SAY.reading, world: w };
  if (w.state === 'missing') return { k: 'held', lead: SAY.missing, world: w };
  if (w.state === 'unreadable') return { k: 'held', lead: SAY.unreadable, world: w };
  return { k: 'held', lead: null, world: w };
}

/** The bar's name: Atlas's until the service answers the hold, the service's after (§2b, §2d). */
export function barName(store: Store): string | null {
  const o = store.state?.open;
  if (!o || !o.entry) return null;
  if (o.name === null) return null;
  const w = store.openWorld();
  if (o.kind === 'folder' && w) return w.name;
  return o.name;
}

// ---- the rows (§2g.3) ----

export interface Row {
  id: string;
  a: A;
  aw: AWorld | null;
  gone: { at: string; by: string | null; cut: boolean } | null;
}

export function rowsOf(store: Store): Row[] {
  const wid = store.openWorldId();
  const d = store.door;
  if (!wid || !d) return [];
  const out: Row[] = [];
  for (const a of d.attachments) {
    const aw = a.worlds.find((x) => x.world === wid);
    if (aw) out.push({ id: a.id, a, aw, gone: null });
  }
  for (const g of store.gone.values()) {
    const aw = g.a.worlds.find((x) => x.world === wid);
    if (!aw || d.attachments.some((a) => a.id === g.a.id)) continue;
    const cut = d.state === 'stopped' && g.by === 'service' && g.epoch === store.epoch;
    out.push({ id: g.a.id, a: g.a, aw, gone: { at: g.at, by: g.by, cut } });
  }
  out.sort((x, y) => (x.a.since < y.a.since ? -1 : x.a.since > y.a.since ? 1 : 0));
  return out;
}

type RowWord = { dot: string; word: string; strip: string; rest: Part[] | null; reading?: boolean };

function newestUnanswered(store: Store, att: string, wid: string): Line | null {
  let best: Line | null = null;
  for (const l of store.lines.values()) {
    if (l.kind === 'read' && l.attachment === att && l.world === wid && !l.answered && (!best || l.n > best.n)) best = l;
  }
  return best;
}

export function rowWord(store: Store, r: Row, worldShown: string): RowWord {
  const stopped = store.door?.state === 'stopped';
  // the service stopped: every row is cut off, one that went before the stop too (§2g.3; gate 1, B-M6)
  if (r.gone?.cut || stopped) return { dot: 'dash', word: SAY.cutOff, strip: SAY.stripCutOff, rest: null };
  if (r.gone) return { dot: 'dash', word: SAY.disconnected, strip: SAY.stripDisconnected, rest: [hhmm(r.gone.at)] };
  const aw = r.aw!;
  if (aw.allowed === 'asking') return { dot: 'act', word: SAY.wantsToRead, strip: SAY.stripAsks, rest: [{ v: worldShown }] };
  if (aw.allowed === 'not_now') return { dot: 'dash', word: SAY.notNowRow, strip: SAY.stripNotNow, rest: null };
  if (aw.reading) {
    const l = newestUnanswered(store, r.id, aw.world);
    return { dot: 'act', word: SAY.readingNow, strip: SAY.stripReading, rest: l ? readWhat(l, true) : null, reading: true };
  }
  const last = aw.last_read;
  if (last) {
    return { dot: 'idle', word: SAY.attached, strip: SAY.stripAttached, rest: [SAY.lastRead + ' ' + hhmm(last.answered?.at ?? last.at), ' · ', ...readTail(last)] };
  }
  return { dot: 'idle', word: SAY.attached, strip: SAY.stripAttached, rest: [SAY.nothingYet] };
}

// ---- the head (§2g.1) ----

function standingFor(store: Store): Line[] {
  const wid = store.openWorldId();
  if (!wid) return [];
  return [...store.standing.values()].filter((l) => l.world === wid || l.world === null).sort((a, b) => b.n - a.n);
}

export function lookOf(store: Store, ui: Ui): Look {
  if (ui.starting) return 'starting';
  return store.state?.service.look ?? 'not_running';
}

function head(store: Store, ui: Ui): VNode {
  const look = lookOf(store, ui);
  const k: unknown[] = [ic('service'), h('span', { class: 'nm' }, SAY.service)];
  if (look === 'starting') {
    k.push(dot('act'), h('span', { class: 'st' }, SAY.starting), h('span', { class: 'sp' }),
      btn(SAY.starting, 'start', null, { busy: true, disabled: true, key: 'start' }));
  } else if (look === 'on') {
    const n = standingFor(store).length;
    k.push(dot('on'), h('span', { class: 'st' }, SAY.running), h('span', { class: 'where' }, SAY.thisComputer));
    if (n && where(store).k === 'held') k.push(btn([dot('bad'), probWord(n)], 'filter', 'fail', { cls: 'quiet probl', key: 'probl' }));
    k.push(h('span', { class: 'sp' }), btn(SAY.stop, 'stop', null, { cls: 'stopq', key: 'stop', expanded: ui.stopAsk, busy: ui.busy.has('stopyes|') }));
  } else if (look === 'stopped') {
    k.push(dot('dash'), h('span', { class: 'st' }, SAY.stopped), h('span', { class: 'sp' }), btn(SAY.start, 'start', null, { key: 'start' }));
  } else {
    k.push(dot('dash'), h('span', { class: 'st' }, SAY.notRunning), h('span', { class: 'sp' }), btn(SAY.start, 'start', null, { key: 'start' }));
  }
  return h('div', { class: 'svc', key: 'svc', id: 'svc', tabindex: '-1', role: 'group', 'aria-label': SAY.service }, k);
}

function probWord(n: number): string {
  return (n === 1 ? SAY.problemOne : SAY.problemMany).replace('<n>', num(n));
}

function stopAsk(store: Store, ui: Ui): VNode {
  const names = (store.door?.attachments ?? []).map((a) => (a.name ? a.shown : null));
  const j = joinNames(names);
  const t = j.n === 0 ? [SAY.stopNone] : fill(j.n === 1 ? SAY.stopOne : SAY.stopMany, { names: j.parts });
  const busy = ui.busy.has('stopyes|');
  return h('div', { class: 'ask', key: 'stopask', role: 'group' }, h('p', null, parts(t)),
    h('div', { class: 'acts' }, btn(SAY.stopYes, 'stopyes', null, { cls: 'danger', busy, key: 'stopyes' }), btn(SAY.cancel, 'stopno', null, { cls: 'quiet', key: 'stopno' })));
}

// ---- the questions (§2g.2) ----

function question(store: Store, ui: Ui, q: Q): VNode {
  const worlds = store.door?.worlds ?? [];
  const w = worlds.find((x) => x.id === q.world);
  const wname = w?.name ?? q.world;
  const twin = w && worlds.some((x) => x.id !== w.id && x.name === w.name);
  const named = !!q.name;
  const who = named ? q.shown : SAY.unnamed;
  const client = clientOf(q.name, q.version);
  const key = (a: string) => pressKey(a, q.id);
  const forWho = named ? ' for ' + shown(q.shown) : null;
  // an unnamed program's presses are named by the world it asks for (gate 1, B-N11)
  const allowLabel = forWho ? SAY.allow + forWho : SAY.allowUnnamed.replace('<world>', () => shown(wname));
  const notNowLabel = forWho ? SAY.notNow + forWho : SAY.notNowUnnamed.replace('<world>', () => shown(wname));
  const acts = [btn(SAY.allow, 'allow', q.id, { key: 'allow', busy: ui.busy.has(key('allow')), label: allowLabel })];
  if (named) acts.push(btn(fill(SAY.allowAlways, { name: { v: q.shown } }).map((p) => (typeof p === 'string' ? p : val((p as { v: string }).v))), 'always', q.id, { key: 'always', busy: ui.busy.has(key('always')) }));
  acts.push(btn(SAY.notNow, 'notnow', q.id, { cls: 'quiet', key: 'notnow', busy: ui.busy.has(key('notnow')), label: notNowLabel }));
  const note: unknown[] = [];
  if (named && client) note.push(parts(fill(SAY.named, { client })), ' ');
  note.push(SAY.courtesy);
  const said = ui.qSaid.get(q.id);
  // the box is named by its sentence (N6)
  const boxName = textOf(fill(SAY.asks, { name: named ? { v: who } : who, world: { v: wname } }));
  return h('div', { class: 'ask q', key: 'q-' + q.id, 'data-q': q.id, role: 'group', 'aria-label': boxName },
    // keyed, so a part that goes (the folder line, when the twin world goes) never moves the presses
    // onto another part's place (gate 2, B2-N1)
    h('p', { class: 'qq', key: 'qq' }, parts(fill(SAY.asks, { name: named ? { v: who } : who, world: { v: wname } }))),
    twin ? h('div', { class: 'qf', key: 'qf' }, h('code', null, val(w!.folder))) : null,
    h('div', { class: 'acts', key: 'acts' }, acts),
    said ? h('p', { class: 'said', role: 'status', key: 'said' }, said) : null,
    h('div', { class: 'note', key: 'note' }, note));
}

// ---- Connect (§2h, §8.6) ----

function appName(client: string): string {
  return APPS.find(([c]) => c === client)?.[1] ?? client;
}

function ccBody(store: Store, ui: Ui): unknown[] {
  const c = ui.cc;
  const kids: unknown[] = [];
  kids.push(h('div', { class: 'ccp', key: 'ccp' }, APPS.map(([client, app]) => {
    if (c.status?.[client]?.connected) {
      return h('span', { class: 'ccok', key: 'ok-' + client }, dot('on'), SAY.connected,
        btn(SAY.remove, 'ccremove', client, { cls: 'quiet sm', label: SAY.removeFor.replace('<app>', app), key: 'rm', busy: ui.busy.has(pressKey('ccremove', client)) }));
    }
    return btn(SAY.connectApp.replace('<app>', app), 'ccask', client, { cls: c.ask === client ? 'on' : '', key: 'cc-' + client, busy: ui.busy.has(pressKey('ccyes', client)) });
  })));
  if (c.ask) {
    const app = appName(c.ask);
    kids.push(h('div', { class: 'ccq', key: 'ccq' }, h('p', null, fill(SAY.ccAsk, { app }).join('')),
      h('div', { class: 'acts' }, btn(SAY.connect, 'ccyes', c.ask, { key: 'ccyes', busy: ui.busy.has(pressKey('ccyes', c.ask)) }), btn(SAY.cancel, 'ccno', null, { cls: 'quiet', key: 'ccno' }))));
  }
  // the program missing: the look's own sentence stands under the presses, and a press's outcome
  // saying the same is dropped (B-S4)
  const missingSaid = store.state?.service.look === 'missing' && !store.door;
  if (c.out && !(missingSaid && c.out.kind === 'missing')) kids.push(h('div', { class: 'cco' + (/^(done|already|removed)$/.test(c.out.kind) ? '' : ' warn'), key: 'cco', role: 'status' }, outcome(ui)));
  kids.push(h('div', { class: 'cp', key: 'cp' }, h('span', { class: 'hint' }, SAY.setupHint), h('span', { class: 'sp' }),
    btn(c.copied === 'setup' ? SAY.copied : SAY.copySetup, 'copysetup', null, { key: 'copysetup', busy: ui.busy.has('copysetup|') })));
  kids.push(h('p', { class: 'lists', key: 'lists' }, SAY.listsAs));
  if (missingSaid) kids.push(h('p', { class: 'said', key: 'missing' }, SAY.programMissing));
  return kids;
}

function outcome(ui: Ui): unknown[] {
  const o = ui.cc.out!;
  const app = appName(o.app);
  const p = (t: string) => h('p', null, t.split('<app>').join(app));
  const paths = (o.where ?? []).map((w, i) => h('div', { class: 'cmd', key: 'w' + i }, h('code', null, val(w))));
  switch (o.kind) {
    case 'done': return [p(SAY.done)];
    case 'already': return [p(SAY.already)];
    case 'half': return [p(SAY.halfDesktop), paths];
    case 'changednotin': return [p(SAY.changedNotIn)];
    case 'nochange': return [p(SAY.nochange)];
    case 'removed': return [p(SAY.removed)];
    case 'notconnected': return [p(SAY.removeNone)];
    case 'notfound': return [p(SAY.notFound), h('div', { class: 'cmd' }, h('code', null, val(o.copy ?? '')), btn(ui.cc.copied === 'cmd' ? SAY.copied : SAY.copy, 'copycmd', null, { cls: 'sm', key: 'copycmd' }))];
    case 'notfoundNoCopy': return [p(SAY.notFoundNoCopy)];
    case 'unsafe': return [p(SAY.unsafe), paths];
    case 'writefailed': return [p(SAY.writeFailed), paths];
    case 'timeout': return [p(SAY.timedOut)];
    case 'cmdfailed': return [p(SAY.cmdFailed)];
    case 'badrequest': return [p(SAY.badRequest)];
    case 'missing': return [h('p', null, SAY.programMissing)];
  }
  return [];
}

function attachedHead(ui: Ui, n: number): VNode {
  return h('div', { class: 'sec-h', key: 'atth', id: 'rowsview' }, h('span', null, SAY.attached), h('span', { class: 'cnt tn' }, String(n)), h('span', { class: 'sp' }),
    btn(SAY.connectAnAI, 'ccopen', null, { cls: 'quiet sm', expanded: ui.cc.open, key: 'ccopen' }));
}
function card(store: Store, ui: Ui): VNode | null {
  return ui.cc.open ? h('div', { class: 'cc', key: 'cc' }, ccBody(store, ui)) : null;
}

// ---- the foot (§2g.6) ----

function foot(store: Store, ui: Ui): VNode {
  const wid = store.openWorldId();
  const d = store.door;
  const names = (d?.always ?? []).filter((x) => x.world === wid).map((x) => x.name);
  const shownOf = (n: string) => d?.attachments.find((a) => a.name === n)?.shown ?? KNOWN_SHOWN[n] ?? n;
  const kids: unknown[] = names.length
    ? [SAY.allowedAlwaysFoot, names.map((n) => h('span', { class: 'aa', key: 'aa-' + n }, val(shownOf(n)),
      btn(SAY.reset, 'reset', n, { cls: 'quiet sm', label: SAY.reset + ' for ' + shown(shownOf(n)), key: 'reset', busy: ui.busy.has(pressKey('reset', n)) })))]
    : [SAY.footNone];
  return h('div', { class: 'pfoot', key: 'foot' }, kids, ui.footSaid ? h('p', { class: 'said', role: 'status' }, ui.footSaid) : null);
}

// ---- the rows ----

function row(store: Store, ui: Ui, r: Row, worldShown: string): VNode {
  const w = rowWord(store, r, worldShown);
  const op = ui.openRows.has(r.id);
  const line = h('span', { class: 'al' }, dot(w.dot), h('span', { class: 'aw' }, w.word),
    w.reading ? h('span', { class: 'wbar', 'aria-hidden': 'true' }, h('i')) : null,
    w.rest ? h('span', { class: 'tm2' }, w.word === SAY.wantsToRead ? ' ' : ' · ', parts(w.rest)) : null);
  const cls = 'ar' + (op ? ' open' : '') + (w.reading ? ' reading' : '') + (w.word === SAY.wantsToRead ? ' asking' : '') + (w.dot === 'dash' ? ' cut' : '');
  return h('div', { class: cls, key: 'row-' + r.id, 'data-row': r.id },
    h('button', { type: 'button', class: 'arow', 'data-a': 'orow', 'data-v': r.id, 'aria-expanded': String(op), key: 'arow' },
      h('span', { class: 'ic' }, ic('ai')), h('span', { class: 'at' }, h('b', null, val(r.a.shown)), line),
      h('span', { class: 'door' }, h('span', { class: 'dm rd' }, SAY.read), h('span', { class: 'dm wr' }, SAY.writeLater)),
      h('span', { class: 'cv', 'aria-hidden': 'true' }, op ? '▾' : '▸')),
    op ? opened(store, ui, r, w) : null);
}

function opened(store: Store, ui: Ui, r: Row, w: RowWord): VNode {
  const rows: Array<[string, unknown]> = [];
  const aw = r.aw;
  const notReading = w.word === SAY.wantsToRead || w.word === SAY.notNowRow;
  if (!notReading) rows.push([SAY.mayDo, SAY.mayDoText]);
  // true of every opened row, one that is asking too (gate 1, B-N5)
  rows.push([SAY.reachesBy, SAY.reachesByText]);
  if (r.gone && aw?.last_read) rows.push([SAY.lastReadLabel, [h('span', { class: 'tn' }, hhmm(aw.last_read.answered?.at ?? aw.last_read.at)), ', ', parts(readTail(aw.last_read))]]);
  if (aw?.allowed === 'always') {
    const n = r.a.name ?? '';
    rows.push([SAY.askedFirst, [SAY.allowedAlways + ' ', btn(SAY.reset, 'reset', n, { cls: 'quiet sm', label: SAY.reset + ' for ' + shown(r.a.shown), key: 'reset', busy: ui.busy.has(pressKey('reset', n)) })]]);
  } else if (aw?.allowed === 'once') rows.push([SAY.askedFirst, SAY.once]);
  const client = clientOf(r.a.name, r.a.version);
  const acts: unknown[] = [];
  const attached = !r.gone && store.door?.state === 'on';
  // an always name reads again without asking: Ask again would change nothing there, Reset is its way
  if (attached && aw?.allowed !== 'always') acts.push(btn(SAY.disconnect, 'disconnect', r.id, { cls: 'stopq', label: SAY.disconnect + ' for ' + shown(r.a.shown), key: 'disconnect', busy: ui.busy.has(pressKey('disconnect', r.id)) }), h('span', { class: 'note' }, SAY.again));
  acts.push(h('span', { class: 'sp' }), btn(SAY.showWhat, 'who', r.id, { cls: 'quiet', label: SAY.showWhat + ' for ' + shown(r.a.shown), key: 'who' }));
  return h('div', { class: 'aopen', key: 'aopen' },
    rows.length ? h('dl', null, rows.map(([k, v]) => [h('dt', null, k), h('dd', null, v)])) : null,
    client ? h('div', { class: 'note' }, parts(fill(SAY.named, { client }))) : null,
    h('div', { class: 'acts' }, acts));
}

// ---- the record (§2g.4, §2g.5) ----

function kindOf(l: Line): Filter {
  if (l.kind === 'read') return 'read';
  if (l.kind === 'change') return 'change';
  if (l.kind === 'problem') return 'fail';
  return 'all';
}

export interface RecordView {
  shown: Shown[];
  standing: Line[];
  /** what the record draws, in order: the standing problems, then the lines; windowed at most 500 at a time */
  seq: Shown[];
  counts: Record<Filter, string>;
}

export function recordOf(store: Store, ui: Ui): RecordView {
  const wid = store.openWorldId();
  const all = [...store.lines.values()]
    .filter((l) => l.world === null || l.world === wid)
    .filter((l) => !ui.who || ((l.kind === 'read' || l.kind === 'connection') && l.attachment === ui.who))
    .sort((a, b) => b.n - a.n);
  const standingAll = ui.who ? [] : standingFor(store);
  const standN = new Set(standingAll.map((l) => l.n));
  // grouped with the standing lines in their places, so a line of another kind ends a group (§7.7;
  // gate 1, B-N4), then the standing ones taken out: they are drawn at the record's top
  const grouped = group(withoutEchoes(all), ui.heads).filter((g) => !(g.line.kind === 'problem' && standN.has(g.line.n) && !g.group));
  const plus = store.more ? '+' : '';
  const counts: Record<Filter, string> = {
    all: num(grouped.length + standingAll.length) + plus,
    read: num(grouped.filter((g) => g.line.kind === 'read').length) + plus,
    change: num(grouped.filter((g) => g.line.kind === 'change').length) + plus,
    fail: num(standingFor(store).length),
  };
  const shownList = grouped.filter((g) => ui.filter === 'all' || kindOf(g.line) === ui.filter);
  const showStand = ui.filter === 'all' || ui.filter === 'fail';
  const standing = showStand ? standingAll : [];
  const seq: Shown[] = [...standing.map((l) => ({ key: l.n, line: l, group: null, stand: true })), ...shownList];
  return { shown: shownList, standing, seq, counts };
}

function lineWords(store: Store, g: Shown, wname: string): Part[] {
  const l = g.line;
  const worlds = store.door?.worlds ?? [];
  if (g.group) return groupParts(g.group);
  if (l.kind === 'read') return [{ b: [{ v: l.shown ?? '' }] }, ' ', ...readTail(l)];
  if (l.kind === 'connection') return [{ b: [{ v: l.shown ?? '' }] }, ' ', ...connectionTail(l, worlds)];
  if (l.kind === 'change') return changeParts(l);
  return problemParts(l, wname);
}

function lineDetails(store: Store, g: Shown): Array<[string, unknown]> | null {
  const l = g.line;
  const worlds = store.door?.worlds ?? [];
  if (g.group) return [[SAY.names, parts(namesParts(g.group.map((x) => x.element?.name ?? x.element?.id ?? ''), g.group.length))]];
  if (l.kind === 'read') {
    const d: Array<[string, unknown]> = [];
    if (l.tool) d.push([SAY.tool, h('code', null, val(l.tool))]);
    else d.push([SAY.address, h('code', null, val(l.uri ?? ''))]);
    const wn = worldName(worlds, l.world);
    if (l.world) d.push([SAY.world, val(wn ?? l.world)]);
    if (!l.answered) {
      d.push([SAY.asked, h('span', { class: 'tn' }, hhmm(l.at))]);
      d.push([SAY.answered, SAY.notYet]);
    } else {
      d.push([SAY.answered, parts(answeredParts(l))]);
      const a = l.answered;
      if (!a.refused && a.names && a.names.length) d.push([SAY.names, parts(namesParts(a.names, a.names.length + (a.more ?? 0)))]);
    }
    return d;
  }
  if (l.kind === 'change') return [[SAY.file, h('code', null, val(l.path ?? ''))], [SAY.who, SAY.whoFile]];
  if (l.kind === 'connection' && l.what === 'disconnected') {
    const by = l.by === 'itself' ? [{ v: l.shown ?? '' }, ' itself'] : l.by === 'person' ? ['you'] : l.by === 'service' ? ['the service stopped'] : null;
    return by ? [[SAY.by, parts(by as Part[])]] : null;
  }
  return null;
}

function lineEl(store: Store, ui: Ui, g: Shown, wname: string, stand: boolean): VNode {
  const l = g.line;
  const det = stand ? null : lineDetails(store, g);
  const can = !!det && det.length > 0;
  const op = can && ui.openLines.has(g.key);
  const live = l.kind === 'read' && !l.answered;
  const bad = (l.kind === 'read' && l.answered?.refused) || l.kind === 'problem';
  const tm = h('span', { class: 'tm tn' + (live ? ' now' : '') }, hhmm(l.at));
  const who = h('span', { class: 'who', 'aria-hidden': 'true' }, ic(l.kind === 'problem' ? 'service' : l.kind === 'change' ? 'file' : 'ai'));
  const sEl = h('span', { class: 's' }, parts(lineWords(store, g, wname)));
  const rowEl = can
    ? h('button', { type: 'button', class: 'row', 'data-a': 'line', 'data-v': String(g.key), 'aria-expanded': String(op), key: 'r' }, tm, sp('sp1'), who, sEl, h('span', { class: 'cv', 'aria-hidden': 'true' }, op ? '▾' : '▸'))
    : h('div', { class: 'row plain', key: 'p' }, tm, sp('sp1'), who, sEl, h('span'));
  let detEl: VNode | null = null;
  if (stand) detEl = problemActs(store, ui, l);
  else if (op) detEl = h('div', { class: 'det', key: 'det' }, det!.map(([k, v], i) => h('div', { class: 'dl', key: 'd' + i }, h('span', null, k + ':'), h('span', null, v))));
  return h('div', { class: 're' + (live ? ' live' : '') + (bad ? ' bad' : '') + (op ? ' opn' : '') + (stand ? ' stand' : ''), role: 'listitem', key: (stand ? 's' : 'l') + g.key, 'data-n': String(g.key) }, rowEl, detEl ? sp('sp2') : null, detEl);
}

function problemActs(store: Store, ui: Ui, l: Line): VNode | null {
  if (l.reason === 'node_failed') return null;
  const w = store.openWorld();
  const isFile = FILE_REASONS.has(l.reason ?? '');
  const kids: unknown[] = [];
  if (isFile && w && w.elements !== null && w.elements !== undefined) kids.push(h('div', { class: 'sub', key: 'sub' }, fill(SAY.others, { n: w.elements }).join('')), sp('sp3'));
  // each press named with its file (or, for a problem of no path, its world, as the line names it):
  // `Read broken.json again`, `Show the file broken.json`; the words seen unchanged (N6)
  const what = shown(l.path ? fileName(l.path) : (w?.name ?? ''));
  const acts: unknown[] = [btn(SAY.readAgain, 'reread', String(l.n), { key: 'reread', label: SAY.readNamedAgain.replace('<file>', () => what), busy: ui.busy.has(pressKey('reread', String(l.n))) })];
  if (isFile && l.path) acts.push(sp('sp4'), btn(SAY.showFile, 'showfile', String(l.n), { cls: 'quiet', key: 'showfile', label: SAY.showFileNamed.replace('<file>', () => what), busy: ui.busy.has(pressKey('showfile', String(l.n))) }));
  kids.push(h('div', { class: 'acts', key: 'acts' }, acts));
  const said = ui.probSaid.get(l.n);
  if (said) kids.push(h('p', { class: 'said', role: 'status', key: 'said' }, said));
  return h('div', { class: 'det', key: 'det' }, kids);
}

/**
 * The window drawn (§2k "It stays light"): at most 500, from `winTop` (or the newest). It runs over
 * the standing problems and the lines alike, and over state 2's changes of the day (gate 1, B-S6).
 */
export function windowOf(list: Shown[], ui: Ui): { from: number; to: number } {
  let from = 0;
  const t = ui.winTop;
  if (t !== null) {
    let i = list.findIndex((g) => !!g.stand === t.stand && g.key === t.key);
    if (i < 0) i = list.findIndex((g) => !!g.stand === t.stand && g.key <= t.key);
    if (i < 0 && t.stand) i = list.findIndex((g) => !g.stand);
    from = i < 0 ? Math.max(0, list.length - MAX_DRAWN) : i;
  }
  return { from, to: Math.min(list.length, from + MAX_DRAWN) };
}

/** Where a window may begin: an item of the list windowed. */
export function topOf(g: Shown): { key: number; stand: boolean } {
  return { key: g.key, stand: !!g.stand };
}

function record(store: Store, ui: Ui, rv: RecordView, wname: string, whoShown: string | null): VNode[] {
  const head = h('div', { class: 'rec-h', key: 'rech' },
    h('span', { class: 't' }, ui.who ? parts(fill(SAY.recordWho, { name: { v: whoShown ?? '' } })) : SAY.recordHead),
    ui.who ? btn(SAY.showAll, 'who', '', { cls: 'quiet sm', key: 'showall' }) : null,
    ui.newN ? h('button', { type: 'button', class: 'newn', 'data-a': 'totop', key: 'newn' }, SAY.newN.replace('<n>', num(ui.newN))) : null,
    h('div', { class: 'seg', role: 'group', key: 'seg' }, ([['all', SAY.all], ['read', SAY.reads], ['change', SAY.changes], ['fail', SAY.problems]] as Array<[Filter, string]>).map(([k, label]) =>
      h('button', { type: 'button', 'data-a': 'filter', 'data-v': k, 'aria-pressed': String(ui.filter === k), key: k }, label + ' ', h('span', { class: 'n tn' }, rv.counts[k])))));
  const kids: unknown[] = [];
  const { from, to } = windowOf(rv.seq, ui);
  const stand = rv.seq.slice(from, to).filter((g) => g.stand);
  if (stand.length) kids.push(h('div', { class: 'standing', key: 'standing' }, stand.map((g) => lineEl(store, ui, g, wname, true))));
  const now = new Date();
  let day = '';
  // a filter other than All that hides every line: the mock's words (gate 1's ruling on guess 7), and
  // beside them Show all, which sets the filter to All; an empty record under All says nothing (gate 2, B2-N4)
  if (!rv.seq.length && ui.filter !== 'all') {
    kids.push(h('div', { class: 'emptyrec', key: 'empty' },
      h('span', { class: 't', key: 't' }, ui.filter === 'fail' ? SAY.noProblems : SAY.nothingMatches), ' ',
      btn(SAY.showAll, 'filter', 'all', { cls: 'quiet sm', key: 'all' })));
  }
  for (let i = from; i < to; i++) {
    const g = rv.seq[i];
    if (g.stand) continue;
    const d = dayOf(g.line.at, now);
    if (d !== day) {
      day = d;
      kids.push(h('div', { class: 'day', key: 'day-' + d }, d));
    }
    kids.push(lineEl(store, ui, g, wname, false));
  }
  return [head, h('div', { class: 'rec', role: 'list', key: 'rec', 'aria-label': SAY.recordHead }, kids)];
}

// ---- state 1 and state 2 (§2d, §2g.7) ----

/** State 2's changes of the day (§2g.7), newest first, grouped (§7.7). */
function changesToday(store: Store, ui: Ui): Shown[] {
  const now = new Date();
  const wid = store.openWorldId();
  // grouped as the record groups them, from the same lines (gate 1, B-N4)
  return group(withoutEchoes([...store.lines.values()].filter((l) => l.world === null || l.world === wid).sort((a, b) => b.n - a.n)), ui.heads)
    .filter((g) => g.line.kind === 'change' && dayOf(g.line.at, now) === SAY.today);
}

/** Whether the panel draws state 2 (§2g.7): no row, no line in the record but changed files. */
function isState2(store: Store, ui: Ui): boolean {
  const st = store.state;
  if (!st?.door) return false;
  const look = lookOf(store, ui);
  const eff: Look = look === 'starting' ? (ui.startFrom ?? 'stopped') : look;
  const at = where(store);
  if (eff !== 'on' || at.k !== 'held' || !at.world) return false;
  const wid = store.openWorldId();
  return rowsOf(store).length === 0 && [...store.lines.values()].filter((l) => l.world === null || l.world === wid).every((l) => l.kind === 'change') && standingFor(store).length === 0;
}

/** What the panel's scroll windows: state 2's changes of the day, else the record (gate 1, B-S6). */
export function windowList(store: Store, ui: Ui): Shown[] {
  return isState2(store, ui) ? changesToday(store, ui) : recordOf(store, ui).seq;
}

function teach(store: Store, ui: Ui, noWorld: boolean, wname: string): VNode {
  const k: unknown[] = [h('div', { class: 'lead', key: 'lead' }, noWorld ? SAY.leadNoWorld : parts(fill(SAY.leadEmpty, { world: { v: wname } })))];
  // what happened stands over what could be done: by the first change the invitation below has been read
  if (!noWorld) {
    const ch = changesToday(store, ui);
    const { from, to } = windowOf(ch, ui);
    if (ch.length) k.push(h('div', { class: 'sec-h sub', key: 'chh' }, h('span', null, SAY.changesToday)), ch.slice(from, to).map((g) => lineEl(store, ui, g, wname, false)));
  }
  k.push(h('div', { class: 'ki', key: 'ki' }, h('span', { class: 'ic' }, ic('ai')), h('b', null, SAY.yourAI), h('span'), h('p', null, SAY.yourAIText),
    noWorld ? null : h('div', { class: 'cc in' }, ccBody(store, ui))));
  k.push(h('div', { class: 'later-line', key: 'later' }, SAY.later));
  return h('div', { class: 'teach', key: noWorld ? 'teach1' : 'teach2' }, k);
}

// ---- the panel ----

export interface PanelView {
  top: VNode[];
  body: VNode[];
}

export function panel(store: Store, ui: Ui): PanelView {
  const st = store.state;
  // a system with no service: no panel at all; its part is the strip's one line
  if (st?.service.look === 'no_service') return { top: [], body: [] };
  // the questions' presses come first in the keyboard's order (§2k), drawn under the head (CSS order)
  const top: VNode[] = [];
  const qs = store.door && store.door.state === 'on' ? store.door.questions : [];
  if (qs.length) top.push(h('div', { class: 'pinq', key: 'pinq', id: 'pinq' }, qs.map((q) => question(store, ui, q))));
  top.push(head(store, ui));
  if (ui.headSaid) top.push(h('p', { class: 'said head-said', key: 'headsaid', role: 'status' }, ui.headSaid));
  const look = lookOf(store, ui);
  if (ui.stopAsk && look === 'on') top.push(stopAsk(store, ui));
  const body: VNode[] = [];
  const done = () => ({ top, body: body.filter(Boolean) as VNode[] });
  const eff: Look = look === 'starting' ? (ui.startFrom ?? (st?.door ? 'stopped' : 'not_running')) : look;
  const wname = barName(store) ?? '';
  if (eff === 'not_running') {
    body.push(h('div', { class: 'wstate', key: 'box' }, SAY.notRunningBox), attachedHead(ui, 0));
    const c = card(store, ui);
    if (c) body.push(c);
    return done();
  }
  if (eff === 'missing' || eff === 'failed') {
    const r = st?.service.reason ?? null;
    const reason = r?.code === 'not_ours' ? SAY.reasonNotOurs : r?.code === 'elevated' ? SAY.reasonElevated : r?.code === 'system' ? null : SAY.reasonWait;
    body.push(h('div', { class: 'wstate stopped', key: 'box' }, h('b', null, SAY.failedBox), h('p', { class: 'why' }, reason ?? val(r?.text ?? ''))), attachedHead(ui, 0));
    const c = card(store, ui);
    if (c) body.push(c);
    return done();
  }
  if (eff === 'stopped') {
    if (!store.door) {
      body.push(h('div', { class: 'wstate stopped', key: 'box' }, h('b', null, SAY.stoppedBox), h('p', null, SAY.cutNone)), attachedHead(ui, 0));
      const c = card(store, ui);
      if (c) body.push(c);
      return done();
    }
    const cut: Array<string | null> = [];
    const ordered = [...store.gone.values()].filter((g) => g.by === 'service' && g.epoch === store.epoch).sort((a, b) => (a.a.since < b.a.since ? -1 : 1));
    for (const g of ordered) cut.push(g.a.name ? g.a.shown : null);
    const j = joinNames(cut);
    body.push(h('div', { class: 'wstate stopped', key: 'box' }, h('b', null, SAY.stoppedBox),
      h('p', null, j.n ? parts(fill(j.n === 1 ? SAY.cutOne : SAY.cutMany, { names: j.parts })) : SAY.cutNone)));
  }
  const at = where(store);
  if (at.k === 'none') {
    body.push(attachedHead(ui, 0));
    const c = card(store, ui);
    if (c) body.push(c);
    body.push(teach(store, ui, true, ''));
    return done();
  }
  if (at.k === 'only') {
    body.push(h('div', { class: 'wstate', key: 'only' }, at.say), attachedHead(ui, 0));
    const c = card(store, ui);
    if (c) body.push(c);
    return done();
  }
  if (at.lead) body.push(h('div', { class: 'wstate', key: 'lead' }, at.lead));
  const rows = rowsOf(store);
  const rv = recordOf(store, ui);
  if (isState2(store, ui)) {
    body.push(attachedHead(ui, 0), teach(store, ui, false, wname), foot(store, ui));
    return done();
  }
  // the rows that are not disconnected (§2g.3): a row the stop cut off counts (guess 4); one that had
  // gone by itself before the stop does not, though it reads Cut off while stopped (gate 2, B2-S1)
  const count = rows.filter((r) => !(r.gone && !r.gone.cut)).length;
  body.push(attachedHead(ui, count));
  const c = card(store, ui);
  if (c) body.push(c);
  if (rows.length) body.push(h('div', { class: 'rows', key: 'rows' }, rows.map((r) => row(store, ui, r, wname))));
  const whoShown = ui.who ? rows.find((r) => r.id === ui.who)?.a.shown ?? null : null;
  body.push(...record(store, ui, rv, wname, whoShown));
  // the foot speaks of this world's always list: never drawn while the world's id is unknown (B-S3)
  if (store.openWorldId()) body.push(foot(store, ui));
  return done();
}

// ---- the bar, the row above Atlas, the status strip ----

export function bar(store: Store): VNode[] {
  const name = barName(store);
  const o = store.state?.open;
  const nm = !o || !o.entry ? h('span', { class: 'wn', key: 'wn' }, SAY.noWorld) : name !== null ? (() => {
    const c = cut80(name);
    return h('span', { class: 'wn fit', key: 'wn', title: shown(name) }, c.text);
  })() : h('span', { class: 'wn', key: 'wn' });
  // the ring beside the app's name stands for the service: with none on this system it is not drawn
  // (Seethe's ruling for macOS and Linux); every other look draws it as before
  const ring = store.state?.service.look === 'no_service' ? null : h('span', { class: 'logo', 'aria-hidden': 'true' });
  return [h('div', { class: 'app', key: 'app' }, ...(ring ? [ring] : []), SAY.app), nm];
}

export function tabOn(store: Store, ui: Ui): string {
  return ui.tabPressed ?? store.state?.tab ?? 'atlas';
}

/** Atlas and the tools this build carries. A tool is dim while no folder world is open, and only then. */
function tabs(store: Store, ui: Ui): VNode {
  const o = store.state?.open;
  const folder = !!o && !!o.entry && o.kind === 'folder';
  const on = tabOn(store, ui);
  const all = [{ id: 'atlas', title: SAY.atlas, line: null as string | null }, ...(store.state?.tools ?? [])];
  const stop = all.some((t) => t.id === ui.tabStop) ? ui.tabStop : on;
  const dim = (t: { id: string }) => t.id !== 'atlas' && !folder;
  return h('div', { class: 'tabs', key: 'tabs', role: 'tablist', 'aria-label': SAY.tools }, all.map((t) => h('button', {
    // `data-t`: the tab's width is held for its bold form (style.css)
    type: 'button', class: 'tab' + (t.id === on ? ' on' : ''), role: 'tab', key: 'tab-' + t.id, 'data-a': 'tab', 'data-v': t.id, 'data-t': t.title,
    title: dim(t) ? SAY.openFolderFirst : t.line, tabindex: t.id === stop ? 0 : -1,
    'aria-selected': t.id === on ? 'true' : 'false', 'aria-disabled': dim(t) ? 'true' : null,
  }, t.title)));
}

/** The rectangle, seen only at a tool's first press, until the tool has drawn. */
export function worldSide(store: Store): VNode[] {
  const st = store.state;
  const t = st?.opening ? st.tools?.find((x) => x.id === st.tab) : undefined;
  return t ? [h('p', { key: 'opening' }, SAY.openingTool.replace('<tool>', t.title))] : [];
}

/** The row's one line of words, beside the tabs: what the shell has to say of the last press. While a press is on its way, nothing. */
function rowSays(store: Store, ui: Ui): string {
  const st = store.state;
  if (!st || ui.tabPressed) return '';
  const lost = st.tools?.find((t) => t.id === st.lost);
  if (lost) return SAY.toolNotOpened.replace('<tool>', lost.title);
  if (st.unsaved) return SAY.notSaved;
  const opened = ui.tabOpened === st.tab ? st.tools?.find((t) => t.id === ui.tabOpened) : undefined;
  return opened ? SAY.toolOpen.replace('<tool>', opened.title) : '';
}

export function rowAbove(store: Store, ui: Ui): VNode[] {
  const o = store.state?.open;
  const kids: VNode[] = [store.state?.tools?.length ? tabs(store, ui) : h('span', { class: 'tab on', key: 'tab' }, SAY.atlas)];
  // there before it says anything, so a screen reader hears it when it does
  if (store.state?.tools?.length) kids.push(h('span', { class: 'tabsaid', key: 'tabsaid', role: 'status' }, rowSays(store, ui)));
  kids.push(h('span', { class: 'sp', key: 'sp' }));
  if (o && o.entry && o.kind === 'folder' && o.name !== null && o.folder) {
    kids.push(h('span', { class: 'folder', key: 'folder', title: shown(o.folder) }, SAY.folder + ' ', h('code', { dir: 'rtl' }, h('bdi', null, shown(o.folder)))));
  }
  // a new key each time a tool reads again: the line runs once
  if (store.state?.reads) kids.push(h('i', { class: 'reads', key: 'reads-' + store.state.reads, 'aria-hidden': 'true' }));
  return kids;
}

export function strip(store: Store, ui: Ui): VNode[] {
  const look = lookOf(store, ui);
  const kids: VNode[] = [];
  const left = look === 'no_service'
    // the AI part folded to one line, in the part's own colour, with nothing to press (Seethe's design)
    ? h('span', { class: 'seg2 nosvc', key: 'svcw' }, SAY.stripNoService)
    : look === 'on'
    ? h('span', { class: 'seg2', key: 'svcw' }, dot('on'), h('span', null, SAY.stripOn + ' ', h('span', { class: 'grey' }, SAY.stripOnWhere)))
    : h('span', { class: 'seg2', key: 'svcw' }, dot('dash'), look === 'starting' ? SAY.stripStarting : look === 'stopped' ? SAY.stripStopped : SAY.stripNotRunning);
  kids.push(left);
  const at = where(store);
  const held = (look === 'on' || look === 'stopped') && at.k === 'held';
  if (held) {
    const wname = barName(store) ?? '';
    const rows = rowsOf(store);
    const showN = rows.length - ui.stripHidden;
    rows.forEach((r, i) => {
      if (i >= showN) return;
      const w = rowWord(store, r, wname);
      kids.push(h('button', { type: 'button', class: 'seg2 rowseg', 'data-a': 'stripRow', 'data-v': r.id, key: 'sr-' + r.id }, dot(w.dot), h('b', null, val(r.a.shown)), ' ' + w.strip));
    });
    if (ui.stripHidden > 0) kids.push(h('button', { type: 'button', class: 'seg2 plusn', 'data-a': 'rowsview', key: 'plusn', 'aria-label': SAY.moreN.replace('<n>', num(ui.stripHidden)) }, '+' + num(ui.stripHidden)));
    const stand = standingFor(store);
    if (stand.length) {
      const w = store.openWorld();
      const text: unknown = stand.length > 1 ? probWord(stand.length) : [probWord(1) + ': ', val(stand[0].path ?? w?.name ?? wname)];
      kids.push(h('button', { type: 'button', class: 'seg2 bad', 'data-a': 'filter', 'data-v': 'fail', key: 'sprob' }, dot('bad'), h('span', null, text)));
    }
  }
  kids.push(h('span', { class: 'sp', key: 'sp' }));
  const o = store.state?.open;
  let right: unknown = null;
  if (!o || !o.entry) right = SAY.noWorld;
  else if (o.name === null) right = null;
  else {
    const w = store.openWorld();
    const name = barName(store) ?? '';
    if (at.k === 'held' && w && w.elements !== null && w.elements !== undefined) right = [val(name), ' ', h('span', { class: 'tn' }, num(w.elements)), w.elements === 1 ? ' ' + SAY.element : ' ' + SAY.elements];
    else right = val(name);
  }
  kids.push(h('span', { class: 'seg2 r', key: 'right' }, h('span', null, right)));
  return kids;
}

/** The window's title (§2b): `<the open world's name> · OnlyWorlds`, or `OnlyWorlds` alone. */
export function titleOf(store: Store): string {
  const n = barName(store);
  return n ? `${n} · OnlyWorlds` : 'OnlyWorlds';
}

/** The text of a question and of a problem, for their one announcement (§2k). */
export function announcements(store: Store): Array<{ id: string; text: string }> {
  const out: Array<{ id: string; text: string }> = [];
  const d = store.door;
  if (d && d.state === 'on') {
    for (const q of d.questions) {
      const w = d.worlds.find((x) => x.id === q.world);
      out.push({ id: 'q-' + q.id, text: textOf(fill(SAY.asks, { name: q.name ? { v: q.shown } : SAY.unnamed, world: { v: w?.name ?? q.world } })) });
    }
  }
  const w = store.openWorld();
  for (const l of standingFor(store)) out.push({ id: 'p-' + l.n, text: textOf(problemParts(l, w?.name ?? '')) });
  return out;
}

export { val, textOf };
