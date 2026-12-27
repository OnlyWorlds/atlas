/*
 * The record's sentences (§8.5), its groups of changed files (§7.7), what an opened line shows
 * (§2g.4) and a problem's sentence (§2g.5). Pure: a line in, parts of text out.
 */

import { SAY, fill, hhmm, num, plural, singular, type Part } from './words';
import type { Line, W } from './types';

const SCHEMA_TOOLS = new Set(['list_element_types', 'get_element_schema', 'search_schema']);

function arg(l: Line, k: string): unknown {
  const a = l.arguments;
  return a && typeof a === 'object' ? (a as Record<string, unknown>)[k] : undefined;
}
function str(x: unknown): string | null {
  return typeof x === 'string' ? x : x === null || x === undefined ? null : String(x);
}

/** The element a `get_element` or an element address reads: its name once answered, else its id. */
function elementOf(l: Line): string {
  const named = l.answered && !l.answered.refused ? l.answered.names?.[0] : undefined;
  if (named) return named;
  const id = str(arg(l, 'id'));
  if (id) return id;
  if (l.uri && l.uri.startsWith('onlyworlds://element/')) {
    const rest = l.uri.slice('onlyworlds://element/'.length).split('/');
    return decodeURIComponent(rest[rest.length - 1] || l.uri);
  }
  return '';
}

/**
 * What a read did, without the name: `listed characters` (answered), `listing characters` (not
 * answered: the caller adds `is `), as parts. `live` is the not-answered form.
 */
export function readWhat(l: Line, live: boolean): Part[] {
  const tool = l.tool ?? null;
  const uri = l.uri ?? null;
  const v = (x: string): Part => ({ v: x });
  if (tool === 'list_elements' && arg(l, 'type') !== undefined && arg(l, 'type') !== null) return [(live ? 'listing ' : 'listed ') , v(plural(arg(l, 'type')))];
  if (tool === 'get_element' || (uri && uri.startsWith('onlyworlds://element/'))) return [live ? 'reading ' : 'read ', v(elementOf(l))];
  if (tool === 'search_elements') return [live ? 'searching for “' : 'searched for “', v(str(arg(l, 'query')) ?? ''), '”'];
  if (tool === 'get_me') return [live ? 'asking about this world' : 'asked about this world'];
  if (tool === 'list_worlds') return [live ? 'listing the worlds' : 'listed the worlds'];
  if (tool === 'count_elements') {
    const t = arg(l, 'type');
    if (t !== undefined && t !== null && t !== '') return [live ? 'counting ' : 'counted ', v(plural(t))];
    return [live ? 'counting the elements' : 'counted the elements'];
  }
  if ((tool && SCHEMA_TOOLS.has(tool)) || uri === 'onlyworlds://schema' || (uri && uri.startsWith('onlyworlds://schema/'))) {
    return [live ? 'reading the element types' : 'read the element types'];
  }
  if (uri === 'onlyworlds://world') return [live ? "reading the world's details" : "read the world's details"];
  if (tool) return [live ? 'calling ' : 'called ', v(tool)];
  return [live ? 'reading ' : 'read ', v(uri ?? '')];
}

/** A cancel is a line whose `answered.refused` is true and `answered.text` is null (§8.5). */
export function isCancel(l: Line): boolean {
  return !!l.answered && l.answered.refused && l.answered.text === null;
}

/** A read's sentence after its name: `listed characters`, `is listing …`, `…, and was refused`. */
export function readTail(l: Line): Part[] {
  if (!l.answered) return ['is ', ...readWhat(l, true)];
  const p = readWhat(l, false);
  if (l.answered.refused) p.push(isCancel(l) ? ', and was cancelled' : ', and was refused');
  return p;
}

export function worldName(worlds: W[], id: string | null | undefined): string | null {
  if (!id) return null;
  return worlds.find((w) => w.id === id)?.name ?? null;
}

