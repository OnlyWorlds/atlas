/**
 * Make online asks about the Maps whose picture is a file of this world alone (`image_media_id`, which never
 * syncs): left unasked, the Map arrives online with no picture and only its maker sees one. Driven through the
 * dialog, keel and the media edge played by MSW; the Map's own page offers the same afterwards.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { http, HttpResponse } from 'msw';
import { mswServer } from '../setup';
import { world, putEl } from './route2-gate/harness';
import { mountKeel, openLocalWorld, setUp, tearDown, refuseBulkAsForeign, NEW_WORLD, V2, WORLD_KEY, type Keel } from './make-online-create-harness';
import { MakeOnlineModal } from '../../src/ui/make-online-modal';
import { ToastManager } from '../../src/ui/toast-manager';
import { getState, patchSlice } from '../../src/core/state';
import { setEdgeOriginsForTests } from '../../src/sync/media-upload';
import { mapsWithPictureHere, putMapPicturesOnline, picturesLeftLine } from '../../src/sync/map-pictures';
import { buildMapLocalImageRow } from '../../src/middle/element-detail-map-image';
import type { FsFolderStore } from '../../src/store/folder-store-fs';
import type { WorldMap, WorldRegistryEntry } from '../../src/core/types';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const EDGE = 'https://edge.test/v1/upload';
let keel: Keel;
let store: FsFolderStore;
let up: string[];

/** The media edge: the nth file sent gets the address of `file<n>`; those in `refused` are turned away. (jsdom's File loses its bytes in Node's fetch, so files are told apart by their order.) */
function mountEdge(refused: readonly string[] = [], ticketStatus = 201): void {
  up = [];
  let nth = 0;
  mswServer.use(
    http.post(`${V2}/media/ticket`, () => ticketStatus === 201
      ? HttpResponse.json({ ticket: 't', upload_url: EDGE, prefix: `u/${NEW_WORLD}/`, max_bytes: 15_728_640, exp: 0, uses: 1 }, { status: 201 })
      : HttpResponse.json({ error: { type: 'permission_error', code: 'storage_full', message: 'full', param: null } }, { status: ticketStatus })),
    http.post(EDGE, () => {
      const words = `file${++nth}`;
      if (refused.includes(words)) return HttpResponse.json({ error: 'unsupported_type' }, { status: 415 });
      up.push(words);
      return HttpResponse.json({ url: `https://media.onlyworlds.com/u/${NEW_WORLD}/${words}.png` }, { status: 201 });
    }),
  );
}

/** A local world: `pictured` Maps with a file each, one Map with an address, one with no picture. */
async function drawnWorld(pictured: number): Promise<void> {
  const root = world();
  for (let i = 1; i <= pictured; i++) putEl(root, { id: id(i), type: 'map', name: `Skerry ${i}`, width: 400, height: 300 });
  putEl(root, { id: id(90), type: 'map', name: 'Far', image_url: 'https://example.com/far.png', width: 10, height: 10 });
  putEl(root, { id: id(91), type: 'map', name: 'Bare', width: 10, height: 10 });
  store = await openLocalWorld(root);
  for (let i = 1; i <= pictured; i++) {
    const m = await store.addMedia(id(i), new File([`file${i}`], `skerry-${i}.png`, { type: 'image/png' }), 'base-image');
    await store.updateMap(id(i), { image_media_id: m.id });
  }
  patchSlice('data', { ...getState().data, elements: await store.listElements() });
}

