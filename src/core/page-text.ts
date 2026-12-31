/**
 * A page's blocks laid along its text (DESIGN_SHARING.md #74). Pure.
 *
 * The text (`story`) is the page every person of a shared world has; the blocks are how this machine sets it, and never
 * leave it. Where the two say the same, the blocks are given back as they are. Where they differ, somebody else wrote:
 * the text is right about what is said, the blocks about how it is shown. Then the blocks are found again in the text,
 * paragraph by paragraph:
 *
 *   - a heading or prose block whose paragraphs all stand there together is kept;
 *   - a card, circle, collection, map or chart is found by its line, the name it was saved under (`said`) or its
 *     element's name now first, then in order, so a name somebody changed since is still that card. A line that names
 *     another element of this world is somebody's other card, not a changed name;
 *   - what belongs to no kept block is prose where it stands, or a changed heading in a heading's place, and a line of
 *     a card that one element alone can be is that element's compact card;
 *   - a block that writes nothing stays after its neighbour.
 *
 * Every paragraph of the text is in the result exactly once. The text is untrusted and may be of any length: one that
 * agrees costs a comparison, the search is a table of at most `CELLS`, and past that a walk with a bound on its steps.
 * What the bound leaves unfound is shown as prose; nothing is lost.
 */
import { isHiddenMark } from './hidden-mark';
import { handsOnAsProposed } from './review-mark';
import type { PageBlock } from './sharing';
import type { Element } from './types';

type LineKind = Exclude<PageBlock['kind'], 'heading' | 'prose'>;
/** What a kind's line ends with. Never renamed with a label: it is in the text of every page there is. */
const LINE_END: Record<Exclude<LineKind, 'chart'>, string> = {
  'element-card': ' · element card ]',
  circle: ' · circle knowledge ]',
  collection: ' · collection ]',
  map: ' · map ]',
};
const LINE_ENDS = Object.entries(LINE_END) as [Exclude<LineKind, 'chart'>, string][];
const CHART_LINE = '[ chart ]';

/** Blocks times paragraphs that are still searched whole, and the steps of the walk past that. */
const CELLS = 1_000_000;
const STEPS = 1_000_000;

/** A name on one line: one that holds a line break would part its line in two paragraphs. */
export const onOneLine = (name: string): string =>
  (/[\r\n]/.test(name) ? name.split(/[\r\n]+/).map(part => part.trim()).filter(Boolean).join(' ') : name);

function namesAsTheyAre(b: PageBlock, nameOf: (id: string) => string | null): string | null {
  switch (b.kind) {
    case 'element-card': return nameOf(b.elementId) ?? b.elementId;
    case 'circle': return nameOf(b.knowerId) ?? b.knowerId;
    case 'collection': return b.elementIds.map(id => nameOf(id) ?? id).join(', ');
    case 'map': return nameOf(b.mapId) ?? b.mapId;
    default: return null;
  }
}

/** What a block's line says between its bracket and its kind; null for a chart, a heading and prose. */
export function lineNames(b: PageBlock, nameOf: (id: string) => string | null): string | null {
  const names = namesAsTheyAre(b, nameOf);
  return names === null ? null : onOneLine(names);
}

/** Lines a page saved before 1.164.0 holds in two paragraphs, their name having an empty line in it, that are still put on one. */
const PARTED = 50;

/** The text with those lines on one line, as they are written now. */
function onOneLineEach(text: string, mine: readonly PageBlock[], nameOf: (id: string) => string | null): string {
  let left = PARTED;
  for (const b of mine) {
    if (b.kind === 'heading' || b.kind === 'prose' || b.kind === 'chart') continue;
    const names = withLf(namesAsTheyAre(b, nameOf)!);
    if (!/\n\s*\n/.test(names)) continue;
    if (left-- <= 0) break;
    text = text.split(lineWith(b.kind, names)).join(lineWith(b.kind, onOneLine(names)));
  }
  return text;
}

