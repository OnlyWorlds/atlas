/**
 * An import and pictures that are files of a world's folder (`src/core/own-picture.ts`): it brings no files, so a path
 * comes in only where its file is in this world, never over an address, and one that stays out is said.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MockFolderStore } from '../fixtures/mock-folder-store';
import { applyImportPlan } from '../../src/import/apply-import-plan';
import { parsePayload } from '../../src/import/parse';
import { reconcile } from '../../src/import/reconcile';
import { picturesOutLine, saidLines, stayedOutWords } from '../../src/middle/import-review';
import { mountImportRoom } from '../../src/middle/import-room';
import { ToastManager } from '../../src/ui/toast-manager';
import { setActiveStore } from '../../src/core/active-store';
import { getState, patchSlice } from '../../src/core/state';
import type { ImportPlan, ReconcileOptions } from '../../src/import/types';
import type { Element } from '../../src/core/types';

const id = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const PATH = 'media/mara.png';
const A = 'https://example.com/a.png';
const HERE: ReadonlySet<string> = new Set([PATH, 'media/wren é.png']);

let folder: MockFolderStore;
beforeEach(async () => { folder = new MockFolderStore(); await folder.open(null); });

async function run(payload: unknown, opts: ReconcileOptions = {}): Promise<ImportPlan> {
  const plan = reconcile(parsePayload(payload), await folder.listElements(), opts);
  expect((await applyImportPlan(folder, plan)).failures).toEqual([]);
  return plan;
}
const hold = (image_url: string | undefined, type = 'character', more: object = {}) => folder.createElement(type as 'character', { id: id(1), name: 'Mara', ...(image_url === undefined ? {} : { image_url }), ...more } as Partial<Element>);
const mara = async () => (await folder.getElement(id(1)))!;

describe('a path whose file is not in this world', () => {
  it('stays out of a new element, which comes in with the rest, and is said', async () => {
    const plan = await run({ Character: [{ id: id(1), name: 'Mara', image_url: PATH, description: 'Keeps the lamp' }] });
    expect('image_url' in await mara()).toBe(false);
    expect((await mara()).description).toBe('Keeps the lamp');
    expect(plan.report.picturesOut).toEqual([{ type: 'character', name: 'Mara', path: PATH }]);
  });

  it.each(['add', 'overwrite'] as const)('leaves a held one as it is (%s)', async (onConflict) => {
    await hold(undefined);
    const plan = await run({ Character: [{ name: 'Mara', image_url: PATH, description: 'Keeps the lamp' }] }, { onConflict });
    expect(await mara()).toMatchObject({ description: 'Keeps the lamp' });
    expect('image_url' in await mara()).toBe(false);
    expect(plan.report.picturesOut).toHaveLength(1);
  });

  it('a Map keeps its own size with it', async () => {
    await hold(undefined, 'map', { width: 10, height: 20 });
    await run({ Map: [{ name: 'Mara', image_url: 'media/shore.png', width: 900, height: 800 }] }, { onConflict: 'overwrite' });
    expect(await mara()).toMatchObject({ width: 10, height: 20 });
  });

  it('the world\'s own stays out of a new world', async () => {
    const plan = await run({ World: { name: 'Shore', image_url: 'media/shore.png' }, Character: [{ name: 'Mara' }] });
    expect(plan.worldMeta && 'image_url' in plan.worldMeta).toBe(false);
    expect(plan.report.picturesOut).toEqual([{ type: 'world', name: 'Shore', path: 'media/shore.png' }]);
  });

  it('is not said where nothing would have come in: the same path is here, an address is, or hers are kept as they are', async () => {
    await hold(PATH);
    const again = { Character: [{ name: 'Mara', image_url: PATH }] };
    for (const onConflict of ['add', 'overwrite', 'skip'] as const) expect((await run(again, { onConflict })).report.picturesOut).toEqual([]);
    expect((await mara()).image_url).toBe(PATH);
    await folder.updateElement(id(1), { image_url: A });
    for (const onConflict of ['add', 'overwrite'] as const) expect((await run(again, { onConflict })).report.picturesOut).toEqual([]);
  });
});

describe('a path whose file is here', () => {
  it('comes in, as the folder spec reads it', async () => {
    const plan = await run({ Character: [{ id: id(1), name: 'Mara', image_url: PATH }, { id: id(2), name: 'Wren', image_url: 'media/wren%20%C3%A9.png' }] }, { pictures: HERE });
    expect((await mara()).image_url).toBe(PATH);
    expect((await folder.getElement(id(2)))!.image_url).toBe('media/wren%20%C3%A9.png');
    expect(plan.report.picturesOut).toEqual([]);
  });

  it('keeps naming that file where the element gets another id', async () => {
    const inOwn = `media/${id(1)}/mara.png`;
    await folder.createElement('character', { id: id(1), name: 'Somebody else' });
    const plan = await run({ Character: [{ id: id(1), name: 'Mara', image_url: inOwn, description: `See [her](ow://character/${id(1)})` }] }, { pictures: new Set([inOwn]) });
    const made = plan.creates[0].data;
    expect(made.id).not.toBe(id(1));
    expect(made.image_url).toBe(inOwn);
    expect(made.description).toContain(String(made.id));
  });

  it.each(['add', 'overwrite'] as const)('never takes the place of an address (%s), and is offered nowhere', async (onConflict) => {
    await hold(A);
    const plan = await run({ Character: [{ name: 'Mara', image_url: PATH, description: 'Keeps the lamp' }] }, { onConflict, pictures: HERE });
    expect(await mara()).toMatchObject({ image_url: A, description: 'Keeps the lamp' });
    expect(plan.differs).toEqual([]);
    expect(plan.report.left).toEqual([]);
  });

  it('nor of one that came since the review', async () => {
    await hold(undefined);
    const plan = reconcile(parsePayload({ Character: [{ name: 'Mara', image_url: PATH }] }), await folder.listElements(), { onConflict: 'add', pictures: HERE });
    await folder.updateElement(id(1), { image_url: A });
    await applyImportPlan(folder, plan);
    expect((await mara()).image_url).toBe(A);
  });

  it.each(['add', 'overwrite'] as const)('a Map that keeps its address keeps its size (%s)', async (onConflict) => {
    await hold(A, 'map');
    await run({ Map: [{ name: 'Mara', image_url: PATH, width: 900, height: 800 }] }, { onConflict, pictures: HERE });
    expect(await mara()).toMatchObject({ image_url: A });
    expect('width' in await mara()).toBe(false);
  });

  it('nor the world\'s', () => {
    const parsed = parsePayload({ World: { name: 'Shore', image_url: PATH }, Character: [{ name: 'Mara' }] });
    const into = (image_url: string) => reconcile(parsed, [], { onConflict: 'add', pictures: HERE, existingWorld: { name: 'Shore', image_url } }).report;
    expect(into(A)).toMatchObject({ worldFilled: [], left: [], picturesOut: [] });
    expect(into('')).toMatchObject({ worldFilled: ['image_url'], picturesOut: [] });
  });
});

describe('what is said', () => {
  const out = (n: number) => Array.from({ length: n }, (_, i) => ({ type: 'character' as const, name: ['Mara', 'Oda', 'Wren', 'Ilse', 'Bo', 'Cy'][i], path: PATH }));
  const line = (list: ImportPlan['report']['picturesOut']) => picturesOutLine(list, s => s);
  it('one line, however many', () => {
    expect(line([])).toBe('');
    expect(line(out(1))).toBe('The picture of Mara is a file that did not come with this import, so it stays out');
    expect(line([...out(2), { type: 'world', name: 'Shore', path: PATH }])).toBe('The pictures of Mara, Oda and the world are files that did not come with this import, so they stay out');
    expect(line(out(6))).toBe('The pictures of Mara, Oda, Wren and 3 more are files that did not come with this import, so they stay out');
  });
  it('stands in the review as text, and in the line after the import', async () => {
    const plan = reconcile(parsePayload({ Character: [{ name: '<b>Mara', image_url: PATH, friends: ['Nobody'] }] }), []);
    expect(saidLines(plan.report, 'add')).toEqual(['The picture of <bdi>&lt;b&gt;Mara</bdi> is a file that did not come with this import, so it stays out']);
    expect(stayedOutWords(plan.report)).toContain('1 link to missing elements dropped. The picture of ');
  });
});

describe('in the Data room', () => {
  let room: HTMLElement;
  let unmount: () => void;
  const said = () => [...room.querySelectorAll('[data-role="said"] li')].map(l => l.textContent);
  const load = (payload: unknown): void => {
    room.querySelector<HTMLTextAreaElement>('[data-role="paste"]')!.value = JSON.stringify(payload);
    room.querySelector<HTMLElement>('[data-action="load"]')!.click();
  };
  beforeEach(async () => {
    await hold(undefined);
    setActiveStore(folder as never);
    patchSlice('registry', { ...getState().registry, worlds: [{ id: 'w', name: 'Shore' }] } as never);
    patchSlice('active', { worldId: 'w', meta: { id: 'w', name: 'Shore' }, opened: true } as never);
    patchSlice('data', { elements: await folder.listElements(), loading: false } as never);
    room = document.createElement('div');
    document.body.appendChild(room);
    unmount = mountImportRoom(room, new ToastManager());
  });
  afterEach(() => { unmount(); document.body.innerHTML = ''; setActiveStore(null); patchSlice('active', null as never); patchSlice('data', { elements: [] } as never); });

  it('the open world is asked for its files: what it holds comes in, the other is named, and the merge writes just that', async () => {
    folder.mediaFiles = [PATH];
    load({ Character: [{ name: 'Mara', image_url: PATH }, { name: 'Oda', image_url: 'media/oda.png' }] });
    await vi.waitFor(() => expect(said()).toEqual(['The picture of Oda is a file that did not come with this import, so it stays out']));
    room.querySelector<HTMLElement>('[data-action="import"]')!.click();
    await vi.waitFor(async () => expect((await mara()).image_url).toBe(PATH));
    await vi.waitFor(async () => expect((await folder.listElements()).find(e => e.name === 'Oda')).toBeTruthy());
    expect((await folder.listElements()).find(e => e.name === 'Oda')!.image_url).toBe(undefined);
  });

  it('an import that names no such file asks for none', () => {
    const asked = vi.spyOn(folder, 'listMediaFiles');
    load({ Character: [{ name: 'Mara', image_url: A }] });
    expect(said()).toEqual([]);
    expect(asked).not.toHaveBeenCalled();
  });
});
