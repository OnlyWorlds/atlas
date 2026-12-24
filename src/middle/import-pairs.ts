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
import { headWithoutHalfAddress, withoutAddresses } from '../core/ow-links';
import { nameOrUnnamed } from '../core/type-words';
import { relationFieldsFor } from '../editor/field-schema';
import { isEmptyValue } from '../import/add-to';
import { isUuid } from '../import/normalize';
import type { Differ, WhyNot } from '../import/take-new';
import type { ImportPlan } from '../import/types';
import { DIFF_CAP, wordDiff, type Run } from '../import/word-diff';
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
/** Words before that difference, in characters. */
const BEFORE = 60;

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
  known: 'this world only knows of it',
  name: 'names stay as they are',
  mark: 'a mark on what it is here, so it stays',
  loop: 'it would stand under itself',
  hidden: 'hidden in this import',
  proposed: 'proposed in this import',
  kind: 'not a value this field takes',
  part: 'what it goes with did not come in',
  other: 'another record of this import counts here',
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

function sayValue(value: unknown, nameAt: (id: string) => string): string {
  if (isEmptyValue(value)) return '(empty)';
  if (typeof value === 'string') return withoutAddresses(headWithoutHalfAddress(value.trim(), DIFF_CAP), nameAt);
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  if (Array.isArray(value) && value.every(v => typeof v !== 'object')) return value.map(v => (isUuid(v) ? nameAt(v) : String(v))).join(', ');
  return typeof value === 'object' ? JSON.stringify(value, (_k, v) => (isUuid(v) ? nameAt(v) : v)) : String(value);
}

/** One side of a block, as words: `more` counts the characters that are not drawn even when it is opened. */
interface Side { text: string; more: number; runs: readonly Run[]; from: number }
interface Pair { mine: Side; theirs: Side; sameWords: boolean; short: boolean }

function read(d: Differ, nameAt: (id: string) => string): Pair {
  const links = d.type === 'world' ? new Set<string>() : new Set(relationFieldsFor(d.type).map(r => r.diskField));
  const whole = (side: 'mine' | 'theirs'): Side => {
    const said = d.fields.map(f => {
      const v = f[side];
      const words = links.has(f.field) && !isEmptyValue(v) ? (Array.isArray(v) ? v : [v]).map(x => (typeof x === 'string' ? nameAt(x) : sayValue(x, nameAt))).join(', ') : sayValue(v, nameAt);
      return d.fields.length > 1 ? `${fieldOf(d, f.field)} ${words}` : words;
    }).join(', ');
    const cut = d.fields.reduce((n, f) => { const v = f[side]; return n + (typeof v === 'string' ? Math.max(0, v.trim().length - DIFF_CAP) : 0); }, 0);
    return { text: said.slice(0, DIFF_CAP), more: cut + Math.max(0, said.length - DIFF_CAP), runs: [], from: 0 };
  };
  const [mine, theirs] = [whole('mine'), whole('theirs')];
  const diff = d.fields.length > 1 || mine.more > 0 || theirs.more > 0 ? null : wordDiff(mine.text, theirs.text);
  if (diff) {
    mine.runs = diff.mine;
    theirs.runs = diff.theirs;
    for (const [side, other] of [[mine, theirs], [theirs, mine]] as const) {
      const first = side.runs[0]?.[0] ?? other.runs[0]?.[0] ?? 0;
      if (first <= NEAR || side.text.length <= SHORT) continue;
      const space = side.text.lastIndexOf(' ', first - BEFORE);
      side.from = space >= first - NEAR ? space + 1 : first - BEFORE;
    }
  }
  return {
    mine, theirs, sameWords: !!diff && diff.mine.length === 0 && diff.theirs.length === 0,
    short: mine.text.length <= SHORT && theirs.text.length <= SHORT,
  };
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

const isCut = (s: Side): boolean => s.from > 0 || s.text.length - s.from > WINDOW || s.more > 0;
function sideHtml(s: Side, whole: boolean): string {
  if (whole) return `<bdi>${markedHtml(s.text, s.runs, 0, s.text.length)}${s.more ? '…' : ''}</bdi>${s.more ? ` <span class="is-dim">(${s.more.toLocaleString('en')} more characters)</span>` : ''}`;
  const to = Math.min(s.text.length, s.from + WINDOW);
  return `<bdi>${s.from > 0 ? '…' : ''}${markedHtml(s.text, s.runs, s.from, to)}${to < s.text.length || s.more ? '…' : ''}</bdi>`;
}

export function mountPairs(host: HTMLElement, opts: PairsOpts): PairsView {
  const { nameOf: nameAt, open, disabled } = opts;
  let byKey = new Map(opts.plan.differs.map(d => [d.key, d]));
  const free = opts.plan.differs.filter(d => !d.why);
  const pairs = new Map(free.map(d => [d.key, read(d, nameAt)]));
  const order = [...free.filter(d => pairs.get(d.key)!.short), ...free.filter(d => !pairs.get(d.key)!.short)];
  const plain = plainLines(opts.plan.differs.filter(d => d.why));

  const loopWords = (d: Differ): string => `As things stand, this would put <bdi>${escapeText(nameOf(d))}</bdi> under itself, so yours stays.`;
  const headOf = (d: Differ): string => `<bdi>${escapeText(nameOf(d))}</bdi>: ${escapeText(andList(d.fields.map(f => fieldOf(d, f.field))))}`;
  const rowHtml = (d: Differ, p: Pair, side: 'mine' | 'theirs', label: string): string =>
    `<div class="atlas-import-pair-side is-${side}"><dt>${label}</dt><dd><div class="atlas-import-pair-text${open.whole.has(d.key) ? '' : ' is-cut'}" data-side="${side}">${sideHtml(p[side], open.whole.has(d.key))}</div></dd></div>`;
  const pairHtml = (d: Differ, at: number): string => {
    const p = pairs.get(d.key)!;
    const whole = open.whole.has(d.key);
    return `<li class="atlas-import-pair${d.taken ? ' is-taken' : ''}" data-pair="${escapeText(d.key)}">
      <p class="atlas-import-pair-head" id="imp-pair-${at}">${headOf(d)}</p>
      <dl>${rowHtml(d, p, 'mine', 'Yours')}${rowHtml(d, p, 'theirs', 'New')}</dl>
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
