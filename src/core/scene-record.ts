/**
 * One record for a scene while the writing room is on it (1.152.1), and for an open knowledge entry (1.154.0: a Narrative
 * with a story as a scene is; what is said of a scene here holds for both), whichever room, view or visit asks: which text in
 * the folder is this session's own, and what became of a text of mine that is not in the folder. Everything the room
 * draws about it is read from here; a redraw, a remount, another view or a newer version from elsewhere asks it and
 * never clears it.
 *
 *   - **What may be written over**: only the text mine was made from, which the editor was drawn from or saved (`stands`),
 *     or one it is saving now (`handed`). `putStory` asks inside the element's lock. The last text this session wrote
 *     there (`own`) is no leave to write over it: it chooses the words alone, whose the other text is.
 *   - **Mine** (`mine`): a text no save has put in the folder. With `theirs` the person chooses between the two;
 *     without, its save failed, and `base` is the text it was typed over: while that still stands the next opening
 *     saves it, and with another it asks.
 *   - **Given up** (`given`): mine where theirs was kept, to be copied until the scene is left.
 *
 * What is kept in this browser's own storage is this record, so a tab closed or killed loses no more than the letters
 * since the last pause. It goes with the choice, with a world deleted here, and with Forget everything. A scene that
 * isn't in the world's list is no proof that it is gone, so nothing is swept. What comes back is checked as anything
 * stored is: another hand may have written it.
 */
import type { JSONContent } from '@tiptap/core';
import type { FolderStore } from '../store/folder-store';
import { rekeyOwLinks, rekeySidecar } from '../store/rekey-body';
import { sameText } from './same-text';
import type { Element } from './types';

/** An element whose last mention was unlinked in a text, and the relation field its id leaves with that text. */
export interface Unlinked { id: string; field: string }
export interface SceneText { markdown: string; json: JSONContent | null; unlinked?: readonly Unlinked[] }

export interface SceneRecord {
  worldId: string;
  id: string;
  /** The text in the folder as the open editor knows it, and how that editor writes it (null: it was never read into it). */
  stands: unknown;
  read: string | null;
  own: string | null;
  handed: string[];
  /** Saves of it not answered yet, and the end of the last of them. */
  running: number;
  settled: Promise<void>;
  /** What was unlinked for the last time in the text of the open editor, and no save has taken out of its field. */
  unlinked: readonly Unlinked[];
  mine: SceneText | null;
  base: unknown;
  /** Somebody else's text as it is shown, while the person chooses. */
  theirs: Element | null;
  given: string[];
  /** How many rooms are on it or on their way to it. */
  open: number;
  /** The record is in this browser's storage; false where that had no room. */
  stored: boolean;
  /** There is something to say of `mine` as the scene is left. */
  tell: boolean;
}

const PREFIX = 'atlas_scene_waits_';
const worldPrefix = (worldId: string): string => `${PREFIX}${worldId}:`;
const keyOf = (worldId: string, id: string): string => `${worldPrefix(worldId)}${id}`;

const records = new Map<string, SceneRecord>();

interface Stored { mine: SceneText | null; base: unknown; given: string[] }

function readStored(worldId: string, id: string): Stored {
  try {
    const t = JSON.parse(localStorage.getItem(keyOf(worldId, id)) ?? 'null') as { markdown?: unknown; json?: JSONContent; unlinked?: unknown; base?: unknown; given?: unknown } | null;
    if (!t || typeof t !== 'object' || Array.isArray(t)) return { mine: null, base: null, given: [] };
    const json = t.json && typeof t.json === 'object' && !Array.isArray(t.json) && t.json.type === 'doc' ? t.json : null;
    const unlinked = Array.isArray(t.unlinked) ? t.unlinked.filter((u): u is Unlinked => typeof u?.id === 'string' && typeof u.field === 'string') : [];
    return {
      mine: typeof t.markdown === 'string' ? { markdown: t.markdown, json, ...(unlinked.length ? { unlinked } : {}) } : null,
      base: typeof t.base === 'string' ? t.base : null,
      given: Array.isArray(t.given) ? t.given.filter((g): g is string => typeof g === 'string') : [],
    };
  } catch { return { mine: null, base: null, given: [] }; }
}

