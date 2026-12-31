/**
 * The strand's lines (Atlas 1.122.0): one italic line above a filled box that points at a room and
 * carries its link inline, or two presses side by side where a world's first map is begun, and the
 * record of which lines are done with in this browser.
 *
 *   `strandLine` is the whole rule, pure: given what the box knows (its slot, the reader, the facts read
 *   from the world on this draw) and the record, either no line or its pieces, the link among them. The
 *   story's goes once the writing room was opened on it, the main character's once their page was
 *   opened, the location's once a settled pin places it on a map in view; the event's changes its words
 *   once the timeline places it and goes on its × only; any line goes on its ×. Where they are now has
 *   no line. A reader who may not change the element sees no line.
 *
 *   The record (`strand_lines` on this browser's registry entry for the world) holds keys
 *   `<slot>:<element id>`: `hidden` (the ×) and `opened` (the room or the page); and `whole:map`, the
 *   first map's question put off with Later; and `area:<zone id>`, a drawn area answered "Only an area"
 *   on its map (`tabs/right/map-area-question.ts`). It never enters
 *   `WORLD_PREF_KEYS`, so it never reaches the world folder, keel or an export. Each write reads the
 *   entry as stored now and unions it with this tab's, so two tabs never undo each other (conv. 115's
 *   later-save-wins is per field). Forget world drops it with the entry; a re-key moves its ids.
 */

import type { WorldRegistryEntry } from './types';
import type { StrandSlot } from './strand';
import { elementIndex, memberIds, storedMark, strandForm } from './strand';
import { getState, patchSlice } from './state';
import { saveRegistry, storedWorldEntry, updateWorldEntry } from '../registry/registry';
import { pluralize, type WritingLabels, type WritingTier } from '../middle/writing-helpers';

export interface StrandLines {
  hidden: string[];
  opened: string[];
}

export const NO_LINES: StrandLines = { hidden: [], opened: [] };

/** A line's key in the record: per slot and element, so another element in the slot has its own line. */
export const lineKey = (slot: StrandSlot, id: string): string => `${slot}:${id}`;

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string') : []);

/** The record as an entry holds it; anything else reads as nothing done. */
export function linesOf(entry: Pick<WorldRegistryEntry, 'strand_lines'> | undefined): StrandLines {
  const r = entry?.strand_lines as unknown;
  if (!r || typeof r !== 'object' || Array.isArray(r)) return NO_LINES;
  const o = r as Record<string, unknown>;
  return { hidden: strings(o.hidden), opened: strings(o.opened) };
}

// ---- The rule ----

/** What a box knows for its line, read from the world on this draw. */
export interface LineFacts {
  slot: StrandSlot;
  id: string;
  /** This reader may change the element (the box's Edit here). */
  writer: boolean;
  /** Story: the world's writing tier and labels when the story is in the writing room and writing is set up; else null. */
  writing?: { tier: WritingTier; labels: WritingLabels } | null;
  /** Story: no room keeps it and it has no supertype, so the writing room can take it: the world's first writing label. */
  fileUnder?: string | null;
  /** Event: the timeline places it (its own parse of `start_date`). */
  dated?: boolean;
  /** Location: the grid acts in this world (`gridActsIn`: never the demo, Moppetopia or a view-only world), and whether it has a map is known (`mapNotReadYet`). */
  acts?: boolean;
  /** Location: some map is in this reader's view that it can be put on; none, the first one is begun (`mayBeginMap`). */
  hasMap?: boolean;
  /** Location: a settled pin places it on a map in this reader's view. */
  placed?: boolean;
}

/**
 * Where a line's link goes: the element's page, the writing room on the story, the timeline in Charts,
 * or the location's map acts. Each navigates or opens a dialog; Pin it on a map also readies the pin.
 * `write` alone writes the world, and its line says so: it files the story under the first writing label,
 * then opens the writing room on it.
 */
export type LineLink = 'page' | 'writing' | 'write' | 'charts' | 'draw-map' | 'bring-picture' | 'pin-map';

/** A run of words, or a link the box draws as a button that navigates or opens a dialog, writing nothing but `write`. */
export type LinePiece = { text: string } | { link: LineLink; text: string };

const lower = (label: string | undefined, fallback: string): string => pluralize((label ?? '').trim().toLowerCase() || fallback);

/**
 * The line above a filled box, or null for none. Every way a line goes loses no door: the box's title
 * opens its page (a story in a room: its ⋯ holds Open its page), and its ⋯ holds the room and map doors
 * (1.122.0's amendment, Promise 1).
 */