/** The elements a block's line names. */
const elementsOf = (b: PageBlock): readonly string[] =>
  (b.kind === 'element-card' ? [b.elementId] : b.kind === 'circle' ? [b.knowerId] : b.kind === 'map' ? [b.mapId] : b.kind === 'collection' ? b.elementIds : []);

const lineWith = (kind: Exclude<LineKind, 'chart'>, names: string): string => `[ ${names}${LINE_END[kind]}`;

/** The text one block puts on the page; '' for a prose block with nothing in it. */
export function blockText(b: PageBlock, nameOf: (id: string) => string | null): string {
  if (b.kind === 'heading') return `${b.level === 2 ? '##' : '#'} ${b.text}`;
  if (b.kind === 'prose') return b.markdown.trim();
  return b.kind === 'chart' ? CHART_LINE : lineWith(b.kind, lineNames(b, nameOf)!);
}

// ---------------------------------------------------------------------------
// The world's names.
// ---------------------------------------------------------------------------

interface Names { size: number; byId: Map<string, Element>; byName: Map<string, Element[]> }
const known = new WeakMap<readonly Element[], Names>();

/** The world's elements by id and by name, made once for a list. */
function namesOf(elements: readonly Element[]): Names {
  let names = known.get(elements);
  if (!names || names.size !== elements.length) {
    names = { size: elements.length, byId: new Map(), byName: new Map() };
    for (const e of elements) {
      names.byId.set(e.id, e);
      if (typeof e.name !== 'string' || !e.name) continue;
      const name = onOneLine(e.name);
      const same = names.byName.get(name);
      if (same) same.push(e); else names.byName.set(name, [e]);
    }
    known.set(elements, names);
  }
  return names;
}

// ---------------------------------------------------------------------------
// The text, by paragraphs.
// ---------------------------------------------------------------------------

export interface Paragraph { from: number; to: number; says: string }

/** The paragraphs of a text whose line ends are LF; what one says leaves out the white space at its lines' ends. */
export function paragraphsOf(text: string): Paragraph[] {
  const out: Paragraph[] = [];
  let lines: string[] = [];
  let [from, to] = [0, 0];
  const close = (): void => {
    if (lines.length > 0) out.push({ from, to, says: lines.join('\n') });
    lines = [];
  };
  for (let at = 0; at <= text.length;) {
    const nl = text.indexOf('\n', at);
    const end = nl < 0 ? text.length : nl;
    const line = text.slice(at, end).trimEnd();
    if (!line) close();
    else {
      if (lines.length === 0) from = at;
      lines.push(line);
      to = at + line.length;
    }
    at = end + 1;
  }
  close();
  return out;
}

export const withLf = (text: string): string => (text.includes('\r') ? text.replace(/\r\n?/g, '\n') : text);

/** Whether two texts say the same, white space at their lines' ends and the number of empty lines aside. */
export function saysSame(a: string, b: string): boolean {
  if (a === b) return true;
  const [mine, theirs] = [a, b].map(text => paragraphsOf(withLf(text)));
  return mine.length === theirs.length && mine.every((p, i) => p.says === theirs[i].says);
}

/** A paragraph read as a block's line. */
export function lineOf(says: string): { kind: LineKind; name: string } | null {
  if (says === CHART_LINE) return { kind: 'chart', name: '' };
  if (!says.startsWith('[ ') || !says.endsWith(' ]')) return null;
  for (const [kind, end] of LINE_ENDS) {
    if (says.endsWith(end) && says.length >= 2 + end.length) return { kind, name: onOneLine(says.slice(2, says.length - end.length)) };
  }
  return null;
}

/** A single line a heading block writes. */
const isHeadingLine = (says: string): boolean => /^##?(?: |$)/.test(says) && !says.includes('\n');

// ---------------------------------------------------------------------------
// Laying.
// ---------------------------------------------------------------------------

export interface LaidPage {
  blocks: PageBlock[];
  /** The blocks are the ones given, all of them and in their order: the text says what they say. */
  same: boolean;
}

