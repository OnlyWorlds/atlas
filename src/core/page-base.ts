/**
 * What OnlyWorlds had of a page's text, kept on the page's own file (DESIGN_SHARING.md #74): the text two people both
 * began from when both changed the page before a sync. Pure.
 *
 * One local-only field, an object, so a re-key, which rewrites addresses in every text at the top of a file, passes
 * over it, and so the text and the stamp it is for are always one write. It stands under the name of sync's own note
 * about a baseline (`baseline-unknown.ts`): `true` there says nothing is known of what OnlyWorlds had, this object says
 * what is. An older Atlas on the same folder, back to 1.124.30, reads only `true`, never sends the name, and drops it
 * with every stamp; under a name of its own it would send the text to OnlyWorlds.
 *   - `at`: the stamp OnlyWorlds had the text at. It counts only while the copy's `server_updated_at` is the same;
 *   - `sum`: a short hash of that text;
 *   - `story`: the text itself, from the first change of the text here until OnlyWorlds has it. Written only over a text
 *     whose hash is `sum`: another tool's edit can leave a file looking as OnlyWorlds has it;
 *   - `sent`: the texts of pushes no answer came to. While one is there, OnlyWorlds' text is compared whole: it is one of
 *     these, or nobody can say what of this copy is in it. An older one goes past `SENT_KEPT`, never the last.
 * Without the field, or with one that doesn't fit, nothing is known, and a page both changed is asked about.
 */
import type { Element } from './types';
import { BASELINE_UNKNOWN } from './baseline-unknown';
import { isPageNarrative } from './sharing';

export const PAGE_BASE = BASELINE_UNKNOWN;
/** Texts with no answer that are kept; a page has one, and seldom two. */
const SENT_KEPT = 3;

export interface PageBase { at: string; sum: string; story?: string; sent?: string[] }

export function storyOf(el: unknown): string {
  const story = (el as Record<string, unknown> | null | undefined)?.story;
  return typeof story === 'string' ? story : '';
}

/** Two hashes of 32 bits and the length; line endings and the space at the ends say nothing. */
export function sumOf(text: string): string {
  const s = text.replace(/\r\n?/g, '\n').trim();
  let [a, b] = [0xdeadbeef, 0x41c6ce57];
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  return `${(a >>> 0).toString(36)}-${(b >>> 0).toString(36)}-${s.length.toString(36)}`;
}

/** The field as the copy holds it, where it is for the stamp the copy stands on. */
export function pageBaseOf(el: Element): PageBase | null {
  const raw = (el as Record<string, unknown>)[PAGE_BASE] as Partial<PageBase> | null | undefined;
  if (!raw || typeof raw !== 'object' || typeof raw.sum !== 'string') return null;
  if (typeof raw.at !== 'string' || raw.at !== el.server_updated_at || !isPageNarrative(el)) return null;
  return {
    at: raw.at, sum: raw.sum,
    ...(typeof raw.story === 'string' ? { story: raw.story } : {}),
    ...(Array.isArray(raw.sent) ? { sent: raw.sent.filter(text => typeof text === 'string') } : {}),
  };
}

/** The text both began from; null when it isn't known. */
export function begunFrom(el: Element): string | null {
  const base = pageBaseOf(el);
  if (!base) return null;
  return base.story ?? (sumOf(storyOf(el)) === base.sum ? storyOf(el) : null);
}

/** The text a push took along, where OnlyWorlds' answer has it too; undefined: it has another, or none is known. */
export function heldStory(sent: unknown, answer: unknown): string | undefined {
  const [went, has] = [storyOf(sent), storyOf(answer)];
  return went === has || sumOf(went) === sumOf(has) ? went : undefined;
}

function put(next: Element, base: PageBase | null): Element {
  const rec = next as Record<string, unknown>;
  if (base) rec[PAGE_BASE] = base; else if (typeof rec[PAGE_BASE] === 'object') delete rec[PAGE_BASE];
  return next;
}

/** `next` stands on a stamp OnlyWorlds has the text `held` at; undefined: what it has there isn't known. Changes `next`. */
export function standsOn(next: Element, held: string | undefined): Element {
  if (held === undefined || !next.server_updated_at || !isPageNarrative(next)) return put(next, null);
  const sum = sumOf(held);
  return put(next, { at: next.server_updated_at, sum, ...(sumOf(storyOf(next)) === sum ? {} : { story: held }) });
}

/** `next` is `was` changed here: the text goes beside it at its first change. Changes `next`. */
export function changedFrom(was: Element, next: Element): Element {
  const base = pageBaseOf(was);
  if (!base || base.at !== next.server_updated_at || !isPageNarrative(next)) return put(next, null);
  const first = base.story === undefined && storyOf(next) !== storyOf(was) && sumOf(storyOf(was)) === base.sum;
  return put(next, first ? { ...base, story: storyOf(was) } : base);
}

/** A push takes the text along; null: nothing to note, or it is noted already. */
export function sending(el: Element, story: string): Element | null {
  const base = pageBaseOf(el);
  if (!base || base.story === undefined || base.sent?.includes(story)) return null;
  return put({ ...el }, { ...base, sent: [...(base.sent ?? []), story].slice(-SENT_KEPT) });
}

/** The push was answered: its text was not taken. */
export function notTaken(el: Element, story: string): Element | null {
  const base = pageBaseOf(el);
  if (!base?.sent?.includes(story)) return null;
  const { sent, ...rest } = base;
  const left = sent.filter(text => text !== story);
  return put({ ...el }, left.length > 0 ? { ...rest, sent: left } : rest);
}