function dialog(): HTMLElement {
  document.body.insertAdjacentHTML('beforeend', '<div id="toast-container"></div>');
  const toasts = new ToastManager();
  toasts.init();
  new MakeOnlineModal(toasts).open();
  return document.querySelector<HTMLElement>('[data-modal="make-online"]')!;
}
const box = (modal: HTMLElement, pane = 'create') => modal.querySelector<HTMLInputElement>(`[data-route-pane="${pane}"] input[name="map-pictures"]`);
async function send(modal: HTMLElement): Promise<string> {
  const fill = (name: string, value: string) => { modal.querySelector<HTMLInputElement>(`input[name="${name}"]`)!.value = value; };
  fill('signin-login', 'walker@example.com');
  fill('signin-password', 'right');
  fill('create-pin', '1234');
  modal.querySelector<HTMLFormElement>('[data-form="create-route"]')!.requestSubmit();
  return vi.waitFor(() => {
    const t = [...document.querySelectorAll<HTMLElement>('.ow-toast')].find(el => /Moppetopia is online/.test(el.textContent ?? ''));
    expect(t).toBeDefined();
    return t!.textContent!;
  }, { timeout: 5000 });
}
const urlHere = async (n: number) => ((await store.getElement(id(n))) as WorldMap).image_url || null;
const urlOnline = (n: number) => (keel.server.state.get('map')?.get(id(n)) as { image_url?: string } | undefined)?.image_url || null;

beforeEach(() => { setUp(); keel = mountKeel(); setEdgeOriginsForTests(['https://edge.test']); mountEdge(); });
afterEach(() => { setEdgeOriginsForTests(null); tearDown(); });