/** The scene's record, begun from what is stored where this session has none. */
export function sceneRecord(worldId: string, id: string): SceneRecord {
  const key = keyOf(worldId, id);
  let rec = records.get(key);
  if (!rec) {
    rec = {
      worldId, id, stands: null, read: null, own: null, handed: [], running: 0, settled: Promise.resolve(), unlinked: [],
      ...readStored(worldId, id), theirs: null, open: 0, stored: true, tell: false,
    };
    records.set(key, rec);
  }
  return rec;
}

/** Put the record where it outlives the page, or take it away when it holds nothing. With no room, the words alone. */
export function storeRecord(rec: SceneRecord): void {
  const key = keyOf(rec.worldId, rec.id);
  if (!rec.mine && rec.given.length === 0) {
    rec.stored = true;
    try { localStorage.removeItem(key); } catch { /* blocked: nothing was kept */ }
    return;
  }
  const what = { markdown: rec.mine?.markdown, json: rec.mine?.json ?? null, unlinked: rec.mine?.unlinked, base: rec.base, given: rec.given, at: new Date().toISOString() };
  rec.stored = [what, { ...what, json: null }].some(w => {
    try { localStorage.setItem(key, JSON.stringify(w)); return true; } catch { return false; /* full, or blocked */ }
  });
}

/** A text no save has put in the folder, typed over what stands there now; while the person chooses, over what stood there before theirs. */
export function keepMine(rec: SceneRecord, text: SceneText): void {
  if (!rec.theirs) rec.base = rec.stands;
  rec.mine = { markdown: text.markdown, json: text.json, ...(text.unlinked?.length ? { unlinked: text.unlinked } : {}) };
  rec.tell = true;
  storeRecord(rec);
}

/**
 * The choice is taken off the screen unmade: mine may still only go over the text it was typed on. The editor had been
 * drawn beside theirs, and a "Retry now" that still stood wrote mine over it.
 */
export function putChoiceAway(rec: SceneRecord): void {
  if (!rec.theirs) return;
  rec.theirs = null;
  rec.stands = rec.base;
}

export function dropMine(rec: SceneRecord): void {
  if (!rec.mine) return;
  rec.mine = null;
  rec.tell = false;
  storeRecord(rec);
}

export const isOwn = (rec: SceneRecord, text: unknown): boolean => rec.own !== null && sameText(text, rec.own);
/** The text the open editor was drawn from or saved, or one on its way there. */
export const isShown = (rec: SceneRecord, text: unknown): boolean => sameText(text, rec.stands) || rec.handed.some(t => sameText(text, t));

/**
 * Write a scene's story, made from the text the editor was drawn from or one it is saving, and over no other: that
 * comes back, and nothing is written. Null once it is written. Gone or refused, the store's own error.
 *
 * `patch` may be made from the element as it stands in the file: the lists of links a text adds to are joined there.
 * `drawn` false: the editor goes on showing another text than this one (a split's first half).
 */
export async function putStory(folder: FolderStore, rec: SceneRecord, story: string, patch: Partial<Element> | ((now: Element) => Partial<Element>), drawn = true): Promise<Element | null> {
  let theirs: Element | null = null;
  let [ran, handed, doubt] = [false, false, false];
  const ownBefore = rec.own;
  rec.running++;
  try {
    try {
      await folder.updateElementWith(rec.id, now => {
        ran = true;
        if (!isShown(rec, now.story) && !sameText(now.story, story)) { theirs = now; return null; }
        const made = typeof patch === 'function' ? patch(now) : patch;
        handed = true;
        rec.handed.push(story);
        rec.own = story;
        return made;
      });
      // Gone, or not to be written: the store's own refusal.
      if (!ran) await folder.updateElement(rec.id, typeof patch === 'function' ? { story } : patch);
    } catch (err) {
      if (!handed) throw err;
      // It can have reached the file all the same: the file says. Where it can't be read, it may yet be this text.
      let now: Element | null = null;
      try { now = await folder.updateElementWith(rec.id, () => null); } catch { doubt = true; }
      if (!now || !sameText(now.story, story)) {
        if (!doubt && rec.own === story) rec.own = ownBefore;
        throw err;
      }
    }
    if (!theirs && drawn) {
      rec.stands = story;
      if (rec.running === 1) rec.handed = [];
    }
    return theirs;
  } finally {
    rec.running--;
    const i = rec.handed.indexOf(story);
    if (i >= 0 && !doubt) rec.handed.splice(i, 1);
  }
}

