/**
 * "Overwrite with imported" takes the place of what the review read, and of nothing else (1.154.0): a field that
 * changed after it was shown to nobody, so it stays, and the result names it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setActiveStore } from '../../src/core/active-store';
import { getState, patchSlice } from '../../src/core/state';
import { defaultRegistry, type WorldRegistryEntry } from '../../src/core/types';
import { applyImportPlan } from '../../src/import/apply-import-plan';
import { parsePayload } from '../../src/import/parse';
import { reconcile } from '../../src/import/reconcile';
import { mountImportRoom } from '../../src/middle/import-room';
import { mergedWords } from '../../src/middle/import-review';
import { ToastManager } from '../../src/ui/toast-manager';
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
const RICH = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Imported.' }] }] };
const ONE = { id: S, name: 'The crossing', story: 'Imported.', atlas_richtext_json: RICH, description: 'A night.' };
const put = (body: Record<string, unknown> = {}) => folder.createElementVerbatim('narrative', { id: S, type: 'narrative', name: 'The crossing', story: 'The ferry left.', ...body } as never);
const now = async () => (await folder.getElement(S))!;

describe('a text that came after the review', () => {
  it('is not written over by an update; its rich text stays out too, the other fields go in, and the result names it', async () => {
    await put();
    const plan = await planned({ Narrative: [ONE] });
    await folder.updateElement(S, { story: 'Typed meanwhile.' });
    const applied = await applyImportPlan(folder, plan);
    expect(await now()).toMatchObject({ story: 'Typed meanwhile.', description: 'A night.' });
    expect((await now()).atlas_richtext_json).toBeUndefined();
    expect(applied).toMatchObject({ updated: 1, unchanged: 0, changedSince: 1, left: [{ id: S, name: 'The crossing', field: 'story', text: true }], failures: [] });
    expect(mergedWords(plan.report, applied)).toBe('0 created, 1 updated, 1 text left as yours (changed since the review: The crossing: story)');
  });

  it('nor by a create that meets an element made since', async () => {
    const plan = await planned({ Narrative: [ONE] });
    await put({ story: 'Typed meanwhile.' });
    const applied = await applyImportPlan(folder, plan);
    expect(await now()).toMatchObject({ story: 'Typed meanwhile.', description: 'A night.' });
    expect(applied).toMatchObject({ created: 0, updated: 1, changedSince: 1 });
  });

  it('nor by one that meets an element come in while the import runs; one with no text yet takes the text', async () => {
    const T = '0192a000-0000-7000-8000-000000000c02';
    const plan = await planned({ Narrative: [{ name: 'First', story: 'One.' }, ONE, { id: T, name: 'The far shore', story: 'Fog.' }] });
    const make = folder.createElement.bind(folder);
    vi.spyOn(folder, 'createElement').mockImplementation(async (type, data) => {
      const made = await make(type, data);
      if (data.name === 'First') {
        await put({ story: 'Typed meanwhile.' });
        await folder.createElementVerbatim('narrative', { id: T, type: 'narrative', name: 'The far shore' } as never);
      }
      return made;
    });
    const applied = await applyImportPlan(folder, plan);
    expect([(await now()).story, (await folder.getElement(T))!.story]).toEqual(['Typed meanwhile.', 'Fog.']);
    expect(applied).toMatchObject({ created: 1, updated: 2, changedSince: 1 });
  });

  it('emptied since is changed too, and an import with nothing but the text writes nothing', async () => {
    await put();
    const plan = await planned({ Narrative: [{ id: S, story: 'Imported.', name: 'The crossing' }] });
    delete plan.updates[0].patch.name;
    await folder.updateElement(S, { story: '' });
    const was = await now();
    const applied = await applyImportPlan(folder, plan);
    expect(await now()).toEqual(was);
    expect(applied).toMatchObject({ updated: 0, unchanged: 1, changedSince: 1 });
  });
});

describe('any other field that changed after the review', () => {
  const [ANA, BO, CY] = [1, 2, 3].map(n => `0192a000-0000-7000-8000-000000000c1${n}`);
  beforeEach(async () => {
    for (const [id, name] of [[BO, 'Bo'], [CY, 'Cy']]) await folder.createElementVerbatim('character', { id, type: 'character', name } as never);
    await folder.createElementVerbatim('character', { id: ANA, type: 'character', name: 'Ana', description: 'Sells mules.', background: 'From the hills.', friends: [BO] } as never);
  });
  const ana = async () => (await folder.getElement(ANA))!;
  const theirs = { id: ANA, name: 'Ana', description: 'Buys mules.', background: 'From the coast.', friends: [CY] };

  it('a description stays, and the result names it by field; the rest goes in', async () => {
    const plan = await planned({ Character: [theirs] });
    await folder.updateElement(ANA, { description: 'Typed meanwhile.' });
    const applied = await applyImportPlan(folder, plan);
    expect(await ana()).toMatchObject({ description: 'Typed meanwhile.', background: 'From the coast.', friends: [CY] });
    expect(applied).toMatchObject({ updated: 1, changedSince: 1, left: [{ id: ANA, name: 'Ana', field: 'description', text: true }] });
    expect(mergedWords(plan.report, applied)).toBe('0 created, 1 updated, 1 text left as yours (changed since the review: Ana: description)');
  });

  it('a list of links stays whole', async () => {
    const plan = await planned({ Character: [theirs] });
    await folder.updateElement(ANA, { friends: [BO, S] } as never);
    const applied = await applyImportPlan(folder, plan);
    expect(await ana()).toMatchObject({ description: 'Buys mules.', background: 'From the coast.', friends: [BO, S] });
    expect(applied).toMatchObject({ updated: 1, changedSince: 1, left: [{ id: ANA, field: 'friends', text: false }] });
  });

  it('an element nobody changed is taken whole', async () => {
    const applied = await applyImportPlan(folder, await planned({ Character: [theirs] }));
    expect(await ana()).toMatchObject({ description: 'Buys mules.', background: 'From the coast.', friends: [CY] });
    expect(applied).toMatchObject({ updated: 1, changedSince: 0, left: [] });
  });

  it('a value that is the import\'s already, or has other line ends alone, is not called changed', async () => {
    await folder.updateElement(ANA, { background: 'From the hills.\nAnd back.' });
    const plan = await planned({ Character: [theirs] });
    await folder.updateElement(ANA, { description: 'Buys mules.', friends: [CY], background: 'From the hills.\r\nAnd back.' } as never);
    const applied = await applyImportPlan(folder, plan);
    expect((await ana()).background).toBe('From the coast.');
    expect(applied).toMatchObject({ updated: 1, changedSince: 0, left: [] });
  });

  it('a start and its end stay together, as they do where one is ticked', async () => {
    const E = '0192a000-0000-7000-8000-000000000c21';
    await folder.createElementVerbatim('event', { id: E, type: 'event', name: 'The siege', start_date: 100, end_date: 110 } as never);
    const plan = await planned({ Event: [{ id: E, name: 'The siege', start_date: 200, end_date: 210, description: 'Long.' }] });
    await folder.updateElement(E, { end_date: 120 } as never);
    const applied = await applyImportPlan(folder, plan);
    expect(await folder.getElement(E)).toMatchObject({ start_date: 100, end_date: 120, description: 'Long.' });
    expect(applied.left.map(l => [l.field, l.text])).toEqual([['start_date', false], ['end_date', false]]);
  });

  it('an element made since takes what is empty there, and what it holds stays and is named', async () => {
    await folder.deleteElement(ANA);
    const plan = await planned({ Character: [theirs] });
    await folder.createElementVerbatim('character', { id: ANA, type: 'character', name: 'Ana', description: 'Typed meanwhile.', background: '  ', friends: [BO] } as never);
    const applied = await applyImportPlan(folder, plan);
    expect(await ana()).toMatchObject({ description: 'Typed meanwhile.', background: 'From the coast.', friends: [BO] });
    expect(applied.left.map(l => l.field)).toEqual(['description', 'friends']);
  });
});

describe('what is taken as before', () => {
  it('the text the review read, whatever its line ends and whatever else changed beside it', async () => {
    await put();
    const plan = await planned({ Narrative: [ONE] });
    await folder.updateElement(S, { story: 'The ferry left.\r\n', atlas_richtext_json: { type: 'doc', content: [] }, subtype: 'x' } as never);
    const applied = await applyImportPlan(folder, plan);
    expect(await now()).toMatchObject({ story: 'Imported.', atlas_richtext_json: RICH, description: 'A night.', subtype: 'x' });
    expect(applied).toMatchObject({ updated: 1, changedSince: 0, left: [], leftSince: [] });
  });

  it('the very text of the import, come by another way; and an element no longer here fails in the store\'s words', async () => {
    await put();
    const plan = await planned({ Narrative: [ONE] });
    await folder.updateElement(S, { story: 'Imported.' });
    expect(await applyImportPlan(folder, plan)).toMatchObject({ updated: 1, changedSince: 0 });
    expect((await now()).atlas_richtext_json).toEqual(RICH);
    await folder.deleteElement(S);
    expect(await applyImportPlan(folder, plan)).toMatchObject({ updated: 0, changedSince: 0, failures: [{ element_id: S }] });
  });

  it('two records of one element: the later still takes the place of the earlier, and neither that of a new text', async () => {
    await put();
    const plan = await planned({ Narrative: [ONE] });
    plan.updates.push({ ...plan.updates[0], patch: { story: 'Imported twice.' } });
    await applyImportPlan(folder, plan);
    expect((await now()).story).toBe('Imported twice.');
    await folder.updateElement(S, { story: 'Typed meanwhile.' });
    const applied = await applyImportPlan(folder, plan);
    expect((await now()).story).toBe('Typed meanwhile.');
    expect([applied.changedSince, applied.left.length]).toEqual([1, 1]);
  });
});

describe('the words', () => {
  it('names five, then counts; one without a name by its type', async () => {
    const names = ['A one', 'B two', 'C three', '', 'E five', 'F six', 'G seven'];
    const made = [];
    for (const name of names) made.push(await folder.createElement('narrative', { name, story: 'Mine.' }));
    const plan = await planned({ Narrative: made.map(m => ({ id: m.id, name: m.name || 'x', story: 'Imported.' })) });
    // Matched by id with another name is a new element: the plan is made for each as it stands.
    plan.updates = made.map(m => ({ type: 'narrative', id: m.id, patch: { story: 'Imported.' }, read: { story: 'Older.' } }));
    plan.creates = [];
    const applied = await applyImportPlan(folder, plan);
    expect(mergedWords(plan.report, applied)).toContain('7 texts left as yours (changed since the review: A one: story; B two: story; C three: story; the unnamed narrative: story; E five: story; 2 more)');
  });
});

describe('the review on the screen', () => {
  const W = 'w-import';
  let room: HTMLElement;
  let unmount: () => void;
  const list = async () => patchSlice('data', { elements: await folder.listElements(), loading: false } as never);
  beforeEach(async () => {
    await put();
    setActiveStore(folder as never);
    patchSlice('registry', { ...defaultRegistry(), worlds: [{ id: W, name: 'W', state: 'local-only' } as unknown as WorldRegistryEntry] });
    patchSlice('active', { worldId: W, meta: { id: W, name: 'W' }, opened: true } as never);
    await list();
    room = document.body.appendChild(document.createElement('div'));
    unmount = mountImportRoom(room, new ToastManager());
    room.querySelector<HTMLTextAreaElement>('[data-role="paste"]')!.value = JSON.stringify({ Narrative: [ONE] });
    room.querySelector<HTMLElement>('[data-action="load"]')!.click();
    const over = room.querySelector<HTMLInputElement>('input[value="overwrite"]')!;
    over.checked = true;
    over.dispatchEvent(new Event('change', { bubbles: true }));
  });
  afterEach(() => {
    unmount();
    document.body.innerHTML = '';
    vi.restoreAllMocks();
    setActiveStore(null);
    patchSlice('active', null);
    patchSlice('registry', defaultRegistry());
    patchSlice('data', { elements: [], loading: false } as never);
  });
  const merge = async (): Promise<void> => {
    room.querySelector<HTMLElement>('[data-action="import"]')!.click();
    await vi.waitFor(() => expect(room.querySelector('[data-action="import"]')).toBeNull());
  };

  it('a text come in while it stands is left, though the review was drawn again with it', async () => {
    const said = vi.spyOn(ToastManager.prototype, 'show').mockImplementation(() => {});
    await folder.updateElement(S, { story: 'Typed meanwhile.', description: 'Mine.' });
    await list();
    await merge();
    expect(await now()).toMatchObject({ story: 'Typed meanwhile.', description: 'Mine.' });
    expect(said.mock.calls.map(c => c[0])).toContain('Merged into W · 0 created, 1 updated, 2 texts left as yours (changed since the review: The crossing: story, description)');
    // Loaded again, the review has read it: the person's press takes its place.
    room.querySelector<HTMLTextAreaElement>('[data-role="paste"]')!.value = JSON.stringify({ Narrative: [ONE] });
    room.querySelector<HTMLElement>('[data-action="load"]')!.click();
    const over = room.querySelector<HTMLInputElement>('input[value="overwrite"]')!;
    over.checked = true;
    over.dispatchEvent(new Event('change', { bubbles: true }));
    await merge();
    expect(await now()).toMatchObject({ story: 'Imported.', description: 'A night.' });
    expect(getState().data.elements[0].story).toBe('Imported.');
  });
});
