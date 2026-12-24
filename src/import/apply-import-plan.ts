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
 * FK ordering / id-swap is NOT this layer's job — the local folder has no FK
 * constraints, and the SyncEngine owns push ordering (convention #81). Callers
 * refresh state + `requestPushIfLinked()` exactly ONCE after this returns.
 */

import { addTo, type LeftField } from './add-to';
import type { FolderStore } from '../store/folder-store';
import type { PerElementFailure } from '../core/types';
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
  /** The parts of the world's own block that were filled (`importIntoActiveWorld`). */
  worldFilled: string[];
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
  const measured = new Set(plan.adds.map(a => a.id));
  const failed = new Set<string>();
  const left = plan.report.left.filter(l => l.type === 'world' || !measured.has(l.id));
  const leftSaid = new Set<string>();
  const leave = (type: LeftAsYours['type'], id: string, name: string, fields: readonly LeftField[]): void => {
    for (const f of fields) {
      if (!leftSaid.has(`${id}|${f.field}`)) left.push({ type, id, name, ...f });
      leftSaid.add(`${id}|${f.field}`);
    }
  };
  const total = plan.creates.length + plan.updates.length + plan.adds.length;
  let done = 0;

  // Snapshot existing ids once — routes a create-over-existing to update without
  // an O(types) getElement probe per item.
  const existingIds = new Set((await store.listElements()).map(e => e.id));

  for (const c of plan.creates) {
    const id = typeof c.data.id === 'string' ? c.data.id : undefined;
    try {
      if (id && existingIds.has(id)) {
        if (plan.onConflict === 'add') {
          const r = await addInto(store, id, c.data);
          if (r.wrote) addedTo.add(id); else measured.add(id);
          leave(c.type, id, String(c.data.name ?? ''), r.left);
        } else if (plan.onConflict === 'skip') skipped++; // it landed since the review: mine is kept
        else {
          await store.updateElement(id, stripId(c.data));
          updated++;
        }
      } else {
        await store.createElement(c.type, c.data);
        if (id) existingIds.add(id);
        created++;
      }
    } catch (err) {
      if (opts.stopOnQuota && isQuota(err)) throw err;
      failures.push({ element_id: id ?? '', type: c.type, operation: 'create', message: errMsg(err), ...errName(err) });
    }
    opts.onProgress?.({ done: ++done, total, phase: 'create' });
  }

  for (const u of plan.updates) {
    try {
      await store.updateElement(u.id, u.patch);
      existingIds.add(u.id);
      updated++;
    } catch (err) {
      if (opts.stopOnQuota && isQuota(err)) throw err;
      failures.push({ element_id: u.id, type: u.type, operation: 'update', message: errMsg(err), ...errName(err) });
    }
    opts.onProgress?.({ done: ++done, total, phase: 'update' });
  }

  for (const a of plan.adds) {
    try {
      const r = await addInto(store, a.id, a.incoming);
      if (r.wrote) addedTo.add(a.id);
      leave(a.type, a.id, a.name, [...r.left, ...a.kept]);
    } catch (err) {
      if (opts.stopOnQuota && isQuota(err)) throw err;
      failed.add(a.id);
      failures.push({ element_id: a.id, type: a.type, operation: 'update', message: errMsg(err), ...errName(err) });
    }
    opts.onProgress?.({ done: ++done, total, phase: 'update' });
  }

  const unchanged = plan.report.unchanged + [...measured].filter(id => !addedTo.has(id) && !failed.has(id)).length;
  return { created, updated, added: addedTo.size, unchanged, skipped, left, worldFilled: [], failures };
}

/**
 * Add to one held element, measured against its file as it is inside the write: what was typed since the
 * review stays too. `wrote` when something came in; nothing to add writes nothing, so the edit time stays.
 */
async function addInto(store: FolderStore, id: string, incoming: RawRecord): Promise<{ wrote: boolean; left: LeftField[] }> {
  let wrote = false;
  let left: LeftField[] = [];
  const after = await store.updateElementWith(id, onDisk => {
    const { patch, left: stays } = addTo(onDisk, incoming);
    left = stays;
    wrote = Object.keys(patch).length > 0;
    return wrote ? patch : null;
  });
  if (!after) throw new Error(`element ${id} not found`);
  return { wrote, left };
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
