// `date_labels` is a door's words for its reader (keel's MCP answers), never a field: a folder written
// from such an answer can hold it, and Atlas keeps the file as it is, but no write, share card,
// export or sameness check reads it as the element's own.
import { describe, expect, it } from 'vitest';
import { toV2WireShape } from '../../src/sync/ow-v2-client-adapter';
import { copyDiff } from '../../src/sync/same-copy';
import { isCardSkipField } from '../../src/core/share-payload';
import { MockFolderStore } from '../fixtures/mock-folder-store';
import { buildWorldExport } from '../../src/import/export-world';
import { normalizeRecord } from '../../src/import/normalize';

const ID = '019a2b3c-4d5e-7f60-8a9b-0c1d2e3f4a5b';
const labels = { birth_date: 'the 3rd of Thaw, 412 AF' };

describe('date_labels, a key a door derives', () => {
  it('is never in a write body, on a create or an update', () => {
    const body = { id: ID, name: 'Ana', birth_date: 412, date_labels: labels };
    for (const op of ['create', 'update'] as const) {
      const out = toV2WireShape(body as never, 'character', op);
      expect(out).not.toHaveProperty('date_labels');
      expect(out).toMatchObject({ name: 'Ana', birth_date: 412 });
    }
  });

  it('never makes a copy differ from the server\'s body, which never carries it', () => {
    const local = { id: ID, type: 'character', name: 'Ana', birth_date: 412, date_labels: labels };
    const remote = { id: ID, name: 'Ana', birth_date: 412 };
    expect(copyDiff(local as never, remote, 'character')).toEqual([]);
    // the control: a real field still differs
    expect(copyDiff({ ...local, name: 'Bea' } as never, remote, 'character')).toEqual(['name']);
  });

  it('is skipped on a share card', () => {
    expect(isCardSkipField('date_labels')).toBe(true);
    expect(isCardSkipField('birth_date')).toBe(false);
  });

  it('is not carried into a world an import makes, envelope or not', () => {
    for (const keepUnknown of [true, false]) {
      const out = normalizeRecord({ id: ID, name: 'Ana', x_note: 'kept', date_labels: labels } as never, 'character', { keepUnknown });
      expect(out.record).toMatchObject({ name: 'Ana', x_note: 'kept' });
      expect(out.record).not.toHaveProperty('date_labels');
    }
  });

  it('stays in the folder and leaves no export', async () => {
    const store = new MockFolderStore();
    await store.open(null);
    await store.writeWorldMeta({ name: 'Linked' } as never);
    await store.createElement('character', { id: ID, name: 'Ana', birth_date: 412, date_labels: labels } as never);
    expect(((await store.getElement(ID)) as unknown as Record<string, unknown>).date_labels).toEqual(labels);
    const data = await buildWorldExport(store) as Record<string, unknown>;
    const row = (data.elements as Record<string, Record<string, unknown>[]>).character[0];
    expect(row).toMatchObject({ name: 'Ana', birth_date: 412 });
    expect(row).not.toHaveProperty('date_labels');
  });
});
