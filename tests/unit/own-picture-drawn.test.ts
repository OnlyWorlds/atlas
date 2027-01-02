/**
 * A picture that is a file of the world's folder is drawn nowhere as an address (`src/core/own-picture.ts`): no place
 * that shows or measures a picture asks the network for its path, and a Map goes on to what it has beside it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getState, patchSlice } from '../../src/core/state';
import { defaultRegistry, type Element, type WorldMap, type WorldRegistryEntry } from '../../src/core/types';
import { setActiveStore } from '../../src/core/active-store';
import { __setRegistryTabBaseForTests, saveRegistry } from '../../src/registry/registry';
import { MockFolderStore } from '../fixtures/mock-folder-store';
import { renderElementImage } from '../../src/ui/element-image';
import { createMapDialog } from '../../src/ui/map-create-modal';
import { pickMapImageSource } from '../../src/tabs/right/map-image-source';
import { mapsWithPictureHere } from '../../src/sync/map-pictures';
import { mountWorldHome } from '../../src/middle/world-home';
import { createChipPreview } from '../../src/middle/writing-workspace-chip-preview';
import { openPinModal, renderBlockView, renderPayloadCard } from '../../src/middle/share-page-render';
import { persistFieldPatch } from '../../src/middle/element-detail-fields';
import { buildMapLocalImageRow } from '../../src/middle/element-detail-map-image';
import { buildPictureUploadRow, ownPictureLine } from '../../src/middle/element-detail-picture';
import { toastManager } from '../../src/ui/toast-manager';

const W = 'w-drawn';
const MARA = '00000000-0000-4000-8000-00000000a001';
const MAP = '00000000-0000-4000-8000-00000000a002';
const PATH = 'media/mara.png';
const A = 'https://example.com/a.png';
const el = (id: string, type: string, name: string, more: object = {}) => ({ id, type, name, local_updated_at: 'x', ...more }) as unknown as Element;

let store: MockFolderStore;
/** Every address a picture was asked for, by an `<img>` or a measuring `Image`. */
let asked: string[];
const world = (over: object = {}) => ({ id: W, name: 'Shore', state: 'local-only', folder: { handle_key: 'h', folder_name: 'shore' }, created_at: '', ...over }) as unknown as WorldRegistryEntry;

beforeEach(async () => {
  asked = [];
  const src = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src')!;
  vi.spyOn(HTMLImageElement.prototype, 'src', 'set').mockImplementation(function (this: HTMLImageElement, v: string) { asked.push(v); src.set!.call(this, v); queueMicrotask(() => this.onerror?.(new Event('error'))); });
  store = new MockFolderStore();
  await store.open(null);
  setActiveStore(store as never);
  __setRegistryTabBaseForTests(null);
  const registry = { ...defaultRegistry(), worlds: [world()] };
  saveRegistry(registry);
  patchSlice('registry', registry);
  patchSlice('active', { worldId: W, meta: { id: W, name: 'Shore', image_url: PATH }, opened: true } as never);
});
afterEach(() => { vi.restoreAllMocks(); setActiveStore(null); document.body.innerHTML = ''; patchSlice('active', null as never); patchSlice('data', { elements: [] } as never); });

const drawn = (root: ParentNode): string[] => [...root.querySelectorAll('img')].map(i => i.getAttribute('src') ?? '');

describe('an element', () => {
  it('on its page and in the side pane: none for a path, one for an address', () => {
    expect(renderElementImage(el(MARA, 'character', 'Mara', { image_url: PATH }), 'banner')).toBeNull();
    expect(renderElementImage(el(MARA, 'character', 'Mara', { image_url: A }), 'thumb')!.getAttribute('src')).toBe(A);
  });

  it('in a linked name\'s preview', () => {
    vi.useFakeTimers();
    try {
      for (const [image_url, want] of [[PATH, []], [A, [A]]] as const) {
        patchSlice('data', { elements: [el(MARA, 'character', 'Mara', { image_url })], loading: false } as never);
        const name = document.body.appendChild(document.createElement('span'));
        const preview = createChipPreview(document.body);
        preview.showSticky(name, MARA, 'character');
        vi.advanceTimersByTime(1000);
        expect(document.querySelector('.atlas-chip-preview')!.textContent).toContain('Mara');
        expect(drawn(document.body)).toEqual(want);
        preview.destroy();
      }
    } finally { vi.useRealTimers(); }
  });

  it('on the page builder\'s cards, and where a page holds such a value all the same', () => {
    const elements = new Map([[MARA, el(MARA, 'character', 'Mara', { image_url: PATH })]]);
    const box = document.body;
    for (const variant of ['full', 'compact'] as const) box.append(renderBlockView({ id: 'b', kind: 'element-card', elementId: MARA, variant, fields: [] }, elements));
    box.append(renderBlockView({ id: 'c', kind: 'collection', elementIds: [MARA] } as never, elements));
    const entry = { name: 'Mara', type: 'character', fields: {}, image_url: PATH };
    for (const variant of ['full', 'compact'] as const) box.append(renderPayloadCard({ id: 'b', kind: 'element-card', elementId: MARA, variant, fields: [] }, { [MARA]: entry } as never));
    openPinModal(entry as never, {} as never);
    expect(box.textContent).toContain('Mara');
    expect(drawn(box)).toEqual([]);
  });
});