/** One block to be found: the paragraphs it writes, and for one with a line the names that line may hold. */
interface Unit { block: PageBlock; text: string; says: number[]; line: LineKind | null; names: string[] }

/**
 * `mine` along `story`. `pageId` names the first prose of a page that has no blocks here, so an edit finds it again;
 * `elements` is the world, for the names.
 */
export function layAlong(mine: PageBlock[], story: string, pageId: string, elements: readonly Element[]): LaidPage {
  if (!story.trim()) return { blocks: mine, same: true };
  const whole: LaidPage = { blocks: [{ id: `story-${pageId}`, kind: 'prose', markdown: story, richtextJson: null }], same: false };
  if (mine.length === 0 && !story.includes(LINE_END['element-card'])) return whole;
  const world = namesOf(elements);
  const nameOf = (id: string): string | null => world.byId.get(id)?.name || null;
  const written = mine.map(b => blockText(b, nameOf));
  if (mine.length > 0 && standsWritten(mine, written, story)) return { blocks: mine, same: true };

  const text = onOneLineEach(withLf(story), mine, nameOf);
  const paragraphs = paragraphsOf(text);
  const count = paragraphs.length;
  const ids = new Map<string, number>();
  const idOf = (says: string): number => { let id = ids.get(says); if (id === undefined) ids.set(says, id = ids.size); return id; };
  const says = paragraphs.map(p => idOf(p.says));
  const lines = paragraphs.map(p => lineOf(p.says));
  const units = mine.map((block, i): Unit => {
    const line = block.kind === 'heading' || block.kind === 'prose' ? null : block.kind;
    const now = lineNames(block, nameOf);
    const said = 'said' in block ? block.said : undefined;
    return { block, text: written[i], says: paragraphsOf(withLf(written[i])).map(p => idOf(p.says)), line, names: [...new Set([said ?? now, now])].filter((n): n is string => n !== null) };
  });
  /**
   * A line that says another element of this world than this block's: somebody's other card, whatever its type, since a
   * line says none. A page saved before 1.164.0 does not say what the line was: there only a name nobody has is a new one.
   */
  const ofAnother = (u: Unit, name: string): boolean => {
    const named = world.byName.get(name);
    if (!named) return false;
    if ('said' in u.block && u.block.said !== undefined) return true;
    const own = elementsOf(u.block);
    return own.length > 0 && named.some(e => !own.includes(e.id));
  };
  const exact = (u: Unit, j: number): boolean => lines[j]?.kind === u.line && (u.line === 'chart' || u.names.includes(lines[j]!.name));
  const mayBe = (u: Unit, j: number): boolean => lines[j]?.kind === u.line && !ofAnother(u, lines[j]!.name);

  if (standsInOrder(units, says, lines, exact, mayBe)) return { blocks: mine, same: true };

  /** The paragraph each block begins at, or -1; and the block each paragraph is taken by, or -1. */
  const at = new Int32Array(units.length).fill(-1);
  const taken = new Int32Array(count).fill(-1);
  const take = (i: number, j: number, long: number): void => { at[i] = j; taken.fill(i, j, j + long); };
  /** Those found in the order both have: what stands between two of them in the text is in the place of what stood between them here. */
  const inOrder = new Uint8Array(units.length);

  const wanted = units.map((_, i) => i).filter(i => units[i].line !== null || units[i].says.length > 0);
  if (wanted.length * count <= CELLS) {
    for (const [i, j] of longestRun(wanted.map(i => units[i]), says, exact)) { take(wanted[i], j, long(units[wanted[i]])); inOrder[wanted[i]] = 1; }
  }
  findMoved(units, wanted, says, lines, at, taken, take, inOrder, wanted.length * count > CELLS);

  // A name that changed: between the same neighbours first, then anywhere, in order.
  for (const gap of gapsOf(units.length, count, at, inOrder, units)) {
    let j = gap.from;
    for (let i = gap.first; i < gap.end; i++) {
      if (units[i].line === null || at[i] >= 0) continue;
      let k = j;
      while (k < gap.to && (taken[k] >= 0 || !mayBe(units[i], k))) k++;
      if (k < gap.to) { take(i, k, 1); inOrder[i] = 1; j = k + 1; }
    }
  }
  const free = new Map<LineKind, number[]>();
  lines.forEach((l, j) => { if (l && taken[j] < 0) { const of = free.get(l.kind); if (of) of.push(j); else free.set(l.kind, [j]); } });
  const next = new Map<LineKind, number>();
  units.forEach((u, i) => {
    if (u.line === null || at[i] >= 0) return;
    const of = free.get(u.line) ?? [];
    const n = next.get(u.line) ?? 0;
    // One that is another element's stays free, and this block has no line of its own.
    if (n < of.length && mayBe(u, of[n])) { take(i, of[n], 1); }
    if (n < of.length) next.set(u.line, n + 1);
  });

  // A changed heading in a heading's place.
  const instead = new Map<number, PageBlock>();
  for (const gap of gapsOf(units.length, count, at, inOrder, units)) {
    const headings: number[] = [];
    const inProse = new Set<number>();
    for (let i = gap.first; i < gap.end; i++) {
      if (at[i] >= 0) continue;
      if (units[i].block.kind === 'heading') headings.push(i);
      else if (units[i].line === null) for (const id of units[i].says) inProse.add(id);
    }
    if (headings.length === 0) continue;
    const put: number[] = [];
    for (let j = gap.from; j < gap.to; j++) if (taken[j] < 0 && isHeadingLine(paragraphs[j].says) && !inProse.has(says[j])) put.push(j);
    if (put.length !== headings.length) continue;
    headings.forEach((i, n) => {
      const line = paragraphs[put[n]].says;
      const level = line.startsWith('##') ? 2 : 1;
      instead.set(i, { ...units[i].block, text: line.slice(level + 1), level } as PageBlock);
      take(i, put[n], 1);
      inOrder[i] = 1;
    });
  }

  // What is left is prose where it stands, or a card. A gap that one prose block of mine stood in keeps its id.
  const cards = new Map<number, string>();
  lines.forEach((l, j) => {
    if (taken[j] >= 0 || l?.kind !== 'element-card') return;
    const named = world.byName.get(l.name);
    if (named?.length === 1 && named[0].id !== pageId && !isHiddenMark(named[0]) && !handsOnAsProposed(named[0])) cards.set(j, named[0].id);
  });
  if (mine.length === 0 && cards.size === 0) return whole;
  const stands = (j: number): boolean => taken[j] < 0 && !cards.has(j);
  const heir = new Map<number, number>();
  for (const gap of gapsOf(units.length, count, at, inOrder, units)) {
    let one = -1;
    let several = false;
    for (let i = gap.first; i < gap.end; i++) {
      if (at[i] >= 0 || units[i].block.kind !== 'prose' || units[i].says.length === 0) continue;
      several = one >= 0;
      if (several) break;
      one = i;
    }
    if (one < 0 || several) continue;
    const was = new Set(units[one].says);
    let begins = -1;
    let to = -1;
    for (let j = gap.from; j < gap.to; j++) {
      if (!stands(j)) continue;
      if (j === gap.from || !stands(j - 1)) begins = j;
      if (to < 0) to = begins;
      if (was.has(says[j])) { to = begins; break; }
    }
    if (to >= 0) heir.set(to, one);
  }

  // Made from what the block says, so the same reading gives the same id and an edit finds it again.
  const used = new Set(mine.map(b => b.id));
  const tried = new Map<string, number>();
  const newId = (kind: string, from: string): string => {
    const id = `${kind}-${hashOf(from)}`;
    let n = tried.get(id) ?? 1;
    while (used.has(n === 1 ? id : `${id}-${n}`)) n++;
    tried.set(id, n + 1);
    const free = n === 1 ? id : `${id}-${n}`;
    used.add(free);
    return free;
  };
  let firstProse = mine.length === 0;
  const laid: { unit: number; block: PageBlock }[] = [];
  for (let j = 0; j < count;) {
    const i = taken[j];
    if (i >= 0) {
      laid.push({ unit: i, block: instead.get(i) ?? mine[i] });
      j += Math.max(1, long(units[i]));
      continue;
    }
    const card = cards.get(j);
    if (card !== undefined) {
      laid.push({ unit: -1, block: { id: newId('card', paragraphs[j].says), kind: 'element-card', elementId: card, variant: 'compact', fields: [] } });
      j++;
      continue;
    }
    let end = j + 1;
    while (end < count && stands(end) && !heir.has(end)) end++;
    const markdown = text.slice(paragraphs[j].from, paragraphs[end - 1].to);
    const was = heir.get(j);
    const id = was !== undefined ? mine[was].id : firstProse ? `story-${pageId}` : newId('text', markdown);
    if (was === undefined) firstProse = false;
    laid.push({ unit: was ?? -1, block: { id, kind: 'prose', markdown, richtextJson: null } });
    j = end;
  }

  // A block that writes nothing stays after the neighbour that is still there.
  const there = new Set(laid.map(l => l.unit));
  const after = new Map<number, PageBlock[]>();
  let last = -1;
  units.forEach((u, i) => {
    if (there.has(i)) last = i;
    else if (u.line === null && u.says.length === 0) { const beside = after.get(last); if (beside) beside.push(u.block); else after.set(last, [u.block]); }
  });
  const blocks = [...(after.get(-1) ?? []), ...laid.flatMap(l => [l.block, ...(l.unit >= 0 ? after.get(l.unit) ?? [] : [])])];
  return { blocks, same: blocks.length === mine.length && blocks.every((b, i) => b === mine[i]) };
}

