/**
 * "24 values left as yours", opened: a block for each, yours above and the new one below, and a
 * tick to take the new one. The plan holds what is ticked and what a tick does (`import/take-new.ts`); this
 * draws it, and moves its boxes when the plan was made anew. What may not be ticked stands under the blocks
 * as a plain line with its reason, and without the text the import has for it.
 *
 * Every text here is somebody's: it is escaped, runs in a `bdi` of its own, reads without ids, and is drawn
 * in part when it is long.
 */
import { escapeText } from '../core/dom-utils';
import { humanizeFieldName } from '../core/field-name';
import { headWithoutHalfAddress, startOutsideAddress, withoutAddresses } from '../core/ow-links';
import { nameOrUnnamed } from '../core/type-words';
import { relationFieldsFor } from '../editor/field-schema';
import { isEmptyValue } from '../import/add-to';
import { isUuid } from '../import/normalize';
import type { BesideField, Differ, WhyNot } from '../import/take-new';
import type { ImportPlan } from '../import/types';
import { DIFF_CAP, whereTheyPart, wordDiff, type Run } from '../import/word-diff';
import { andList, fieldInLine } from './import-review';

/** What stands opened, kept by the room, so a review drawn anew stands as it stood. */
export interface PairsOpen { whole: Set<string>; all: boolean }
export const noPairsOpen = (): PairsOpen => ({ whole: new Set(), all: false });

/** Blocks drawn before a press asks for the rest. */
export const FIRST_PAIRS = 50;
/** Up to here a text is short: about four lines on a phone. The short ones come first. */
const SHORT = 200;
/** What is drawn of a text that is cut; the style cuts it at four lines. */
const WINDOW = 640;
/** A cut text begins near its first difference when that stands further in than this. */
const NEAR = 140;
/** Up to here a text is on the page whole at any width, and is not cut to begin near what differs. */
const FITS = 160;
/** Words before that difference, in characters; and before it in a text opened whole that is too long to draw. */
const BEFORE = 60;
const BEFORE_WHOLE = 500;
/** What is drawn of a value that stays beside a tick. */
const STAYS_SHOWN = 120;

export interface PairsOpts {
  plan: ImportPlan;
  nameOf: (id: string) => string;
  open: PairsOpen;
  disabled: boolean;
  /** These lines are ticked, or not any more. */
  onTick: (lines: readonly Differ[], on: boolean) => void;
}
export interface PairsView {
  /** The plan was made anew after a tick: the same lines, other boxes. */
  follow: (plan: ImportPlan) => void;
}

const WHY: Record<WhyNot, string> = {
  view: '',
  known: 'kept here by its name only, for links',
  name: 'names stay as they are',
  mark: 'a mark that says what it is or who sees it, and an import does not change those',
  loop: 'it would stand under itself',
  hidden: 'hidden in this import',
  proposed: 'proposed in this import',
  kind: 'not a value this field takes',
  part: 'it goes with a field that was not brought in',
  other: 'another entry of this import is used',
  order: 'the start would come after the end',
  editor: 'yours is only in the writing room',
  calendar: 'a calendar that is here stays',
  dates: 'dates here were written without it',
};
const fieldOf = (d: Differ, field: string): string => (d.type === 'world' && field === 'image_url' ? 'image' : fieldInLine(field));
const nameOf = (d: Differ): string => (d.type === 'world' ? (d.name || 'This world') : nameOrUnnamed({ type: d.type, name: d.name }, { start: true }));

/** One line per element: its name, and the fields of it that stay, each with its reason. */
export function plainLines(lines: readonly Differ[]): string[] {
  const byElement = new Map<string, { name: string; fields: string[] }>();
  for (const d of lines) {
    const at = `${d.type}|${d.id}`;
    const line = byElement.get(at) ?? { name: nameOf(d), fields: [] };
    byElement.set(at, line);
    const why = d.why === 'mark' && d.fields[0].field === 'hidden' ? 'who sees it stays as it is' : d.why ? WHY[d.why] : '';
    line.fields.push(fieldOf(d, d.fields[0].field) + (why ? ` (${why})` : ''));
  }
  return [...byElement.values()].map(l => `<bdi>${escapeText(l.name)}</bdi>: ${escapeText(l.fields.join(', '))}`);
}

