/**
 * Apply an ImportPlan to a FolderStore — the bulk-write half of import (B2).
 *
 * Pure w.r.t. app state: takes a store + plan, returns counts + failures. Models
 * `initialDownloadAll` — sequential, per-element try/catch into a failures list
 * (one bad element never aborts the batch), a progress callback per item.
 *
 * Idempotency guard: a create whose id already exists on disk routes to an
 * update instead (re-running an import, or a kept uuid that already landed,
 * won't duplicate).
 *
 * An overwrite takes the place of a `story` the review read, or one this import
 * wrote itself, and of no other: one that came since stays, with its rich text,
 * the other fields go in, and the result says so by name.
 *
 * FK ordering / id-swap is NOT this layer's job — the local folder has no FK
 * constraints, and the SyncEngine owns push ordering (convention #81). Callers
 * refresh state + `requestPushIfLinked()` exactly ONCE after this returns.
 */

import { addTo, FOLLOWS, holdsText, isEmptyValue, type LeftField } from './add-to';
import { takeInto, type Differ, type Taken } from './take-new';
import type { FolderStore } from '../store/folder-store';
import { sameText } from '../core/same-text';
import type { Element, ElementType, PerElementFailure } from '../core/types';
import { relationFieldsFor } from '../editor/field-schema';
import type { ImportPlan, LeftAsYours, RawRecord } from './types';

export interface ApplyProgress {
  done: number;
  total: number;
  phase: 'create' | 'update';
}

export interface ApplyResult {
  created: number;
  updated: number;
  /** Held elements that took something from an `add`; one that turned out to hold it all is not written, nor counted. */
  added: number;
  /** Held elements of an `add` that nothing came in for, as the write found them. */
  unchanged: number;
  /** Held elements a "keep mine" left alone, one that landed since the review too. */
  skipped: number;
  /** What stayed as it was although the import said something else, as the write found it. */
  left: LeftAsYours[];
  /** What was ticked and taken. */
  taken: LeftAsYours[];
  /** Of `left`: how many were ticked, or to be overwritten, and stayed because they say something else since the review. */
  changedSince: number;
  /** Of those, the texts an overwrite left. */
  textsSince: LeftAsYours[];
  /** The parts of the world's own block that were filled (`importIntoActiveWorld`). */
  worldFilled: string[];
  /** Links into elements that were here, left out because the new element they name could not be saved. */
  unlinked: number;
  failures: PerElementFailure[];
}

export interface ApplyOptions {
  onProgress?: (p: ApplyProgress) => void;
  /**
   * Into a world in browser storage (1.17, contract §2.2): the browser's
   * storage filling up is fatal to the whole import, so the first
   * QuotaExceededError is rethrown instead of recorded (a full origin would
   * otherwise leave 0-byte files and a world registered half-imported).
   */
  stopOnQuota?: boolean;
}

/** A story, and the editor's own copy of it. */
const STORY_FIELDS = ['story', ...Object.keys(FOLLOWS).filter(f => FOLLOWS[f] === 'story')];

const isQuota = (err: unknown) => (err as { name?: unknown } | null)?.name === 'QuotaExceededError';