/** Paragraphs a found block takes. */
const long = (u: Unit): number => (u.line !== null ? 1 : u.says.length);

/** The text is, letter for letter, what the blocks write, each line with the name it was saved under or the one of now. */
function standsWritten(mine: readonly PageBlock[], written: readonly string[], story: string): boolean {
  let pos = 0;
  for (let i = 0; i < mine.length; i++) {
    if (!written[i]) continue;
    if (pos > 0) {
      if (!story.startsWith('\n\n', pos)) return false;
      pos += 2;
    }
    const b = mine[i];
    if ('said' in b && b.said !== undefined) {
      const line = lineWith(b.kind, b.said);
      if (story.startsWith(line, pos)) { pos += line.length; continue; }
    }
    if (!story.startsWith(written[i], pos)) return false;
    pos += written[i].length;
  }
  return pos === story.length;
}

/**
 * The blocks stand in the text one after the other with nothing between, a line's name aside: it was changed since. On
 * a page not saved since a line's name is kept with its block, that is nearly all there is to go by; only names that
 * are each other's, a page whose cards somebody moved, and one that another element has (`mayBe`) are no renamed ones.
 */
function standsInOrder(
  units: readonly Unit[], says: readonly number[], lines: readonly ReturnType<typeof lineOf>[],
  exact: (u: Unit, j: number) => boolean, mayBe: (u: Unit, j: number) => boolean,
): boolean {
  let j = 0;
  const changed: string[] = [];
  const theirs = new Set<string>();
  for (const u of units) {
    if (u.line === null) {
      for (const id of u.says) if (says[j++] !== id) return false;
    } else {
      if (j >= says.length || !mayBe(u, j) && !exact(u, j)) return false;
      if (!exact(u, j)) { changed.push(`${u.line} ${lines[j]!.name}`); for (const n of u.names) theirs.add(`${u.line} ${n}`); }
      j++;
    }
  }
  return j === says.length && (changed.length === 0 || changed.some(n => !theirs.has(n)));
}