/** A connection line's words after its name. */
function connectionTail(l: Line, worlds: W[]): Part[] {
  switch (l.what) {
    case 'connected': return ['connected'];
    case 'disconnected': return ['disconnected'];
    case 'asked': return ['wants to read ', { v: worldName(worlds, l.world) ?? l.world ?? '' }];
    case 'allowed': return ['was allowed'];
    case 'allowed_always': return ['was allowed always'];
    case 'not_now': return ['was told not now'];
  }
  return [String(l.what ?? '')];
}

function elementName(l: Line): string {
  return l.element?.name ?? l.element?.id ?? '';
}

/** A change line's sentence. */
function changeParts(l: Line): Part[] {
  const name: Part = { b: [{ v: elementName(l) }] };
  if (l.what === 'new') return [name, ' added'];
  if (l.what === 'removed') return [name, ' removed'];
  return [name, ' changed'];
}

/** A problem's reason in words (§8.5). */
export const REASON: Record<string, string> = {
  not_json: 'it is not valid JSON',
  too_deep: 'its text is nested more than 200 levels deep',
  number_out_of_range: 'it holds a number too large or too small to read',
  no_id: 'it has no id',
  duplicate: 'another file already holds its id',
  extension: 'its name should end in .json, in small letters',
};
export const FILE_REASONS = new Set(Object.keys(REASON));

/** A problem's sentence (§2g.5). `world` names the world when there is no path. */
export function problemParts(l: Line, world: string): Part[] {
  const r = l.reason ?? '';
  if (FILE_REASONS.has(r)) {
    return fill(SAY.couldNotRead, { file: { v: l.path ?? world } }).concat([' ', REASON[r]]);
  }
  if (r === 'world_unreadable') {
    const d = l.detail ?? null;
    const mis = d && typeof d === 'object' ? (d as Record<string, unknown>).misnamed : undefined;
    const fault = d && typeof d === 'object' ? (d as Record<string, unknown>).worldFault : undefined;
    if (mis && typeof mis === 'object') {
      const m = mis as Record<string, unknown>;
      return fill(SAY.worldMisnamed, { found: { v: str(m.found) ?? '' }, wanted: { v: str(m.wanted) ?? '' } });
    }
    if (typeof fault === 'string' && REASON[fault] && (fault === 'not_json' || fault === 'too_deep' || fault === 'number_out_of_range')) {
      return [SAY.worldFault + REASON[fault] + '.'];
    }
    return [SAY.worldUnreadable];
  }
  if (r === 'same_world_held') return [SAY.sameWorldHeld];
  if (r === 'node_failed') return [SAY.nodeFailed];
  return [{ v: r }];
}

/** One line as drawn: a group of changed files counts as one (§7.7). */
export interface Shown {
  key: number;
  line: Line;
  group: Line[] | null;
  /** a standing problem, drawn at the record's top while it stands */
  stand?: boolean;
}

/**
 * A file that came and settled is one line. A new file makes the service read the whole folder, and its line says it is
 * new; a moment later the same file settles, is read once more, and a second line says "changed". Within five seconds
 * the two are one happening: the first line stands, with the name the file has by then. Newest first, as drawn.
 */
const ECHO_MS = 5000;
export function withoutEchoes(lines: Line[]): Line[] {
  const came = new Map<string, Line>();
  const echo = new Set<number>();
  const now = new Map<number, Line>();
  for (let i = lines.length - 1; i >= 0; i--) {
    const l = lines[i];
    if (l.kind !== 'change' || !l.path) continue;
    const of = `${l.world ?? ''} ${l.path}`;
    if (l.what === 'new') came.set(of, l);
    else if (l.what === 'removed') came.delete(of);
    else {
      const first = came.get(of);
      if (!first || Date.parse(l.at) - Date.parse(first.at) > ECHO_MS) continue;
      echo.add(l.n);
      now.set(first.n, { ...first, element: l.element });
    }
  }
  return echo.size ? lines.filter((l) => !echo.has(l.n)).map((l) => now.get(l.n) ?? l) : lines;
}

/**
 * §7.7: a group starts at a change line and takes the change lines that follow it in the record
 * (consecutive, newest first as drawn) with the same type and `what`, while each is within two
 * seconds of the group's first. It is known by its first line's number (the oldest), so it stays
 * open as it grows.
 */