describe('Make online and the pictures of Maps', () => {
  it('a world whose Maps have no picture of their own here is asked nothing', async () => {
    await drawnWorld(0);
    const modal = dialog();
    expect(box(modal)).toBeNull();
    expect(box(modal, 'link')).toBeNull();
    expect(await send(modal)).not.toMatch(/picture/i);
  });

  it('asked in both forms, never ticked beforehand, with who can see it', async () => {
    await drawnWorld(1);
    const modal = dialog();
    for (const pane of ['create', 'link']) expect(box(modal, pane)!.checked, pane).toBe(false);
    const words = box(modal)!.closest('label')!.textContent!.replace(/\s+/g, ' ');
    expect(words).toContain('Put the picture of Skerry 1 online too');
    expect(words).toContain('Anyone with its link can see it, even in a private world.');
  });

  it('names every Map whose picture goes, however many, and says which of them are hidden', async () => {
    await drawnWorld(6);
    await store.updateMap(id(5), { hidden: true } as never);
    patchSlice('data', { ...getState().data, elements: await store.listElements() });
    const asked = box(dialog())!.closest('label')!.textContent!.replace(/\s+/g, ' ');
    expect(asked).toContain('Put the pictures of Skerry 1, Skerry 2, Skerry 3, Skerry 4, Skerry 5 and Skerry 6 online too');
    expect(asked).toContain('That includes Skerry 5, which is hidden.');
  });

  it('ticked: the file goes up, the Map has its address here and online, and keeps its file', async () => {
    await drawnWorld(2);
    const modal = dialog();
    expect(box(modal)!.closest('label')!.textContent).toContain('Put the pictures of Skerry 1 and Skerry 2 online too');
    box(modal)!.checked = true;
    expect(await send(modal)).toMatch(/4 elements and 2 pictures uploaded/);
    expect(up).toEqual(['file1', 'file2']);
    for (const n of [1, 2]) {
      expect(await urlHere(n)).toBe(`https://media.onlyworlds.com/u/${NEW_WORLD}/file${n}.png`);
      expect(((await store.getElement(id(n))) as WorldMap).image_media_id, 'the file stays').toBeTruthy();
      await vi.waitFor(() => expect(urlOnline(n)).toBe(`https://media.onlyworlds.com/u/${NEW_WORLD}/file${n}.png`), { timeout: 10_000 });
    }
    expect(await urlHere(90), 'an address of its own is left alone').toBe('https://example.com/far.png');
    expect(await urlHere(91)).toBeNull();
    expect(mapsWithPictureHere(getState().data.elements)).toEqual([]);
  }, 15_000);

  it('not ticked: nothing goes up, and the way to do it later is said', async () => {
    await drawnWorld(1);
    expect(await send(dialog())).toContain("The picture of Skerry 1 stayed here. To put it online later, open the Map's page.");
    expect(up).toEqual([]);
    expect(await urlHere(1)).toBeNull();
  });

  it('one that is turned away is named with its reason; the others go up and the world is online', async () => {
    await drawnWorld(3);
    mountEdge(['file2']);
    const modal = dialog();
    box(modal)!.checked = true;
    const said = await send(modal);
    expect(said).toMatch(/and 2 pictures uploaded/);
    expect(said).toContain('The picture of Skerry 2 did not go online. OnlyWorlds takes pictures as WebP, PNG, JPEG or AVIF.');
    expect(await Promise.all([1, 2, 3].map(urlHere))).toEqual([expect.stringContaining('file1'), null, expect.stringContaining('file3')]);
    expect(document.querySelector('[data-modal="make-online"]')).toBeNull();
  });

  it('no storage left: said once for all of them', async () => {
    await drawnWorld(2);
    mountEdge([], 403);
    const modal = dialog();
    box(modal)!.checked = true;
    const said = await send(modal);
    expect(said).toContain('The pictures of Skerry 1 and Skerry 2 did not go online. Your OnlyWorlds account has used all');
    expect(said.match(/used all/g)).toHaveLength(1);
  });

  it("afterwards the Map's own page puts the same file online; a local world's page does not offer it", async () => {
    await drawnWorld(1);
    const toasts = new ToastManager();
    const row = () => buildMapLocalImageRow(getState().data.elements.find(e => e.id === id(1)) as WorldMap, toasts);
    const button = (r: HTMLElement) => r.querySelector<HTMLButtonElement>('[data-action="put-map-picture-online"]');
    const local = row();
    await vi.waitFor(() => expect(local.textContent).toContain('skerry-1.png'));
    expect(button(local)).toBeNull();
    await send(dialog());
    expect(getState().registry.worlds[0].api?.api_key).toBe(WORLD_KEY);
    const online = row();
    await vi.waitFor(() => expect(button(online)).not.toBeNull());
    button(online)!.click();
    await vi.waitFor(async () => expect(await urlHere(1)).toContain('file1.png'));
    const after = row();
    await vi.waitFor(() => expect(after.textContent).toContain('skerry-1.png'));
    expect(button(after), 'nothing left to put online').toBeNull();
  });

  it('only the Maps named in the question go up: one that got its picture since stays, and is said', async () => {
    await drawnWorld(1);
    const modal = dialog();
    box(modal)!.checked = true;
    const m = await store.addMedia(id(91), new File(['late'], 'late.png', { type: 'image/png' }), 'base-image');
    await store.updateMap(id(91), { image_media_id: m.id });
    patchSlice('data', { ...getState().data, elements: await store.listElements() });
    const said = await send(modal);
    expect(up).toEqual(['file1']);
    expect(said).toContain('The picture of Bare stayed here.');
    expect(await urlHere(91)).toBeNull();
  });

  it('a Map that did not go online itself keeps its picture here', async () => {
    await drawnWorld(2);
    refuseBulkAsForeign(new Set([id(1)]));
    const modal = dialog();
    box(modal)!.checked = true;
    const said = await send(modal);
    expect(up).toHaveLength(1);
    expect(await urlHere(1)).toBeNull();
    expect(await urlHere(2)).not.toBeNull();
    expect(said).toContain('The picture of Skerry 1 did not go online. The Map itself is not online.');
  });

  it('a stalled upload can be stopped: the world is online, and what stayed is said', async () => {
    await drawnWorld(2);
    mswServer.use(http.post(EDGE, () => new Promise<Response>(() => { /* never answers */ })));
    const modal = dialog();
    box(modal)!.checked = true;
    const said = send(modal);
    const button = await vi.waitFor(() => { const b = modal.querySelector<HTMLButtonElement>('[data-action="stop-pictures"]'); expect(b).not.toBeNull(); return b!; }, { timeout: 5000 });
    await vi.waitFor(() => expect(modal.textContent).toContain('Moppetopia is online. Picture 1 of 2 is on the way'));
    button.click();
    expect(await said).toContain('The pictures of Skerry 1 and Skerry 2 did not go online. You stopped it.');
    expect(document.querySelector('[data-modal="make-online"]')).toBeNull();
  });
});