/** Where a run of paragraphs begins in the text, at every place (Knuth, Morris and Pratt: one pass, whatever repeats). */
function placesOf(run: readonly number[], says: readonly number[]): number[] {
  const back = new Int32Array(run.length);
  for (let i = 1, k = 0; i < run.length; i++) {
    while (k > 0 && run[i] !== run[k]) k = back[k - 1];
    if (run[i] === run[k]) k++;
    back[i] = k;
  }
  const out: number[] = [];
  for (let j = 0, k = 0; j < says.length; j++) {
    while (k > 0 && says[j] !== run[k]) k = back[k - 1];
    if (says[j] === run[k]) k++;
    if (k === run.length) { out.push(j - k + 1); k = back[k - 1]; }
  }
  return out;
}

/** The blocks that stand in the text in the order they have here, with the most paragraphs between them: block, place. */
function longestRun(units: readonly Unit[], says: readonly number[], exact: (u: Unit, j: number) => boolean, worth: (i: number) => number = i => long(units[i])): [number, number][] {
  const wide = says.length + 1;
  const stands = new Uint8Array(units.length * wide);
  units.forEach((u, i) => {
    if (u.line === null) for (const j of placesOf(u.says, says)) stands[i * wide + j] = 1;
    else for (let j = 0; j < says.length; j++) if (exact(u, j)) stands[i * wide + j] = 1;
  });
  const best = new Int32Array((units.length + 1) * wide);
  for (let i = units.length - 1; i >= 0; i--) {
    const [n, w] = [long(units[i]), worth(i)];
    for (let j = says.length - 1; j >= 0; j--) {
      const here = i * wide + j;
      let most = Math.max(best[here + wide], best[here + 1]);
      if (stands[here]) most = Math.max(most, w + best[here + wide + n]);
      best[here] = most;
    }
  }
  const out: [number, number][] = [];
  for (let i = 0, j = 0; i < units.length && j < says.length;) {
    const here = i * wide + j;
    const n = long(units[i]);
    if (stands[here] && best[here] === worth(i) + best[here + wide + n]) { out.push([i, j]); i++; j += n; }
    else if (best[here] === best[here + wide]) i++;
    else j++;
  }
  return out;
}

