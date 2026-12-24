/**
 * What was ticked, written: that field of that element, in its file, and no other byte of the world. What
 * was written since the review is kept, and the result says so: the tick was for the text that was seen.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MockFolderStore } from '../fixtures/mock-folder-store';
import { MonotonicClock } from '../fixtures/monotonic-clock';
import { applyImportPlan } from '../../src/import/apply-import-plan';
import { importIntoActiveWorld } from '../../src/setup/atlas-root-flow';
import { setActiveStore } from '../../src/core/active-store';
import { getState, patchSlice } from '../../src/core/state';
import { parsePayload } from '../../src/import/parse';
import { reconcile } from '../../src/import/reconcile';
import { mergedWords } from '../../src/middle/import-review';
import { tickFor } from '../../src/import/take-new';
import type { ImportPlan, ReconcileOptions } from '../../src/import/types';

let folder: MockFolderStore;
beforeEach(async () => {
  const clock = new MonotonicClock('2026-01-01T00:00:00.000Z');
  folder = new MockFolderStore();
  folder.setClock(clock.next);
  await folder.open(null);
});
afterEach(() => { setActiveStore(null); patchSlice('active', null as never); });

/** The plan with what may be ticked ticked, but for the fields named. */
async function planned(paste: unknown, not: string[] = [], opts: ReconcileOptions = {}): Promise<ImportPlan> {
  const parsed = parsePayload(paste);
  const held = await folder.listElements();
  const bare = reconcile(parsed, held, { onConflict: 'add', ...opts });
  const ticks = new Map(bare.differs.filter(d => !d.why && !not.includes(d.fields[0].field)).map(d => [d.key, tickFor(d)]));
  return reconcile(parsed, held, { onConflict: 'add', ...opts, ticks });
}
const body = async (id: string) => { const { local_updated_at: _at, ...rest } = structuredClone((await folder.getElement(id))!) as unknown as Record<string, unknown>; return rest; };