describe('what is said, and for how long', () => {
  const later = (ms: number) => new Promise((r) => setTimeout(r, ms));

  it('stopped while OnlyWorlds is still being asked for the ticket: the dialog closes at once', async () => {
    await drawnWorld(1);
    mswServer.use(http.post(`${V2}/media/ticket`, () => new Promise<Response>(() => { /* never answers */ })));
    const modal = dialog();
    box(modal)!.checked = true;
    const said = send(modal);
    const button = await vi.waitFor(() => { const b = modal.querySelector<HTMLButtonElement>('[data-action="stop-pictures"]'); expect(b).not.toBeNull(); return b!; }, { timeout: 5000 });
    await later(50);
    button.click();
    expect(await said).toContain('You stopped it.');
    expect(document.querySelector('[data-modal="make-online"]')).toBeNull();
  });

  it("on the Map's page, a picture that is up while its Map does not show it: the address stays on screen; and a redrawn page gets its button back", async () => {
    await drawnWorld(1);
    await send(dialog());
    const toasts = new ToastManager();
    toasts.init();
    const now = () => getState().data.elements.find(e => e.id === id(1)) as WorldMap;
    const button = (r: HTMLElement) => r.querySelector<HTMLButtonElement>('[data-action="put-map-picture-online"]');
    const first = buildMapLocalImageRow(now(), toasts);
    document.body.append(first);
    await vi.waitFor(() => expect(button(first)).not.toBeNull());
    let answer!: () => void;
    const gate = new Promise<void>((r) => { answer = r; });
    let asked = 0;
    mswServer.use(http.post(EDGE, async () => { asked++; await gate; return HttpResponse.json({ url: `https://media.onlyworlds.com/u/${NEW_WORLD}/lost.png` }, { status: 201 }); }));
    button(first)!.click();
    await vi.waitFor(() => expect(asked).toBe(1));
    const redrawn = buildMapLocalImageRow(now(), toasts);
    first.replaceWith(redrawn);
    await vi.waitFor(() => expect(button(redrawn)?.disabled).toBe(true));
    vi.spyOn(store, 'updateElementWith').mockRejectedValueOnce(new Error('disk'));
    answer();
    await vi.waitFor(() => expect(button(redrawn)?.disabled).toBe(false));
    await later(400);
    expect([...document.querySelectorAll('.ow-toast')].some((t) => t.textContent!.includes('lost.png')), 'still there a moment later').toBe(true);
  });

  it('linked to a world that is online already, with the box left alone: what stayed is still said a moment later', async () => {
    await drawnWorld(1);
    const modal = dialog();
    mswServer.use(http.get(`${V2}/me`, () => HttpResponse.json({ scope: 'write', role: 'owner' })));
    modal.querySelector<HTMLInputElement>('input[name="link-api-key"]')!.value = WORLD_KEY;
    modal.querySelector<HTMLInputElement>('input[name="link-pin"]')!.value = '1234';
    modal.querySelector<HTMLFormElement>('[data-form="link-route"]')!.requestSubmit();
    await vi.waitFor(() => expect(document.querySelector('[data-modal="make-online"]')).toBeNull(), { timeout: 8000 });
    await later(400);
    const said = [...document.querySelectorAll('.ow-toast')].map((t) => t.textContent).join(' | ');
    expect(said).toContain('Linked to');
    expect(said).toContain('The picture of Skerry 1 stayed here.');
    expect(up).toEqual([]);
  }, 15_000);
});

