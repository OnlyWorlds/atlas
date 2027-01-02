/**
 * Map-only "Local image" field row for the element editor — sits directly
 * under the schema image_url row (Titus's ask: existing maps
 * had no way to attach a local file; only the create modal offered it).
 *
 * Uses the SAME primitives as the map-create flow (addMedia 'base-image' →
 * updateMap image_media_id → refreshElementsAfterWrite), not the modal's
 * never-wired configure mode. image_media_id is atlas-local (never pushed);
 * image_url stays canonical and wins display when set (DESIGN_MAPS).
 */

import { ToastManager } from '../ui/toast-manager';
import { showProblem } from '../ui/problem-fixes';
import { getActiveStore } from '../core/active-store';
import { refreshElementsAfterWrite } from '../sync/sync-attach';
import { escapeText } from '../core/dom-utils';
import { readImageDimsFromFile, smallMapImageHint, IMAGELESS_MAP_SIZE } from '../ui/image-dims';
import { countSpatialOnMap, spatialPhrase, rescaleSketchOntoImage } from './map-attach-scale';
import { putMapPicturesOnline, picturesLeftLine, pictureUnderway } from '../sync/map-pictures';
import { PICTURE_PUBLIC_LINE, pictureWorld } from './element-detail-picture';
import { unusedLine, unusedRow } from './unused-pictures';
import type { WorldMap } from '../core/types';
import { pickMapImageSource } from '../tabs/right/map-image-source';
// view-only-ok: the element page builds this row only on a world that can change (element-detail.ts) (conv. 149).