describe('the world', () => {
  it('its head has no picture for a path, and one for an address', () => {
    patchSlice('data', { elements: [el(MARA, 'character', 'Mara')], loading: false } as never);
    const cover = () => {
      const target = document.body.appendChild(document.createElement('div'));
      const leave = mountWorldHome(target, toastManager);
      const out = target.querySelector<HTMLElement>('.atlas-home-cover')?.style.backgroundImage;
      expect(target.textContent).toContain('Shore');
      leave();
      target.remove();
      return out;
    };
    expect(cover()).toBe(undefined);
    patchSlice('active', { ...getState().active!, meta: { ...getState().active!.meta, image_url: A } } as never);
    expect(cover()).toContain(A);
  });
});

describe('a Map', () => {
  it('goes on to its own file, which can still be put online, or stands with none', () => {
    expect(pickMapImageSource({ image_url: PATH, image_media_id: 'm' })).toEqual({ kind: 'local', mediaId: 'm' });
    expect(pickMapImageSource({ image_url: PATH })).toEqual({ kind: 'flat' });
    const map = el(MAP, 'map', 'The shore', { image_url: PATH, image_media_id: 'm' }) as WorldMap;
    expect(mapsWithPictureHere([map])).toEqual([map]);
  });

  it('offers on its page to put that file online', async () => {
    const media = await store.addMedia(MAP, Object.assign(new Blob(['x'], { type: 'image/png' }), { name: 'shore.png' }) as File, 'base-image');
    patchSlice('registry', { ...getState().registry, worlds: [world({ state: 'api-linked', api: { world_id: 's', api_key: 'ow_w_x' } })] } as never);
    const offers = async (image_url: string): Promise<boolean> => {
      const row = buildMapLocalImageRow(el(MAP, 'map', 'The shore', { image_url, image_media_id: media.id }) as WorldMap, toastManager);
      await vi.waitFor(() => expect(row.textContent).toContain('shore.png'));
      return row.querySelector('[data-action="put-map-picture-online"]') !== null;
    };
    expect(await offers(PATH)).toBe(true);
    expect(await offers(A)).toBe(false);
  });

  it('a path typed on it is measured nowhere; an address is', async () => {
    const map = await store.createMap({ id: MAP, name: 'The shore', width: 10, height: 10 });
    patchSlice('data', { elements: [map], loading: false } as never);
    await persistFieldPatch(map as Element, 'image_url', PATH);
    expect((await store.getElement(MAP))!.image_url).toBe(PATH);
    expect(asked).toEqual([]);
    await persistFieldPatch((await store.getElement(MAP))!, 'image_url', A);
    expect(asked).toEqual([A]);
  });

  it('made with a path it is made as one without a picture, at the size of those', async () => {
    void createMapDialog(toastManager);
    const modal = document.querySelector<HTMLElement>('[data-modal="create-map"]')!;
    modal.querySelector<HTMLInputElement>('input[name="map-name"]')!.value = 'The shore';
    modal.querySelector<HTMLInputElement>('input[name="map-image-url"]')!.value = PATH;
    modal.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
    await vi.waitFor(async () => expect(await store.listElements()).toHaveLength(1));
    expect((await store.listElements())[0]).toMatchObject({ image_url: PATH, width: 2000, height: 2000 });
    expect(asked).toEqual([]);
  });
});

describe('the line at the field of an online world', () => {
  const entry = world({ state: 'api-linked', api: { world_id: 's', api_key: 'ow_w_x' } });
  const line = (image_url: string) => buildPictureUploadRow(el(MARA, 'character', 'Mara', { image_url }), entry, toastManager).querySelector('[data-role="picture-own"]')?.textContent;
  it('says that such a picture is only here, and what takes its place', () => {
    expect(line(PATH)).toBe("This picture is a file kept with this world, so onlyworlds.com doesn't have it. A picture that Mara has there takes its place here.");
    expect(line(PATH)).toBe(ownPictureLine(el(MARA, 'character', 'Mara')));
    expect([line(A), line('')]).toEqual([undefined, undefined]);
  });
});