/** A value in words, whole; the addresses in a text are still in it. */
function sayValue(value: unknown, nameAt: (id: string) => string, isLink: boolean): string {
  if (isEmptyValue(value)) return '(empty)';
  if (isLink) return (Array.isArray(value) ? value : [value]).map(v => (typeof v === 'string' ? nameAt(v) : sayValue(v, nameAt, false))).join(', ');
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  if (Array.isArray(value) && value.every(v => typeof v !== 'object')) return value.map(v => (isUuid(v) ? nameAt(v) : String(v))).join(', ');
  return typeof value === 'object' ? JSON.stringify(value, (_k, v) => (isUuid(v) ? nameAt(v) : v)) : String(value);
}

interface Both { mine: string; theirs: string }
/** Both sides in words, whole. */
function sayBoth(d: Differ, nameAt: (id: string) => string): Both {
  const links = linksOf(d);
  const side = (which: 'mine' | 'theirs'): string => d.fields.map(f => {
    const words = sayValue(f[which], nameAt, links.has(f.field));
    return d.fields.length > 1 ? `${fieldOf(d, f.field)} ${words}` : words;
  }).join(', ');
  return { mine: side('mine'), theirs: side('theirs') };
}
const linksOf = (d: Differ): Set<string> => (d.type === 'world' ? new Set() : new Set(relationFieldsFor(d.type).map(r => r.diskField)));

/**
 * One side of a block, as it is drawn: `before` counts the characters left out at its start, the same in both
 * sides, and `more` those left out at its end, which are not drawn even when it is opened. `from`: where it begins when it is cut.
 */
interface Side { text: string; before: number; more: number; runs: readonly Run[]; from: number }
interface Pair { mine: Side; theirs: Side; sameWords: boolean }

/** Where to begin so that some words stand before a place: at a word's start, where there is one near. */
function beginBefore(text: string, at: number, words: number): number {
  const want = Math.max(0, at - words);
  const space = text.lastIndexOf(' ', want);
  return space >= 0 && want - space <= 80 ? space + 1 : want;
}

function read(d: Differ, said: Both, nameAt: (id: string) => string): Pair {
  const long = said.mine.length > DIFF_CAP || said.theirs.length > DIFF_CAP;
  // Of a text too long to draw, the part around what differs.
  const part = long ? whereTheyPart(said.mine, said.theirs) : null;
  const side = (text: string, at: number): Side => {
    const before = at > DIFF_CAP / 2 ? startOutsideAddress(text, beginBefore(text, at, BEFORE_WHOLE)) : 0;
    const drawn = headWithoutHalfAddress(text.slice(before), DIFF_CAP);
    return { text: withoutAddresses(drawn, nameAt), before, more: text.length - before - drawn.length, runs: [], from: 0 };
  };
  const [mine, theirs] = [side(said.mine, part?.[0] ?? 0), side(said.theirs, part?.[1] ?? 0)];
  const diff = long || d.fields.length > 1 ? null : wordDiff(mine.text, theirs.text);
  if (diff) { mine.runs = diff.mine; theirs.runs = diff.theirs; }
  // Both begin near the first place they differ, so that nobody reads the same words twice.
  const first = whereTheyPart(mine.text, theirs.text);
  if (first) {
    for (const [s, at] of [[mine, first[0]], [theirs, first[1]]] as const) {
      if (at > NEAR && s.text.length > FITS) s.from = beginBefore(s.text, at, BEFORE);
    }
  }
  return { mine, theirs, sameWords: !long && d.fields.length === 1 && first === null };
}

/** From a place in the text to another, escaped, with the words that differ marked. */
function markedHtml(text: string, runs: readonly Run[], from: number, to: number): string {
  let out = '';
  let at = from;
  for (const [a, b] of runs) {
    if (b <= at || a >= to) continue;
    const [start, end] = [Math.max(a, at), Math.min(b, to)];
    out += `${escapeText(text.slice(at, start))}<mark>${escapeText(text.slice(start, end))}</mark>`;
    at = end;
  }
  return out + escapeText(text.slice(at, to));
}

const isCut = (s: Side): boolean => s.from > 0 || s.before > 0 || s.text.length - s.from > WINDOW || s.more > 0;
function sideHtml(s: Side, whole: boolean): string {
  if (whole) return `${s.before ? `<span class="is-dim">(The first ${s.before.toLocaleString('en')} characters are the same)</span> ` : ''}<bdi>${s.before ? '…' : ''}${markedHtml(s.text, s.runs, 0, s.text.length)}${s.more ? '…' : ''}</bdi>${s.more ? ` <span class="is-dim">(${s.more.toLocaleString('en')} more characters)</span>` : ''}`;
  const to = Math.min(s.text.length, s.from + WINDOW);
  return `<bdi>${s.from > 0 || s.before > 0 ? '…' : ''}${markedHtml(s.text, s.runs, s.from, to)}${to < s.text.length || s.more ? '…' : ''}</bdi>`;
}