/**
 * For each of `a`, where it stands in `b`, or -1: the longest run both have in one order. What both begin and end with
 * is set aside; what is left past `CELLS` is parted at what stands once in each. Of two that crossed, one in `first`
 * (from, to) counts as the one that stayed.
 */
export function inOneOrder(a: readonly number[], b: readonly number[], first: readonly [number, number] = [0, 0]): Int32Array {
  const to = new Int32Array(a.length).fill(-1);
  let room = CELLS;
  const lay = (from: number, end: number, at: number, stop: number, part: boolean): void => {
    while (from < end && at < stop && a[from] === b[at]) to[from++] = at++;
    while (from < end && at < stop && a[end - 1] === b[stop - 1]) to[--end] = --stop;
    if (from === end || at === stop) return;
    const cells = (end - from) * (stop - at);
    if (cells <= room) {
      room -= cells;
      const units = a.slice(from, end).map((id): Unit => ({ block: ONE, text: '', says: [id], line: null, names: [] }));
      for (const [i, j] of longestRun(units, b.slice(at, stop), () => false, i => (from + i >= first[0] && from + i < first[1] ? 1001 : 1000))) to[from + i] = at + j;
      return;
    }
    if (!part) return;
    let [i, j] = [from, at];
    for (const [x, y] of onceInEach(a, b, from, end, at, stop)) { lay(i, x, j, y, false); to[x] = y; i = x + 1; j = y + 1; }
    lay(i, end, j, stop, false);
  };
  lay(0, a.length, 0, b.length, true);
  return to;
}
const ONE: PageBlock = { id: '', kind: 'prose', markdown: '' };