describe('a tick, written', () => {
  it('takes that field and nothing else; the rest of the element and of the world are as they were', async () => {
    const tarn = await folder.createElement('location', { name: 'Tarn' });
    const imke = await folder.createElement('character', { name: 'Imke', description: 'She does not know.', motivations: 'To know.', friends: [], birthplace: tarn.id });
    const loom = await folder.createElement('object', { name: 'The loom', description: 'It runs.' });
    const [imkeWas, loomWas, tarnWas] = [await body(imke.id), structuredClone(await folder.getElement(loom.id)), structuredClone(await folder.getElement(tarn.id))];
    const plan = await planned({ Character: [{ name: 'Imke', description: 'She knows.', motivations: 'That he stays.', reputation: 'Stubborn.' }], Object: [{ name: 'The loom', description: 'It stands.' }] }, ['motivations']);
    // Untick the loom too.
    plan.takes = plan.takes.filter(t => t.id === imke.id);
    const applied = await applyImportPlan(folder, plan);
    expect(await body(imke.id)).toEqual({ ...imkeWas, description: 'She knows.', reputation: 'Stubborn.' });
    expect(await folder.getElement(loom.id)).toEqual(loomWas);
    expect(await folder.getElement(tarn.id)).toEqual(tarnWas);
    expect(applied.taken.map(t => [t.name, t.field])).toEqual([['Imke', 'description']]);
  });

  it('all but one: the counts and the result line say what the files say', async () => {
    const imke = await folder.createElement('character', { name: 'Imke', description: 'She does not know.', motivations: 'To know.' });
    const loom = await folder.createElement('object', { name: 'The loom', description: 'It runs.' });
    const plan = await planned({ Character: [{ name: 'Imke', description: 'She knows.', motivations: 'That he stays.' }, { name: 'Joss' }], Object: [{ name: 'The loom', description: 'It stands.' }] }, ['motivations']);
    expect(plan.report).toMatchObject({ created: 1, added: 2, unchanged: 0 });
    const applied = await applyImportPlan(folder, plan);
    expect(applied).toMatchObject({ created: 1, added: 2, unchanged: 0, changedSince: 0, failures: [] });
    expect(mergedWords(plan.report, applied)).toBe('1 created, 2 added to, 2 new texts taken, 1 text left as yours');
    expect([(await folder.getElement(imke.id))!.motivations, (await folder.getElement(loom.id))!.description]).toEqual(['To know.', 'It stands.']);
  });

  it('a text of mine written since the review stays, and the result says so', async () => {
    const imke = await folder.createElement('character', { name: 'Imke', description: 'She does not know.', motivations: 'To know.' });
    const loom = await folder.createElement('object', { name: 'The loom', description: 'It runs.' });
    const plan = await planned({ Character: [{ name: 'Imke', description: 'She knows.', motivations: 'That he stays.', reputation: 'Stubborn.' }], Object: [{ name: 'The loom', description: 'It stands.' }] });
    await folder.updateElement(imke.id, { description: 'Typed meanwhile.' });
    const typed = await folder.updateElement(loom.id, { description: 'Typed too.' });
    const applied = await applyImportPlan(folder, plan);
    expect(await folder.getElement(imke.id)).toMatchObject({ description: 'Typed meanwhile.', motivations: 'That he stays.', reputation: 'Stubborn.' });
    expect(await folder.getElement(loom.id)).toEqual(typed);
    expect(applied).toMatchObject({ added: 1, unchanged: 1, changedSince: 2 });
    expect(applied.left.map(l => [l.name, l.field])).toEqual([['Imke', 'description'], ['The loom', 'description']]);
    expect(mergedWords(plan.report, applied)).toBe('0 created, 1 added to, 1 unchanged, 1 new text taken, 2 texts left as yours (2 changed after you ticked them)');
  });

  it('what came to say the same, or was emptied, since the review: neither is lost nor counted twice', async () => {
    const imke = await folder.createElement('character', { name: 'Imke', description: 'She does not know.', motivations: 'To know.' });
    const plan = await planned({ Character: [{ name: 'Imke', description: 'She knows.', motivations: 'That he stays.' }] });
    await folder.updateElement(imke.id, { description: 'She knows.', motivations: '' });
    const applied = await applyImportPlan(folder, plan);
    expect(await folder.getElement(imke.id)).toMatchObject({ description: 'She knows.', motivations: 'That he stays.' });
    expect(applied.taken.map(t => t.field)).toEqual(['motivations']);
    expect(applied.left).toEqual([]);
  });

  it('a start and its end: one of them written since, and both stay', async () => {
    const flood = await folder.createElement('event', { name: 'The flood', start_date: 10, end_date: 12 } as never);
    const plan = await planned({ Event: [{ name: 'The flood', start_date: 20, end_date: 22 }] });
    await folder.updateElement(flood.id, { end_date: 15 } as never);
    const applied = await applyImportPlan(folder, plan);
    expect(await folder.getElement(flood.id)).toMatchObject({ start_date: 10, end_date: 15 });
    expect(applied.taken).toEqual([]);
    expect(applied.left.map(l => l.field)).toEqual(['start_date', 'end_date']);
  });

  it('half of a statement ticked, the other half written since: mine stays whole, and is counted as changed', async () => {
    for (const [paste, since] of [[{ start_date: 1400, end_date: 1430 }, { start_date: 1440 }], [{ start_date: 1420 }, { end_date: 1410 }]] as const) {
      const war = await folder.createElement('event', { name: `War ${Object.keys(paste).length}`, start_date: 1400, end_date: 1450 } as never);
      const plan = await planned({ Event: [{ name: war.name, ...paste }] });
      expect(plan.report.taken).toHaveLength(1);
      const typed = await folder.updateElement(war.id, since as never);
      const applied = await applyImportPlan(folder, plan);
      expect(await folder.getElement(war.id)).toEqual(typed);
      expect(applied).toMatchObject({ taken: [], changedSince: 1, unchanged: 1 });
      expect(applied.left).toHaveLength(1);
    }
  });

  it("a story: the editor's own copy of the old one goes with the old one", async () => {
    const doc = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Old.' }] }] };
    const one = await folder.createElement('narrative', { name: 'One', story: 'Old.', atlas_richtext_json: doc } as never);
    await applyImportPlan(folder, await planned({ Narrative: [{ name: 'One', story: 'New.' }] }));
    const after = (await folder.getElement(one.id)) as unknown as Record<string, unknown>;
    expect(after.story).toBe('New.');
    expect(after.atlas_richtext_json ?? null).toBeNull();
  });

  it('a link to a new element that could not be saved is not taken', async () => {
    const tarn = await folder.createElement('location', { name: 'Tarn' });
    const imke = await folder.createElement('character', { name: 'Imke', birthplace: tarn.id });
    const create = folder.createElement.bind(folder);
    folder.createElement = (async (type: never, data: never) => { if ((data as { name?: string }).name === 'Vale') throw new Error('refused'); return create(type, data); }) as never;
    const plan = await planned({ Character: [{ name: 'Imke', birthplace: 'Vale' }], Location: [{ name: 'Vale' }] });
    expect(plan.report.taken).toHaveLength(1);
    const applied = await applyImportPlan(folder, plan);
    expect((await folder.getElement(imke.id))!.birthplace).toBe(tarn.id);
    expect(applied).toMatchObject({ added: 0, unlinked: 1, changedSince: 0, taken: [], left: [{ field: 'birthplace' }] });
  });

  it('a record marked hidden, into an element that was hidden at the review and is not any more', async () => {
    const imke = await folder.createElement('character', { name: 'Imke', description: 'A weaver.', hidden: true } as never);
    const plan = await planned({ Character: [{ name: 'Imke', description: 'The traitor.', hidden: true }] });
    expect(plan.report.taken).toHaveLength(1);
    await folder.updateElement(imke.id, { hidden: false } as never);
    const applied = await applyImportPlan(folder, plan);
    expect((await folder.getElement(imke.id))!.description).toBe('A weaver.');
    expect(applied.left.map(l => l.field)).toEqual(['description']);
  });
});