export function buildMapLocalImageRow(m: WorldMap, toasts: ToastManager): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'atlas-field atlas-map-localimage';
  wrap.dataset.field = 'local_image';
  if (!m.image_media_id) wrap.classList.add('atlas-field-empty-row');

  // Drawn from an address: a path of the folder is none, and the local file is what shows.
  const byAddress = pickMapImageSource(m).kind === 'url';

  const label = document.createElement('div');
  label.className = 'atlas-field-label';
  label.textContent = 'Local image';
  label.title = 'An image file stored with this world. Used as the map background when no image URL is set.';
  wrap.appendChild(label);

  const value = document.createElement('div');
  value.className = 'atlas-field-value atlas-map-localimage-value';
  wrap.appendChild(value);

  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'image/*';
  input.hidden = true;
  wrap.appendChild(input);

  const render = (filename: string | null) => {
    value.innerHTML = '';
    if (filename) {
      const chip = document.createElement('span');
      chip.className = 'atlas-map-localimage-chip';
      chip.innerHTML = `<span class="material-symbols-outlined">image</span><span>${escapeText(filename)}</span>`;
      value.appendChild(chip);
      value.appendChild(actionBtn('Replace', () => input.click()));
      value.appendChild(actionBtn('Clear', () => clearImage()));
      // Online, a Map whose picture is only this file stands with none: the same file goes up, not picked again.
      if (pictureWorld() && !byAddress) {
        const up = actionBtn('Put it online', () => { void putOnline(up); });
        // This page was redrawn while its picture is on its way.
        if (pictureUnderway(m.id)) { up.disabled = true; up.textContent = 'Uploading…'; }
        up.dataset.action = 'put-map-picture-online';
        up.dataset.map = m.id;
        up.title = PICTURE_PUBLIC_LINE;
        value.appendChild(up);
      }
    } else {
      const empty = document.createElement('span');
      empty.className = 'atlas-map-localimage-empty';
      empty.textContent = 'none';
      value.appendChild(empty);
      value.appendChild(actionBtn('Choose file', () => input.click()));
    }
  };

  const actionBtn = (text: string, onClick: () => void): HTMLButtonElement => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'atlas-map-localimage-btn';
    b.textContent = text;
    b.addEventListener('click', onClick);
    return b;
  };

  const putOnline = async (btn: HTMLButtonElement) => {
    const store = getActiveStore();
    const entry = pictureWorld();
    if (!store || !entry) return;
    btn.disabled = true;
    btn.textContent = 'Uploading…';
    const done = await putMapPicturesOnline(entry, store, [m]);
    const said = picturesLeftLine(done);
    // An address nobody else holds stays until it is closed.
    if (said) toasts.show(said, 'error', 12_000, done.unset.length > 0 ? { sticky: true } : {});
    if (done.put.length > 0) {
      toasts.success('Picture uploaded and set as the image URL.');
      await refreshElementsAfterWrite(store).catch((err) => showProblem(err, { doing: 'reading the Map again', toasts }));
    }
    // This button, and the one of a page redrawn meanwhile.
    for (const b of new Set([btn, ...document.querySelectorAll<HTMLButtonElement>('[data-action="put-map-picture-online"]')])) {
      if (b.dataset.map !== m.id) continue;
      b.disabled = false;
      b.textContent = 'Put it online';
    }
  };

  const clearImage = async () => {
    const store = getActiveStore();
    if (!store) return;
    try {
      // Convention #21: relation/reference fields clear with null.
      await store.updateMap(m.id, { image_media_id: null } as unknown as Partial<WorldMap>);
      await refreshElementsAfterWrite(store);
      toasts.success('Local image cleared');
    } catch (err) {
      console.error('[map-image] clear failed:', err);
      // No retry: an image set since would be cleared.
      showProblem(err, { doing: 'clearing the map image', toasts });
    }
  };

  input.addEventListener('change', async () => {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    const store = getActiveStore();
    if (!store) return;
    // Blank-canvas → image (DESIGN_MAPS.md §4.2): the sketch's pins + zone
    // points SCALE proportionally onto the image (relative layout is the
    // meaning; absolute coords were only ever the arbitrary square). One
    // confirm states what will happen — no options fork (Titus's
    // call). Image→image swaps never scale (§4.1: coords are geography).
    const wasImageless = pickMapImageSource(m).kind === 'flat';
    let spatialCounts: { pins: number; markers: number } | null = null;
    if (wasImageless) {
      spatialCounts = await countSpatialOnMap(store, m.id);
      const phrase = spatialPhrase(spatialCounts);
      if (phrase && !confirm(
        `This map's blank canvas holds ${phrase}. They will scale with the canvas onto the image. Set the image?`,
      )) return;
    }
    try {
      const media = await store.addMedia(m.id, file, 'base-image');
      const patch: Partial<WorldMap> = { image_media_id: media.id };
      // When no URL is set, this file IS the displayed background — persist
      // its natural dims so the canvas matches (mirrors the create flow and
      // the image_url auto-detect; without this, dims stamped by an imageless
      // create would stretch the file to the old canvas). URL-set maps skip:
      // dims track the URL image, the file is a hidden fallback.
      let dims: { w: number; h: number } | null = null;
      if (!byAddress) {
        dims = await readImageDimsFromFile(file);
        if (dims) {
          patch.width = dims.w;
          patch.height = dims.h;
        }
      }
      await store.updateMap(m.id, patch);
      if (wasImageless && dims && spatialCounts && (spatialCounts.pins > 0 || spatialCounts.markers > 0)) {
        const from = {
          w: typeof m.width === 'number' && m.width > 0 ? m.width : IMAGELESS_MAP_SIZE,
          h: typeof m.height === 'number' && m.height > 0 ? m.height : IMAGELESS_MAP_SIZE,
        };
        const scaled = await rescaleSketchOntoImage(store, m.id, from, dims);
        if (scaled > 0) toasts.info(`${spatialPhrase(spatialCounts)} scaled onto the image`);
      }
      await refreshElementsAfterWrite(store);
      // An online picture wins over the file (DESIGN_MAPS.md §4), so nothing on screen changes: say why.
      toasts.success(byAddress ? `${file.name} is kept with this world. The Map goes on showing the picture at its image URL.` : `Map image set: ${file.name}`);
      const hint = dims ? smallMapImageHint(dims) : null;
      if (hint) toasts.info(hint);
    } catch (err) {
      // No retry: the file is stored again on every attempt.
      console.error('[map-image] set image failed:', err);
      showProblem(err, { doing: 'setting the map image', toasts });
    }
  });

  // Resolve the current media filename asynchronously; the row renders
  // immediately with a placeholder so layout never waits on the FS.
  render(null);
  if (m.image_media_id) {
    const store = getActiveStore();
    if (store) {
      void store.listMedia(m.id).then(items => {
        const item = items.find(i => i.id === m.image_media_id);
        render(item ? item.filename : '(missing file)');
      }).catch(() => render('(unreadable)'));
    }
  }

  // What this Map showed before, swapped or cleared: named under it, with a press to delete it.
  const left = document.createElement('div');
  left.className = 'atlas-unused-pictures';
  left.dataset.role = 'map-unused-pictures';
  left.setAttribute('role', 'group');
  left.setAttribute('aria-label', 'Pictures no longer used');
  const store = getActiveStore();
  const listLeft = async (): Promise<void> => {
    const items = await store?.listUnusedMedia(m.id).catch(() => []) ?? [];
    left.replaceChildren(...items.map(item => unusedRow(item, unusedLine(item.filename), toasts, () => {
      void listLeft().then(() => { wrap.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true }); });
    })));
    if (items.length > 0) wrap.appendChild(left); else left.remove();
  };
  void listLeft();

  return wrap;
}