/** What stands once in each part, as many as stand in one order. */
function onceInEach(a: readonly number[], b: readonly number[], from: number, end: number, at: number, stop: number): [number, number][] {
  const count = (list: readonly number[], first: number, last: number): Map<number, number> => {
    const once = new Map<number, number>();
    for (let i = first; i < last; i++) once.set(list[i], once.has(list[i]) ? -1 : i);
    return once;
  };
  const [inA, inB] = [count(a, from, end), count(b, at, stop)];
  const found: [number, number][] = [];
  for (const [id, x] of inA) { const y = inB.get(id) ?? -1; if (x >= 0 && y >= 0) found.push([x, y]); }
  // The longest rising run of their places: `ends[n]` ends the lowest run of n + 1.
  const ends: number[] = [];
  const before = new Int32Array(found.length).fill(-1);
  found.forEach(([, y], k) => {
    let [lo, hi] = [0, ends.length];
    while (lo < hi) { const mid = (lo + hi) >> 1; if (found[ends[mid]][1] < y) lo = mid + 1; else hi = mid; }
    if (lo > 0) before[k] = ends[lo - 1];
    ends[lo] = k;
  });
  const out: [number, number][] = [];
  for (let k = ends.length > 0 ? ends[ends.length - 1] : -1; k >= 0; k = before[k]) out.push(found[k]);
  return out.reverse();
}

/**
 * The blocks not found yet, wherever they stand whole: somebody moved them. On a page too long to search as a table
 * (`long`) every block is found this way, and one that stands after the one before it counts as in order.
 */
function findMoved(
  units: readonly Unit[], wanted: readonly number[], says: readonly number[], lines: readonly ReturnType<typeof lineOf>[],
  at: Int32Array, taken: Int32Array, take: (i: number, j: number, long: number) => void, inOrder: Uint8Array, all: boolean,
): void {
  if (wanted.every(i => at[i] >= 0)) return;
  const places = new Map<string | number, number[]>();
  const put = (key: string | number, j: number): void => { const p = places.get(key); if (p) p.push(j); else places.set(key, [j]); };
  says.forEach((id, j) => { put(id, j); if (lines[j]) put(`${lines[j]!.kind} ${lines[j]!.name}`, j); });
  /** How many places of a key are behind: taken, or found no use for. */
  const behind = new Map<string | number, number>();
  let steps = 0;
  let ahead = 0;
  for (const i of wanted) {
    if (at[i] >= 0) continue;
    const u = units[i];
    const n = long(u);
    const keys = u.line === 'chart' ? ['chart '] : u.line !== null ? u.names.map(name => `${u.line} ${name}`) : [u.says[0]];
    found: for (const key of keys) {
      const all = places.get(key) ?? [];
      let k = behind.get(key) ?? 0;
      while (k < all.length && taken[all[k]] >= 0) k++;
      behind.set(key, k);
      for (; k < all.length && steps < STEPS; k++) {
        const j = all[k];
        let same = 0;
        while (same < n && j + same < says.length && taken[j + same] < 0 && (u.line !== null || says[j + same] === u.says[same])) same++;
        steps += same + 1;
        if (same < n) continue;
        take(i, j, n);
        break found;
      }
    }
    if (all && at[i] >= ahead) { inOrder[i] = 1; ahead = at[i] + n; }
  }
}

interface Gap { first: number; end: number; from: number; to: number }

/** Between each two blocks that stand in order: the blocks that stood there (`first` to `end`), and the paragraphs that do. */
function gapsOf(blocks: number, count: number, at: Int32Array, inOrder: Uint8Array, units: readonly Unit[]): Gap[] {
  const out: Gap[] = [];
  let [first, from] = [0, 0];
  for (let i = 0; i <= blocks; i++) {
    if (i < blocks && !inOrder[i]) continue;
    const to = i < blocks ? at[i] : count;
    out.push({ first, end: i, from, to });
    if (i < blocks) { first = i + 1; from = at[i] + long(units[i]); }
  }
  return out;
}

function hashOf(text: string): string {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}