/**
 * The other roads that write a story (a Narrative's own page, links over many narratives): inside the element's lock,
 * and only over the text the new one was made `from`. False where another stands there, and nothing is written.
 *
 * Whose words it is afterwards: `typed` on its page, this session's; a link put into somebody else's text leaves it
 * theirs. A text of mine that waited and was in the file after all goes on in what is written.
 */
export async function writeStoryOver(folder: FolderStore, worldId: string, id: string, from: unknown, patch: Partial<Element>, typed = false): Promise<boolean> {
  const rec = records.get(keyOf(worldId, id));
  let may: boolean | null = null;
  await folder.updateElementWith(id, now => {
    may = sameText(now.story, from) || sameText(now.story, patch.story);
    if (!may) return null;
    if (rec) {
      const mine = typed || isOwn(rec, now.story) || (rec.mine ? sameText(now.story, rec.base) : isShown(rec, now.story));
      if (rec.mine && sameText(now.story, rec.mine.markdown)) dropMine(rec);
      if (mine) rec.own = typeof patch.story === 'string' ? patch.story : '';
    }
    return patch;
  });
  // Gone, or not to be written: the store's own refusal.
  if (may === null) await folder.updateElement(id, patch);
  return may !== false;
}

/** The texts of mine that wait in a world, by scene. */
export function waitingIn(worldId: string): { id: string; markdown: string }[] {
  const start = worldPrefix(worldId);
  let kept: string[] = [];
  try { kept = Object.keys(localStorage).filter(k => k.startsWith(start)); } catch { /* blocked: this session's alone */ }
  return [...new Set([...records.keys(), ...kept])].filter(k => k.startsWith(start))
    .map(k => sceneRecord(worldId, k.slice(start.length)))
    .flatMap(rec => (rec.mine ? [{ id: rec.id, markdown: rec.mine.markdown }] : []));
}

/** A world deleted here takes its records with it. */
export function dropRecordsOf(worldId: string): void {
  const start = worldPrefix(worldId);
  for (const key of [...records.keys()]) if (key.startsWith(start)) records.delete(key);
  try { for (const key of Object.keys(localStorage)) if (key.startsWith(start)) localStorage.removeItem(key); } catch { /* blocked: nothing was kept */ }
}

/** Ids moved (a re-key): the record follows its scene, the open room's own included, and the links in its texts follow theirs. */
export function remapRecords(worldId: string, map: ReadonlyMap<string, string>): void {
  const start = worldPrefix(worldId);
  let kept: string[] = [];
  try { kept = Object.keys(localStorage).filter(k => k.startsWith(start)); } catch { /* blocked */ }
  const movedId = (u: Unlinked): Unlinked => ({ ...u, id: map.get(u.id) ?? u.id });
  const moved = <T>(text: T): T => (typeof text === 'string' ? rekeyOwLinks(text, map) as T : text);
  for (const id of new Set([...records.keys(), ...kept].filter(k => k.startsWith(start)).map(k => k.slice(start.length)))) {
    const rec = sceneRecord(worldId, id);
    const to = map.get(id) ?? id;
    Object.assign(rec, {
      id: to, stands: moved(rec.stands), read: moved(rec.read), own: moved(rec.own), base: moved(rec.base),
      handed: rec.handed.map(moved), given: rec.given.map(moved),
      mine: rec.mine && { markdown: moved(rec.mine.markdown), json: rec.mine.json && rekeySidecar(rec.mine.json, map) as JSONContent, unlinked: rec.mine.unlinked?.map(movedId) },
      unlinked: rec.unlinked.map(movedId),
      theirs: rec.theirs && { ...rec.theirs, id: to, story: moved(rec.theirs.story) },
    });
    if (to !== id) {
      records.delete(keyOf(worldId, id));
      records.set(keyOf(worldId, to), rec);
    }
    storeRecord(rec);
    if (to !== id && rec.stored) try { localStorage.removeItem(keyOf(worldId, id)); } catch { /* blocked */ }
  }
}

/** Tests: as after a reload, what is stored alone remains. */
export function forgetRecordsForTests(): void { records.clear(); }