export function strandLine(f: LineFacts, rec: StrandLines): LinePiece[] | null {
  if (!f.writer) return null;
  const key = lineKey(f.slot, f.id);
  if (rec.hidden.includes(key)) return null;
  switch (f.slot) {
    case 'narrative': {
      // A story made outside Atlas (the front's, a world file's) carries no supertype, so no room keeps it.
      if (!f.writing && f.fileUnder) return [{ link: 'write', text: 'Write it' }, { text: ` in the writing room, as one of your ${lower(f.fileUnder, 'book')}.` }];
      if (!f.writing || rec.opened.includes(key)) return null;
      const l = f.writing.labels;
      const into = f.writing.tier === 'l1' ? `${lower(l.l2, 'chapter')} and ${lower(l.l3, 'scene')}`
        : f.writing.tier === 'l2' ? lower(l.l3, 'scene') : null;
      return into ? [{ text: 'In ' }, { link: 'writing', text: 'the writing room' }, { text: ` you can shape it into ${into}.` }] : null;
    }
    case 'character':
      return rec.opened.includes(key) ? null : [{ link: 'page', text: 'Their page' }, { text: ' holds everything about them.' }];
    case 'event':
      return f.dated
        ? [{ text: 'Its year puts it on the timeline in ' }, { link: 'charts', text: 'Charts' }, { text: '.' }]
        : [{ text: 'Give it a date to place it on the timeline in ' }, { link: 'charts', text: 'Charts' }, { text: '.' }];
    case 'location':
      if (!f.acts || f.placed) return null;
      return f.hasMap
        ? [{ link: 'pin-map', text: 'Pin it on a map' }, { text: '.' }]
        : [{ link: 'draw-map', text: 'Draw its map' }, { link: 'bring-picture', text: 'Bring a picture' }];
    case 'now':
      return null;
  }
}

/** A line of links and no other words: drawn as presses with an edge, not as links in a sentence. */
export const isPresses = (pieces: readonly LinePiece[]): boolean => pieces.every(p => 'link' in p);

/** A line's words as read aloud or tested. */
export const lineWords = (pieces: readonly LinePiece[]): string => pieces.map(p => p.text).join('');

// ---- The record's writers ----

const entryOf = (worldId: string): WorldRegistryEntry | undefined => getState().registry.worlds.find(w => w.id === worldId);

const union = (a: readonly string[], b: readonly string[]): string[] => [...new Set([...a, ...b])];

/**
 * Add `key` to the record's `list` for this world: the entry as stored now unioned with this tab's, so
 * another tab's hides and visits are kept. Nothing when this tab and the store both hold it already.
 */
export function noteStrandLine(worldId: string, list: keyof StrandLines, key: string): void {
  const reg = getState().registry;
  if (!reg.worlds.some(w => w.id === worldId)) return;
  const mine = linesOf(entryOf(worldId));
  const stored = linesOf(storedWorldEntry(worldId));
  if (mine[list].includes(key) && stored[list].includes(key)) return;
  const next: StrandLines = { hidden: union(stored.hidden, mine.hidden), opened: union(stored.opened, mine.opened) };
  if (!next[list].includes(key)) next[list] = [...next[list], key];
  const nextReg = updateWorldEntry(reg, worldId, { strand_lines: next });
  saveRegistry(nextReg);
  patchSlice('registry', nextReg);
}

/**
 * What was last checked, per world, with what it was checked against (the strand's story and its
 * Character then: in a three the one the mark names, in a five the story's main character): a room's every redraw asks once, and asks again once the strand names someone else
 * (the code gate's C1: a page opened before it was the main character's is noted when it is opened
 * after it became theirs).
 */
const lastOpened = new Map<string, string>();

const idOf = (v: unknown): string => (typeof v === 'string' ? v : v && typeof v === 'object' && typeof (v as { id?: unknown }).id === 'string' ? (v as { id: string }).id : '');

/**
 * A room opened on an element (the writing room on a story, the element page on a character): noted
 * when it is the strand's story or its main character at that moment, so the record stays small.
 * Called from a render: the write waits for a microtask, never inside the state tick that drew it.
 */
export function noteStrandOpened(worldId: string, slot: 'narrative' | 'character', id: string | null | undefined): void {
  if (!id) return;
  const s = getState();
  // Not yet readable (another world, still loading): asked again on the next draw.
  if (s.active?.worldId !== worldId || s.data.loading) return;
  const mark = storedMark(s.active.meta);
  const story = memberIds(mark).narrative ?? '';
  // A three names its Character itself, whatever it began with.
  const hero = slot !== 'character' ? '' : strandForm(mark) === 'three' ? memberIds(mark).character ?? '' : story ? idOf((elementIndex(s.data.elements).get(story) as unknown as Record<string, unknown> | undefined)?.protagonist) : '';
  const seen = `${slot}:${id}:${story}:${hero}`;
  if (lastOpened.get(worldId) === seen) return;
  lastOpened.set(worldId, seen);
  if (id !== (slot === 'narrative' ? story : hero)) return;
  queueMicrotask(() => {
    if (getState().active?.worldId === worldId) noteStrandLine(worldId, 'opened', lineKey(slot, id));
  });
}

/** Test seam. */
export function resetStrandLinesForTests(): void {
  lastOpened.clear();
}