describe('putMapPicturesOnline, while things change under it', () => {
  /** An online world, its Maps with their pictures still here, and an edge that answers when it is let. */
  async function slowEdge(n: number): Promise<{ entry: WorldRegistryEntry; maps: WorldMap[]; answer: () => void; asked: () => number }> {
    await drawnWorld(n);
    await send(dialog());
    let open!: () => void;
    const gate = new Promise<void>((r) => { open = r; });
    let asked = 0;
    mswServer.use(http.post(EDGE, async () => { const nth = ++asked; await gate; return HttpResponse.json({ url: `https://media.onlyworlds.com/u/${NEW_WORLD}/late${nth}.png` }, { status: 201 }); }));
    return { entry: getState().registry.worlds[0], maps: mapsWithPictureHere(await store.listElements()), answer: () => open(), asked: () => asked };
  }

  it('the file replaced meanwhile: the old picture never covers it, and its address is said', async () => {
    const { entry, maps, answer, asked } = await slowEdge(1);
    const run = putMapPicturesOnline(entry, store, maps);
    await vi.waitFor(() => expect(asked()).toBe(1));
    const m = await store.addMedia(id(1), new File(['new'], 'new.png', { type: 'image/png' }), 'base-image');
    await store.updateMap(id(1), { image_media_id: m.id });
    answer();
    const done = await run;
    expect(await urlHere(1)).toBeNull();
    expect(done.put).toEqual([]);
    expect(picturesLeftLine(done)).toMatch(/The picture of Skerry 1 is online at https:\/\/media\S+late1\.png, but the Map does not show it yet\. Its picture changed in the meantime\./);
  });

  it('a write that fails after the upload says the address, never that it did not go online', async () => {
    const { entry, maps, answer } = await slowEdge(1);
    vi.spyOn(store, 'updateElementWith').mockRejectedValueOnce(new Error('disk'));
    answer();
    const said = picturesLeftLine(await putMapPicturesOnline(entry, store, maps));
    expect(said).toContain('late1.png');
    expect(said).not.toContain('did not go online');
  });

  it('another world opened: no further picture goes up', async () => {
    const { entry, maps, answer, asked } = await slowEdge(3);
    const run = putMapPicturesOnline(entry, store, maps);
    await vi.waitFor(() => expect(asked()).toBe(1));
    patchSlice('active', { worldId: 'w2', meta: { id: 'w2', name: 'Other' }, opened: true } as never);
    answer();
    const done = await run;
    expect(asked()).toBe(1);
    expect(done.left.map((l) => l.why)).toEqual(['Another world was opened.', 'Another world was opened.']);
  });

  it('pressed twice, sent once; and a page redrawn meanwhile does not offer it again', async () => {
    const { entry, maps, answer, asked } = await slowEdge(1);
    const first = putMapPicturesOnline(entry, store, maps);
    await vi.waitFor(() => expect(asked()).toBe(1));
    const row = buildMapLocalImageRow(getState().data.elements.find(e => e.id === id(1)) as WorldMap, new ToastManager());
    await vi.waitFor(() => expect(row.querySelector<HTMLButtonElement>('[data-action="put-map-picture-online"]')?.disabled).toBe(true));
    expect((await putMapPicturesOnline(entry, store, maps)).put).toEqual([]);
    answer();
    expect((await first).put).toHaveLength(1);
    expect(asked()).toBe(1);
  });

  it('a Map deleted before its turn is not sent; a Map with no size gets its picture\'s, so its Pins stay when the address is dead', async () => {
    const { entry, maps, answer, asked } = await slowEdge(2);
    vi.stubGlobal('createImageBitmap', async () => ({ width: 640, height: 480, close() {} }));
    await store.deleteElement(id(1));
    await store.updateMap(id(2), { width: null, height: null } as never);
    answer();
    const done = await putMapPicturesOnline(entry, store, [maps[0], { ...maps[1], width: undefined, height: undefined } as unknown as WorldMap]);
    vi.unstubAllGlobals();
    expect(asked()).toBe(1);
    expect(done.left).toEqual([]);
    expect(await store.getElement(id(2))).toMatchObject({ width: 640, height: 480 });
  });
});