export function mountPairs(host: HTMLElement, opts: PairsOpts): PairsView {
  const { nameOf: nameAt, open, disabled } = opts;
  let byKey = new Map(opts.plan.differs.map(d => [d.key, d]));
  const free = opts.plan.differs.filter(d => !d.why);
  const said = new Map(free.map(d => [d.key, sayBoth(d, nameAt)]));
  const isShort = (d: Differ): boolean => { const s = said.get(d.key)!; return s.mine.length <= SHORT && s.theirs.length <= SHORT; };
  const order = [...free.filter(isShort), ...free.filter(d => !isShort(d))];
  /** What differs between the two is read when a block is drawn. */
  const pairs = new Map<string, Pair>();
  const pairOf = (d: Differ): Pair => { let p = pairs.get(d.key); if (!p) pairs.set(d.key, p = read(d, said.get(d.key)!, nameAt)); return p; };
  const plain = plainLines(opts.plan.differs.filter(d => d.why));

  const loopWords = (d: Differ): string => `As things stand, this would put <bdi>${escapeText(nameOf(d))}</bdi> under itself, so yours stays.`;
  const headOf = (d: Differ): string => `<bdi>${escapeText(nameOf(d))}</bdi>: ${escapeText(andList(d.fields.map(f => fieldOf(d, f.field))))}`;
  const rowHtml = (d: Differ, p: Pair, side: 'mine' | 'theirs', label: string): string =>
    `<div class="atlas-import-pair-side is-${side}"><dt>${label}</dt><dd><div class="atlas-import-pair-text${open.whole.has(d.key) ? '' : ' is-cut'}" data-side="${side}">${sideHtml(p[side], open.whole.has(d.key))}</div></dd></div>`;
  /** The rest of a statement the import says only a part of: what stays beside the new one, if it is taken. */
  const staysHtml = (d: Differ): string => {
    const links = linksOf(d);
    const line = (shown: BesideField['shown'], one: string, many: string): string => {
      const rest = d.beside.filter(b => b.shown === shown);
      if (rest.length === 0) return '';
      const said = rest.map((b, i) => {
        const words = withoutAddresses(headWithoutHalfAddress(sayValue(b.now, nameAt, links.has(b.field)), STAYS_SHOWN + 200), nameAt);
        return `${i === 0 ? humanizeFieldName(b.field) : fieldOf(d, b.field)} ${words.length > STAYS_SHOWN ? `${words.slice(0, STAYS_SHOWN)}…` : words}`;
      });
      return `<p class="atlas-import-pair-note is-quiet" data-role="pair-stays"><bdi>${escapeText(andList(said))}</bdi> ${rest.length === 1 ? one : many}.</p>`;
    };
    return line('stays', 'stays', 'stay') + line('comes', 'comes in too', 'come in too');
  };
  const pairHtml = (d: Differ, at: number): string => {
    const p = pairOf(d);
    const whole = open.whole.has(d.key);
    return `<li class="atlas-import-pair${d.taken ? ' is-taken' : ''}" data-pair="${escapeText(d.key)}">
      <p class="atlas-import-pair-head" id="imp-pair-${at}">${headOf(d)}</p>
      <dl>${rowHtml(d, p, 'mine', 'Yours')}${rowHtml(d, p, 'theirs', 'New')}</dl>
      ${staysHtml(d)}
      ${p.sameWords ? '<p class="atlas-import-pair-note">Only spaces or links differ.</p>' : ''}
      ${d.others ? '<p class="atlas-import-pair-note" data-role="pair-others">This import says something else here too. This is the first.</p>' : ''}
      <p class="atlas-import-pair-note" data-role="pair-note" ${d.ticked && !d.taken ? '' : 'hidden'}>${loopWords(d)}</p>
      <div class="atlas-import-pair-foot">
        <label><input type="checkbox" data-take="${escapeText(d.key)}" aria-labelledby="imp-take-${at} imp-pair-${at}" ${d.ticked ? 'checked' : ''} ${disabled ? 'disabled' : ''}/> <span id="imp-take-${at}">Take the new one</span></label>
        <button type="button" class="atlas-btn-link" data-action="pair-whole" data-whole="${escapeText(d.key)}" aria-expanded="${whole}" aria-describedby="imp-pair-${at}" ${whole || isCut(p.mine) || isCut(p.theirs) ? '' : 'hidden'}>${whole ? 'Show less' : 'Show the whole text'}</button>
      </div>
    </li>`;
  };
  const allTicked = (): boolean => order.every(d => byKey.get(d.key)?.ticked);
  const allWords = (): string => (allTicked() ? 'Keep all of yours' : 'Take all the new ones');

  const drawn = open.all ? order.length : Math.min(order.length, FIRST_PAIRS);
  host.innerHTML = `
    ${order.length > 1 ? `<button type="button" class="atlas-btn-ghost atlas-import-take-all" data-action="take-all" ${disabled ? 'disabled' : ''}>${allWords()}</button>` : ''}
    ${order.length ? `<ul class="atlas-import-pairs">${order.slice(0, drawn).map(pairHtml).join('')}</ul>` : ''}
    ${drawn < order.length ? `<button type="button" class="atlas-btn-link atlas-import-pairs-rest" data-action="pairs-rest">Show the other ${(order.length - drawn).toLocaleString('en')}</button>` : ''}
    ${plain.length ? `${order.length ? '<p class="atlas-import-pairs-stay">These stay as yours:</p>' : ''}<ul class="atlas-import-left" data-role="left-plain">${plain.map(l => `<li>${l}</li>`).join('')}</ul>` : ''}`;
  const list = host.querySelector<HTMLElement>('.atlas-import-pairs');

  /** The style cuts a text at four lines, wherever those end on this screen: the press stands where something is cut. */
  const measure = (): void => {
    const cut = [...(list?.children ?? [])].map(li => [...li.querySelectorAll<HTMLElement>('.is-cut')].some(t => t.scrollHeight > t.clientHeight + 1));
    [...(list?.children ?? [])].forEach((li, i) => {
      const key = (li as HTMLElement).dataset.pair!;
      const p = pairs.get(key)!;
      li.querySelector<HTMLElement>('[data-action="pair-whole"]')!.hidden = !(open.whole.has(key) || cut[i] || isCut(p.mine) || isCut(p.theirs));
    });
  };
  if (list) {
    measure();
    if (typeof ResizeObserver !== 'undefined') {
      let width = list.clientWidth;
      new ResizeObserver(() => { if (list.clientWidth !== width) { width = list.clientWidth; measure(); } }).observe(list);
    }
  }

  host.addEventListener('change', e => {
    const box = e.target as HTMLInputElement;
    const d = byKey.get(box.dataset.take ?? '');
    if (d) opts.onTick([d], box.checked);
  });
  host.addEventListener('click', e => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
    const action = btn?.dataset.action;
    if (!btn || !list) return;
    if (action === 'take-all') opts.onTick(order.map(d => byKey.get(d.key)!).filter(Boolean), !allTicked());
    else if (action === 'pair-whole') {
      const key = btn.dataset.whole!;
      const whole = !open.whole.has(key);
      if (whole) open.whole.add(key); else open.whole.delete(key);
      const li = btn.closest('li')!;
      for (const side of ['mine', 'theirs'] as const) {
        const text = li.querySelector<HTMLElement>(`[data-side="${side}"]`)!;
        text.classList.toggle('is-cut', !whole);
        text.innerHTML = sideHtml(pairs.get(key)![side], whole);
      }
      btn.setAttribute('aria-expanded', String(whole));
      btn.textContent = whole ? 'Show less' : 'Show the whole text';
      // A long text closed again leaves its block where the person was reading.
      if (!whole) li.scrollIntoView?.({ block: 'nearest' });
    } else if (action === 'pairs-rest') {
      open.all = true;
      const first = list.children.length;
      list.insertAdjacentHTML('beforeend', order.slice(first).map((d, i) => pairHtml(byKey.get(d.key) ?? d, first + i)).join(''));
      btn.remove();
      measure();
      // The press is gone with what it asked for: the keyboard goes on at the first it brought.
      list.children[first]?.querySelector('input')?.focus();
    }
  });

  return {
    follow(plan) {
      byKey = new Map(plan.differs.map(d => [d.key, d]));
      for (const li of list?.children ?? []) {
        const d = byKey.get((li as HTMLElement).dataset.pair!);
        if (!d) continue;
        li.classList.toggle('is-taken', d.taken);
        li.querySelector<HTMLInputElement>('input')!.checked = d.ticked;
        li.querySelector<HTMLElement>('[data-role="pair-note"]')!.hidden = !d.ticked || d.taken;
      }
      const all = host.querySelector<HTMLElement>('[data-action="take-all"]');
      if (all) all.textContent = allWords();
    },
  };
}
