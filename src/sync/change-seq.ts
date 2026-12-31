/**
 * keel's per-element commit counter (`change_seq`), carried beside a record and
 * never in it: never on disk, never in a body (`adaptV2Record` drops the key),
 * read only to send keel's `If-Match`: with every update, over the copy it read
 * (`patchOver`), and on Keep this copy for a copy with no record of what
 * OnlyWorlds held (conv. 192, M6). A symbol property that is not
 * enumerable, so no spread, `Object.entries` or `JSON.stringify` ever carries it.
 */
import type { ElementType } from '../core/types';

export const CHANGE_SEQ = Symbol.for('atlas.change_seq');

/** Attach keel's counter to a record as it was served. Returns the record. */
export function withChangeSeq<T extends object>(record: T, seq: unknown): T {
  if (typeof seq === 'number' && Number.isInteger(seq)) {
    Object.defineProperty(record, CHANGE_SEQ, { value: seq, enumerable: false, configurable: true, writable: true });
  }
  return record;
}

/** keel's counter as served with this record; null when it came without one. */
export function changeSeqOf(record: unknown): number | null {
  if (!record || typeof record !== 'object') return null;
  const v = (record as Record<symbol, unknown>)[CHANGE_SEQ];
  return typeof v === 'number' ? v : null;
}

/**
 * keel's 412 (`precondition_failed`): the element moved past the counter sent,
 * nothing was written, and the live element rides as `current` (adapted, its
 * counter attached). Read structurally so a fake's error qualifies too.
 */
export function preconditionCurrent(err: unknown): ({ id: string; updated_at: string } & Record<string, unknown>) | null {
  if (!(err instanceof Error)) return null;
  const e = err as Error & { status?: unknown; code?: unknown; current?: unknown };
  if (e.status !== 412) return null;
  const c = e.current;
  if (!c || typeof c !== 'object' || typeof (c as { updated_at?: unknown }).updated_at !== 'string') return null;
  return c as { id: string; updated_at: string } & Record<string, unknown>;
}

/** An element as OnlyWorlds serves it, in disk shape. */
export type ServedElement = { id: string; updated_at: string } & Record<string, unknown>;

/** keel's 412: the element is past the counter sent, and nothing was written. */
export function isMoved(err: unknown): boolean {
  return err instanceof Error && (err as Error & { status?: unknown }).status === 412;
}

/** How often one edit is sent, at most, where its element changes on OnlyWorlds between each read and send. */
export const SENDS_PER_ROUND = 3;

/**
 * A PATCH over the copy just read, which it names by its counter, so a change made there since is never
 * written over unseen. `moved`: refused, nothing written, and this is the element as it is now (read again
 * where the refusal brought none; null, it is gone). A copy served without a counter goes without the
 * header, and the last write wins.
 */
export async function patchOver(
  client: {
    updateElement(type: ElementType, id: string, body: Record<string, unknown>, opts?: { ifMatch?: number }): Promise<ServedElement>;
    getElement(type: ElementType, id: string): Promise<ServedElement | null>;
  },
  type: ElementType, id: string, body: Record<string, unknown>, read: unknown,
): Promise<{ landed: ServedElement } | { moved: ServedElement | null }> {
  const seq = changeSeqOf(read);
  if (seq === null) return { landed: await client.updateElement(type, id, body) };
  try {
    return { landed: await client.updateElement(type, id, body, { ifMatch: seq }) };
  } catch (err) {
    if (!isMoved(err)) throw err;
    const moved = preconditionCurrent(err) ?? await client.getElement(type, id);
    // Refused, and yet at the counter sent: not the server's answer about a move (something between the two
    // spoke). A failure, said and tried again as any is, never a change to meet.
    if (moved && changeSeqOf(moved) === seq) throw err;
    return { moved };
  }
}