export async function applyImportPlan(
  store: FolderStore,
  plan: ImportPlan,
  opts: ApplyOptions = {},
): Promise<ApplyResult> {
  const failures: PerElementFailure[] = [];
  let created = 0;
  let updated = 0;
  let skipped = plan.report.skipped;
  const addedTo = new Set<string>();
  // The elements the plan adds to are measured again below; what it says of the others stands.
  const added = new Set(plan.adds.map(a => a.id));
  const takes = plan.takes.filter(t => t.type !== 'world'); // the world's own: `importIntoActiveWorld`
  const measured = new Set([...added, ...takes.map(t => t.id)]);
  const failed = new Set<string>();
  let left = plan.report.left.filter(l => l.type === 'world' || !added.has(l.id));
  const leftSaid = new Set<string>();
  const taken: LeftAsYours[] = [];
  let changedSince = 0;
  const textsSince: LeftAsYours[] = [];
  const updatedIds = new Set<string>();
  const leave = (type: LeftAsYours['type'], id: string, name: string, fields: readonly LeftField[]): void => {
    for (const f of fields) {
      if (!leftSaid.has(`${id}|${f.field}`)) left.push({ type, id, name, ...f });
      leftSaid.add(`${id}|${f.field}`);
    }
  };
  const total = plan.creates.length + plan.updates.length + plan.adds.length + takes.length;
  let done = 0;

  // Snapshot existing ids once — routes a create-over-existing to update without
  // an O(types) getElement probe per item.
  const existingIds = new Set((await store.listElements()).map(e => e.id));

  /** New elements that could not be saved: no element that was here gets a link to one. */
  const unsaved = new Set<string>();
  const unlinked = new Set<string>();
  const saveable = (type: ElementType, id: string, data: RawRecord): { data: RawRecord; lost: string[] } => {
    if (unsaved.size === 0) return { data, lost: [] };
    const out: RawRecord = { ...data };
    const lost: string[] = [];
    for (const { diskField: f } of relationFieldsFor(type)) {
      const all = Array.isArray(out[f]) ? out[f] as unknown[] : [out[f]];
      const gone = all.filter(v => typeof v === 'string' && unsaved.has(v)) as string[];
      if (gone.length === 0) continue;
      for (const g of gone) unlinked.add(`${id}|${f}|${g}`);
      // A list keeps the rest; one with nothing left says nothing, so it does not empty the one that is there.
      if (gone.length < all.length) { out[f] = all.filter(v => !gone.includes(v as string)); continue; }
      delete out[f];
      lost.push(f);
      if (f === 'element_id') delete out.element_type;
    }
    return { data: out, lost };
  };

  /** What this import itself wrote as a story: a later record of the same element may take its place. */
  const wrote = new Map<string, unknown>();
  /** Every field, but a story over one that no review read (`read`) or that came since. */
  const overwrite = async (type: ElementType, id: string, patch: RawRecord, read?: { story: unknown }): Promise<void> => {
    let ran = false;
    let changes = true;
    let stays: Element | null = null;
    if (STORY_FIELDS.some(f => f in patch)) {
      await store.updateElementWith(id, now => {
        ran = true;
        const free = (read ? sameText(now.story, read.story) : isEmptyValue(now.story) && !holdsText(now.atlas_richtext_json))
          || (wrote.has(id) && sameText(now.story, wrote.get(id))) || ('story' in patch && sameText(now.story, patch.story));
        const goes: RawRecord = { ...patch };
        if (!free) { stays = now; for (const f of STORY_FIELDS) delete goes[f]; }
        changes = Object.keys(goes).length > 0;
        return changes ? goes : null;
      });
    }
    // No story in it, or the element is gone or not to be written, which the store says in its own words.
    if (!ran) await store.updateElement(id, patch);
    if (changes) { updatedIds.add(id); updated++; } else measured.add(id);
    if (!stays) { if ('story' in patch) wrote.set(id, patch.story); return; }
    const said: LeftAsYours = { type, id, name: (stays as Element).name || String(patch.name ?? ''), field: 'story', text: true };
    if (leftSaid.has(`${id}|story`)) return;
    leave(type, id, said.name, [{ field: 'story', text: true }]);
    textsSince.push(said);
    changedSince++;
  };

  for (const c of plan.creates) {
    const id = typeof c.data.id === 'string' ? c.data.id : undefined;
    try {
      // Also one that came while this runs: the store's create would take its place without a word.
      if (id && (existingIds.has(id) || await store.getElement(id))) {
        if (plan.onConflict === 'add') {
          const r = await addInto(store, id, c.data);
          if (r.wrote) addedTo.add(id); else measured.add(id);
          leave(c.type, id, String(c.data.name ?? ''), r.left);
        } else if (plan.onConflict === 'skip') skipped++; // it landed since the review: mine is kept
        else await overwrite(c.type, id, stripId(c.data));
      } else {
        await store.createElement(c.type, c.data);
        if (id) { existingIds.add(id); wrote.set(id, c.data.story); }
        created++;
      }
    } catch (err) {
      if (opts.stopOnQuota && isQuota(err)) throw err;
      if (id && !existingIds.has(id)) unsaved.add(id);
      failures.push({ element_id: id ?? '', type: c.type, operation: 'create', message: errMsg(err), ...errName(err) });
    }
    opts.onProgress?.({ done: ++done, total, phase: 'create' });
  }

  for (const u of plan.updates) {
    try {
      await overwrite(u.type, u.id, saveable(u.type, u.id, u.patch).data, u.read);
      existingIds.add(u.id);
    } catch (err) {
      if (opts.stopOnQuota && isQuota(err)) throw err;
      failures.push({ element_id: u.id, type: u.type, operation: 'update', message: errMsg(err), ...errName(err) });
    }
    opts.onProgress?.({ done: ++done, total, phase: 'update' });
  }

  for (const a of plan.adds) {
    try {
      const { data, lost } = saveable(a.type, a.id, a.incoming);
      const r = await addInto(store, a.id, data, [...a.lost, ...lost]);
      if (r.wrote) addedTo.add(a.id);
      leave(a.type, a.id, a.name, [...r.left, ...a.kept]);
    } catch (err) {
      if (opts.stopOnQuota && isQuota(err)) throw err;
      failed.add(a.id);
      failures.push({ element_id: a.id, type: a.type, operation: 'update', message: errMsg(err), ...errName(err) });
    }
    opts.onProgress?.({ done: ++done, total, phase: 'update' });
  }

  // After the adds, so each of them is measured against the element as it was, as the review did.
  for (const t of takes) {
    try {
      if (failed.has(t.id)) continue;
      const kept: Differ[] = [];
      const sets = t.sets.filter(s => {
        const { lost } = saveable(t.type as ElementType, t.id, Object.fromEntries(s.fields.map(f => [f.field, f.theirs])));
        if (lost.length > 0) kept.push(s);
        return lost.length === 0;
      });
      const r = await takeNew(store, t.id, sets);
      if (r.taken.length > 0) addedTo.add(t.id);
      const stays = [...r.stayed, ...kept.flatMap(s => s.fields)].map(({ field, text }) => ({ field, text }));
      const staying = new Set(stays.map(f => f.field));
      const moved = new Set(t.sets.flatMap(s => s.fields.map(f => f.field)).filter(f => !staying.has(f)));
      left = left.filter(l => l.id !== t.id || !moved.has(l.field));
      leave(t.type, t.id, t.name, stays);
      for (const { field, text } of r.taken) taken.push({ type: t.type, id: t.id, name: t.name, field, text });
      changedSince += r.changed;
    } catch (err) {
      if (opts.stopOnQuota && isQuota(err)) throw err;
      failed.add(t.id);
      failures.push({ element_id: t.id, type: t.type as ElementType, operation: 'update', message: errMsg(err), ...errName(err) });
    }
    opts.onProgress?.({ done: ++done, total, phase: 'update' });
  }

  const unchanged = plan.report.unchanged + [...measured].filter(id => !addedTo.has(id) && !updatedIds.has(id) && !failed.has(id)).length;
  return { created, updated, added: addedTo.size, unchanged, skipped, left, taken, changedSince, textsSince, worldFilled: [], unlinked: unlinked.size, failures };
}

