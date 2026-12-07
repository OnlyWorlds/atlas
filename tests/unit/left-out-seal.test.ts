/**
 * keel's seal (`left_out_seal`, folder spec §5 v0.3.29), the pure pieces: the wire carries it on an
 * update and never on a create, no comparison names it, a stamp's word from a write's answer never
 * carries it, a stamp that names it says it whole, keel's stub never holds it, and an import, an
 * export, a re-key and a published card all leave it out. The engine's roads:
 * `tests/integration/sync-engine.leftOutSeal.test.ts`.
 */
import { describe, it, expect } from 'vitest';
import { toV2WireShape } from '../../src/sync/ow-v2-client-adapter';
import { copyDiff } from '../../src/sync/same-copy';
import { diffFieldNames } from '../../src/sync/sync-engine';
import { stampedBody } from '../../src/store/sync-stamp';
import { stampKeptOf, stampWordOf } from '../../src/core/door-trail';
import { keptOnCreate } from '../../src/core/review-mark';
import { stubShape } from '../../src/sync/known-of';
import { normalizeRecord } from '../../src/import/normalize';
import { rekeyBody } from '../../src/store/rekey-body';
import { isCardFieldOf } from '../../src/core/share-payload';
import { LEFT_OUT_SEAL } from '../../src/core/constants';
import type { Element } from '../../src/core/types';

const SEAL = 'v1.c2VhbGVkIGlkcw.Zm9v';
const A = '00000000-0000-4000-8000-0000000a0001';
const B = '00000000-0000-4000-8000-0000000b0002';
const el = (extra: Record<string, unknown> = {}) =>
  ({ id: A, type: 'character', name: 'Ada', server_updated_at: '2026-12-07T09:00:00.000Z', local_updated_at: '2026-12-07T10:00:00.000Z', ...extra }) as unknown as Element;

describe('the wire', () => {
  it('an update carries the seal byte for byte; a create carries none', () => {
    const body = { ...el({ [LEFT_OUT_SEAL]: SEAL, description: 'v2' }) } as Record<string, unknown>;
    expect(toV2WireShape(body, 'character', 'update')[LEFT_OUT_SEAL]).toBe(SEAL);
    expect(toV2WireShape(body, 'character', 'create')).not.toHaveProperty(LEFT_OUT_SEAL);
  });
});

describe('never compared', () => {
  it('copyDiff and diffFieldNames name no seal, whichever side holds it', () => {
    expect(copyDiff(el({ [LEFT_OUT_SEAL]: SEAL }), { name: 'Ada' }, 'character')).toEqual([]);
    expect(copyDiff(el(), { name: 'Ada', [LEFT_OUT_SEAL]: SEAL }, 'character')).toEqual([]);
    expect(copyDiff(el({ [LEFT_OUT_SEAL]: 'a' }), { name: 'Ada', [LEFT_OUT_SEAL]: 'b' }, 'character')).toEqual([]);
    expect(diffFieldNames(el({ [LEFT_OUT_SEAL]: 'a' }), { id: A, type: 'character', name: 'Ada', [LEFT_OUT_SEAL]: 'b' })).toEqual([]);
  });
});

describe('a write\'s answer', () => {
  it('the words a stamp keeps from it never carry the seal', () => {
    const answer = { id: A, updated_at: 't', hidden: true, doors: { atlas: 't' }, x_review_proposed: { by: 's' }, [LEFT_OUT_SEAL]: 'new' };
    for (const kept of [stampKeptOf(answer), stampWordOf(answer), keptOnCreate(answer)]) {
      expect(kept ?? {}).not.toHaveProperty(LEFT_OUT_SEAL);
    }
  });

  it('a stamp that does not name the seal leaves the file\'s; one that names it says it whole', () => {
    const at = '2026-12-07T11:00:00.000Z';
    expect((stampedBody(el({ [LEFT_OUT_SEAL]: SEAL }), at) as unknown as Record<string, unknown>)[LEFT_OUT_SEAL]).toBe(SEAL);
    expect((stampedBody(el({ [LEFT_OUT_SEAL]: 'old' }), at, undefined, { [LEFT_OUT_SEAL]: SEAL }) as unknown as Record<string, unknown>)[LEFT_OUT_SEAL]).toBe(SEAL);
    expect(stampedBody(el({ [LEFT_OUT_SEAL]: 'old' }), at, undefined, { [LEFT_OUT_SEAL]: undefined })).not.toHaveProperty(LEFT_OUT_SEAL);
  });
});

describe('where the seal never goes', () => {
  it('keel\'s stub', () => {
    expect(stubShape({ id: A, type: 'character', name: 'Ada', known_of: true, updated_at: 't', [LEFT_OUT_SEAL]: SEAL })).not.toHaveProperty(LEFT_OUT_SEAL);
  });

  it('an import: a seal on a read of the source world, on the envelope\'s keep-unknown road too', () => {
    for (const keepUnknown of [false, true]) {
      const out = normalizeRecord({ id: A, name: 'Ada', x_note: 'kept', [LEFT_OUT_SEAL]: SEAL }, 'character', { keepUnknown });
      expect(JSON.stringify(out)).toContain('kept');
      expect(JSON.stringify(out)).not.toContain(SEAL);
    }
  });

  it('a re-key leaves it as it was, never read as an id', () => {
    const { body } = rekeyBody(el({ [LEFT_OUT_SEAL]: A }), new Map([[A, B]]));
    expect((body as unknown as Record<string, unknown>)[LEFT_OUT_SEAL]).toBe(A);
  });

  it('a published card (no field of the world: `isWorldFieldOf`, serial 155\'s case)', () => {
    expect(isCardFieldOf(el({ [LEFT_OUT_SEAL]: SEAL }), LEFT_OUT_SEAL)).toBe(false);
  });
});
