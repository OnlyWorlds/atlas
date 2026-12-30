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
 * An overwrite takes the place of what the review read, or of what this import
 * wrote itself, and of nothing else (`overwriteInto`): a field that changed since
 * stays, the others go in, and the result names it.
 *
 * FK ordering / id-swap is NOT this layer's job — the local folder has no FK
 * constraints, and the SyncEngine owns push ordering (convention #81). Callers
 * refresh state + `requestPushIfLinked()` exactly ONCE after this returns.
 */

import { addTo, type LeftField } from './add-to';
import { overwriteInto, takeInto, type Differ, type Taken } from './take-new';
import type { FolderStore } from '../store/folder-store';
import type { ElementType, PerElementFailure } from '../core/types';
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
  /** Of those, what an overwrite left. */
  leftSince: LeftAsYours[];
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
  const leftSince: LeftAsYours[] = [];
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

  /** What this import itself wrote, by element: a later record of it may take its place. */
  const wrote = new Map<string, RawRecord>();
  const overwrite = async (type: ElementType, id: string, patch: RawRecord, read?: RawRecord): Promise<void> => {
    let goes: RawRecord | null = null;
    let stayed: LeftField[] = [];
    let name = '';
    await store.updateElementWith(id, now => {
      ({ patch: goes, stayed } = overwriteInto(now, patch, read, wrote.get(id)));
      name = now.name;
      return Object.keys(goes).length > 0 ? goes : null;
    });
    // The element is gone or not to be written, which the store says in its own words.
    if (!goes) { goes = patch; await store.updateElement(id, patch); }
    wrote.set(id, { ...wrote.get(id), ...(goes as RawRecord) });
    if (Object.keys(goes).length > 0) { updatedIds.add(id); updated++; } else measured.add(id);
    const said = stayed.filter(f => !leftSaid.has(`${id}|${f.field}`));
    leave(type, id, name, said);
    leftSince.push(...said.map(f => ({ type, id, name, ...f })));
    changedSince += said.length;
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
        if (id) { existingIds.add(id); wrote.set(id, c.data); }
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
  return { created, updated, added: addedTo.size, unchanged, skipped, left, taken, changedSince, leftSince, worldFilled: [], unlinked: unlinked.size, failures };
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