describe("the world's own block", () => {
  async function world(meta: Record<string, unknown>) {
    await folder.writeWorldMeta({ id: 'w', name: 'Vale', ...meta } as never);
    setActiveStore(folder as never);
    patchSlice('active', { worldId: 'w', meta: await folder.readWorldMeta(), opened: true } as never);
    return getState().active!.meta!;
  }
  const paste = { World: { name: 'Vale', description: 'Under water.', length_unit: 'ft' }, Character: [{ name: 'Imke' }] };

  it('a ticked description is taken with nothing else of it, on disk and on screen', async () => {
    const meta = await world({ description: 'A valley.', length_unit: 'm' });
    const plan = await planned(paste, ['length_unit'], { existingWorld: meta });
    const applied = await importIntoActiveWorld(plan);
    expect(await folder.readWorldMeta()).toMatchObject({ name: 'Vale', description: 'Under water.', length_unit: 'm' });
    expect(getState().active!.meta!.description).toBe('Under water.');
    expect(mergedWords(plan.report, applied)).toBe('1 created, 1 new text taken, 1 text left as yours');
  });

  it('written since the review, it stays', async () => {
    const meta = await world({ description: 'A valley.' });
    const plan = await planned(paste, [], { existingWorld: meta });
    await folder.writeWorldMeta({ ...meta, description: 'Typed.' } as never);
    const applied = await importIntoActiveWorld(plan);
    expect((await folder.readWorldMeta())!.description).toBe('Typed.');
    expect(applied).toMatchObject({ taken: [], changedSince: 1, worldFilled: ['length_unit'] });
    expect(applied.left.map(l => l.field)).toEqual(['description']);
  });
});