/**
 * Add to one held element, measured against its file as it is inside the write: what was typed since the
 * review stays too. `wrote` when something came in; nothing to add writes nothing, so the edit time stays.
 */
async function addInto(store: FolderStore, id: string, incoming: RawRecord, lost: readonly string[] = []): Promise<{ wrote: boolean; left: LeftField[] }> {
  let wrote = false;
  let left: LeftField[] = [];
  const after = await store.updateElementWith(id, onDisk => {
    const { patch, left: stays } = addTo(onDisk, incoming, lost);
    left = stays;
    wrote = Object.keys(patch).length > 0;
    return wrote ? patch : null;
  });
  if (!after) throw new Error(`element ${id} not found`);
  return { wrote, left };
}

/** Take what was ticked for one held element, against its file as it is inside the write; nothing to take writes nothing. */
async function takeNew(store: FolderStore, id: string, sets: readonly Differ[]): Promise<Taken> {
  let out = takeInto({}, []);
  if (sets.length === 0) return out;
  const after = await store.updateElementWith(id, onDisk => {
    out = takeInto(onDisk as unknown as RawRecord, sets);
    return out.taken.length > 0 ? out.patch : null;
  });
  if (!after) throw new Error(`element ${id} not found`);
  return out;
}

function stripId(data: RawRecord): RawRecord {
  const rest: RawRecord = { ...data };
  delete rest.id;
  return rest;
}

/** The error's class name, for the details block: a disk refusal reads the same in every locale. */
function errName(err: unknown): { error_name?: string; source: 'disk' } {
  const name = (err as { name?: unknown } | null)?.name;
  return typeof name === 'string' && name !== 'Error' ? { error_name: name, source: 'disk' } : { source: 'disk' };
}

function errMsg(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
