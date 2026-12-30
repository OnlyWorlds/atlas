/**
 * "Overwrite with imported" takes the place of a text the review read, and of no other (1.154.0): one that came
 * after it was shown to nobody, so it stays, and the result says so.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { applyImportPlan } from '../../src/import/apply-import-plan';
import { parsePayload } from '../../src/import/parse';
import { reconcile } from '../../src/import/reconcile';
import { MockFolderStore } from '../fixtures/mock-folder-store';
import { MonotonicClock } from '../fixtures/monotonic-clock';

const S = '0192a000-0000-7000-8000-000000000c01';

let folder: MockFolderStore;
beforeEach(async () => {
  const clock = new MonotonicClock('2026-01-01T00:00:00.000Z');
  folder = new MockFolderStore();
  folder.setClock(clock.next);
  await folder.open(null);
});
const planned = async (paste: unknown) => reconcile(parsePayload(paste), await folder.listElements(), { onConflict: 'overwrite' });

describe('a text that came after the review', () => {
  it('is not written over by an update', async () => {
    await folder.createElementVerbatim('narrative', { id: S, type: 'narrative', name: 'The crossing', story: 'The ferry left.' } as never);
    const plan = await planned({ Narrative: [{ id: S, name: 'The crossing', story: 'Imported.', description: 'A night.' }] });
    await folder.updateElement(S, { story: 'Typed meanwhile.' });
    await applyImportPlan(folder, plan);
    expect((await folder.getElement(S))!.story).toBe('Typed meanwhile.');
  });

  it('nor by a create that meets an element made since', async () => {
    const plan = await planned({ Narrative: [{ id: S, name: 'The crossing', story: 'Imported.', description: 'A night.' }] });
    await folder.createElementVerbatim('narrative', { id: S, type: 'narrative', name: 'The crossing', story: 'Typed meanwhile.' } as never);
    await applyImportPlan(folder, plan);
    expect((await folder.getElement(S))!.story).toBe('Typed meanwhile.');
  });
});