export function group(lines: Line[], heads?: Set<number>): Shown[] {
  // lines are newest first; a group's "first" is its oldest line, so walk oldest first. A line once
  // drawn as a group's first (or alone) stays one: older lines read later never re-form it.
  const out: Shown[] = [];
  const asc = lines.slice().reverse();
  let cur: Shown | null = null;
  for (const l of asc) {
    if (l.kind === 'change' && cur && cur.line.kind === 'change' && !heads?.has(l.n) && sameGroup(cur.line, l)) {
      if (!cur.group) cur.group = [cur.line];
      cur.group.push(l);
      continue;
    }
    cur = { key: l.n, line: l, group: null };
    out.push(cur);
  }
  if (heads) for (const g of out) heads.add(g.key);
  return out.reverse();
}
function sameGroup(first: Line, l: Line): boolean {
  if (first.what !== l.what) return false;
  if ((first.element?.type ?? '').toLowerCase() !== (l.element?.type ?? '').toLowerCase()) return false;
  const a = Date.parse(first.at);
  const b = Date.parse(l.at);
  return Math.abs(b - a) <= 2000;
}

/** A group's sentence: `<n> <plural> added`, `… changed`, `… removed`. */
export function groupParts(g: Line[]): Part[] {
  const first = g[0];
  const n = g.length;
  const head: Part = { b: [num(n) + ' ', { v: plural(first.element?.type) }] };
  if (first.what === 'new') return [head, ' added'];
  if (first.what === 'removed') return [head, ' removed'];
  return [head, ' changed'];
}

/** Names: at most ten, then `and <n> more`. */
export function namesParts(names: string[], total: number): Part[] {
  const a = names.slice(0, 10);
  const out: Part[] = [];
  a.forEach((n, i) => {
    if (i) out.push(', ');
    out.push({ v: n });
  });
  const more = total - a.length;
  if (more > 0) out.push(' ' + fill(SAY.andMore, { n: more }).map((p) => (typeof p === 'string' ? p : '')).join(''));
  return out;
}

/** What an opened read's `Answered` holds (§2g.4). */
export function answeredParts(l: Line): Part[] {
  const a = l.answered;
  if (!a) return [SAY.notYet];
  const t = hhmm(a.at);
  if (a.refused) {
    if (a.text === null) return [t, ' · ', SAY.cancelled];
    // the refusal's own words, shown whole and wrapped: never cut at 80 (gate 1, B-N8)
    return [t, ' · ', { w: a.text }];
  }
  const what = answeredWhat(l);
  return what ? [t, ' · ', ...what] : [t];
}
function answeredWhat(l: Line): Part[] | null {
  const a = l.answered!;
  if (a.elements === null || a.elements === undefined) return null;
  const n = a.elements;
  if (l.tool === 'search_elements') return [n === 1 ? '1 element' : num(n) + ' elements'];
  if (l.tool === 'get_element' || (l.uri && l.uri.startsWith('onlyworlds://element/'))) {
    // one element: `1 character`; its type from the call, or the address
    const t = arg(l, 'type') ?? (l.uri ? l.uri.slice('onlyworlds://element/'.length).split('/')[0] : undefined);
    if (n === 1) return t ? ['1 ', { v: singular(t) }] : ['1 element'];
    return [num(n) + ' ', { v: t ? plural(t) : 'elements' }];
  }
  if (l.tool === 'list_elements') {
    const t = arg(l, 'type');
    if (n === 1) return ['1 ', { v: singular(t) }];
    return [num(n) + ' ', { v: plural(t) }];
  }
  return n === 1 ? ['1 element'] : [num(n) + ' elements'];
}

/** The quoted form of what an AI app sent: `<name> <version>`, or the name alone. */
/** The name and the version an AI app sent, each a value cut alone (gate 1, B-N2). */
export function clientOf(name: string | null, version: string | null): Part[] | null {
  if (!name) return null;
  return version ? [{ v: name }, ' ', { v: version }] : [{ v: name }];
}

export { connectionTail, changeParts, elementName };
