/**
 * The "Upload picture" row (Atlas #154): under the image_url row, for an
 * element of an online world this browser can write to. A picked file goes
 * up through a keel ticket to the media edge (`sync/media-upload.ts`), and
 * its public URL becomes the element's `image_url` through the same save a
 * typed URL takes (`persistFieldPatch`: the push, and a map's dims).
 *
 * The write is aimed at the world the upload started in: if the person
 * moved to another world meanwhile, the picture's address is said instead of
 * written into whatever world is open (craft: capture the target).
 */

import type { ToastManager } from '../ui/toast-manager';
import { showProblem } from '../ui/problem-fixes';
import { getState } from '../core/state';
import { isPartialSlice } from '../core/provenance';
import { uploadPicture, removePicture, uploadedPictureKey, PICTURE_TYPES } from '../sync/media-upload';
import { persistFieldPatch } from './element-detail-fields';
import type { Element, WorldRegistryEntry } from '../core/types';
import { inText } from '../core/bidi';
import { nameOrUnnamed } from '../core/type-words';
import { isOwnPicture } from '../core/own-picture';

export const PICTURE_PUBLIC_LINE = 'Anyone with its link can see an uploaded picture, even in a private world.';

/** At the field of an online world whose picture is a file of this world's folder: it stays here, and gives way to one online (`core/own-picture.ts`). */
export const ownPictureLine = (el: Element): string =>
  `This picture is a file kept with this world, so onlyworlds.com doesn't have it. A picture that ${inText(nameOrUnnamed(el))} has there takes its place here.`;

/** The open world's entry when it can take an uploaded picture, else null. */
export function pictureWorld(): WorldRegistryEntry | null {
  const id = getState().active?.worldId;
  const entry = id ? getState().registry.worlds.find(w => w.id === id) : undefined;
  return entry?.state === 'api-linked' && entry.api && !entry.api.read_only ? entry : null;
}

/**
 * #282 (journey scout gap 4): a local world had no upload row and no word of
 * one. Where Make online is offered (a local world that is not the tour's
 * sandbox, nor one Character's view or the public one, which never goes
 * online: folder spec §4.2, conv. 159), the row says when pictures can upload,
 * with Make online at hand.
 */
export function pictureLaterWorld(): WorldRegistryEntry | null {
  const id = getState().active?.worldId;
  const entry = id ? getState().registry.worlds.find(w => w.id === id) : undefined;
  return entry && entry.state !== 'api-linked' && entry.demo !== true && !entry.copy_of && !isPartialSlice(getState().active?.meta) ? entry : null;
}

export function buildPictureLaterRow(toasts: ToastManager): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'atlas-field atlas-picture-upload';
  // No data-field: it holds no value, and field counts (Hide empty fields) read data-field.
  wrap.dataset.role = 'picture-later';

  const label = document.createElement('div');
  label.className = 'atlas-field-label';
  label.textContent = 'Upload picture';
  wrap.appendChild(label);

  const value = document.createElement('div');
  value.className = 'atlas-field-value atlas-picture-upload-value';
  wrap.appendChild(value);

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'atlas-picture-upload-btn';
  btn.dataset.action = 'picture-make-online';
  btn.textContent = 'Make online';
  btn.addEventListener('click', async () => {
    const { MakeOnlineModal } = await import('../ui/make-online-modal');
    new MakeOnlineModal(toasts).open();
  });
  value.appendChild(btn);

  const hint = document.createElement('span');
  hint.className = 'atlas-picture-upload-hint';
  hint.textContent = 'Pictures upload once this world is online. Until then, an image URL can show a picture from any address.';
  value.appendChild(hint);
  return wrap;
}

export function buildPictureUploadRow(el: Element, entry: WorldRegistryEntry, toasts: ToastManager): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'atlas-field atlas-picture-upload';
  wrap.dataset.field = 'upload_picture';

  const label = document.createElement('div');
  label.className = 'atlas-field-label';
  label.textContent = 'Upload picture';
  label.title = 'Puts a picture on OnlyWorlds and sets it as the image URL.';
  wrap.appendChild(label);

  const value = document.createElement('div');
  value.className = 'atlas-field-value atlas-picture-upload-value';
  wrap.appendChild(value);

  const input = document.createElement('input');
  input.type = 'file';
  input.accept = PICTURE_TYPES.join(',');
  input.hidden = true;
  wrap.appendChild(input);

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'atlas-picture-upload-btn';
  btn.dataset.action = 'upload-picture';
  btn.textContent = 'Choose a picture';
  btn.addEventListener('click', () => input.click());
  value.appendChild(btn);

  // An uploaded picture of this world can be removed from OnlyWorlds (the
  // removal contract, 2026-10-10).
  const key = uploadedPictureKey(el.image_url, entry.api?.world_id ?? '');
  if (key) {
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'atlas-picture-upload-btn atlas-picture-remove-btn';
    remove.dataset.action = 'remove-picture';
    remove.textContent = 'Remove picture';
    remove.title = 'Deletes this picture from OnlyWorlds and clears every image URL here that shows it.';
    remove.addEventListener('click', () => { void removeFlow(el, entry, key, remove, toasts); });
    value.appendChild(remove);
  }

  if (isOwnPicture(el.image_url)) {
    const own = document.createElement('span');
    own.className = 'atlas-picture-upload-hint';
    own.dataset.role = 'picture-own';
    own.textContent = ownPictureLine(el);
    value.appendChild(own);
  }

  const hint = document.createElement('span');
  hint.className = 'atlas-picture-upload-hint';
  hint.textContent = PICTURE_PUBLIC_LINE;
  value.appendChild(hint);

  input.addEventListener('change', async () => {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    btn.disabled = true;
    btn.textContent = 'Uploading…';
    try {
      const url = await uploadPicture(entry, getState().registry, file);
      if (getState().active?.worldId !== entry.id) {
        toasts.info(`The picture is on OnlyWorlds at ${url}, but another world is open now, so Atlas did not set it. Paste that address into the image URL of ${inText(nameOrUnnamed(el))}.`, 20_000);
        return;
      }
      await persistFieldPatch(el, 'image_url', url).catch(() => { /* toasted in persist */ });
      toasts.success('Picture uploaded and set as the image URL.');
    } catch (err) {
      showProblem(err, { doing: 'uploading the picture', worldId: entry.id, toasts });
    } finally {
      btn.disabled = false;
      btn.textContent = 'Choose a picture';
    }
  });
  return wrap;
}

/** The elements of the open world whose image URL shows the picture at `key`. */
export function elementsShowing(key: string, elements: readonly Element[]): Element[] {
  const suffix = '/' + key;
  return elements.filter(e => typeof e.image_url === 'string' && e.image_url.split(/[?#]/)[0].endsWith(suffix));
}

/**
 * Remove: the question first, counted from this browser's copy of the world
 * (keel holds a second removal ticket back for ten minutes, so the ticket is
 * asked for only after a yes); then the removal; then every image URL here
 * that showed the picture is cleared through the normal save, so it syncs.
 */
async function removeFlow(el: Element, entry: WorldRegistryEntry, key: string, btn: HTMLButtonElement, toasts: ToastManager): Promise<void> {
  const showing = elementsShowing(key, getState().data.elements);
  const others = showing.filter(e => e.id !== el.id);
  const name = inText(nameOrUnnamed(el));
  const lines = [
    'Remove this picture from OnlyWorlds for good?',
    'It leaves OnlyWorlds at once, but copies already loaded elsewhere can keep showing for a long time.',
    others.length === 0
      ? `The image URL of ${name} is cleared.`
      : `It is also the picture of ${others.length} other element${others.length === 1 ? '' : 's'} here (${others.slice(0, 3).map(e => nameOrUnnamed(e)).join(', ')}${others.length > 3 ? ', and more' : ''}). Atlas clears their image URLs too.`,
  ];
  if (!window.confirm(lines.join('\n\n'))) return;
  btn.disabled = true;
  btn.textContent = 'Removing…';
  try {
    const { referenced } = await removePicture(entry, getState().registry, key);
    if (getState().active?.worldId !== entry.id) {
      toasts.info(`The picture is removed from OnlyWorlds. Another world is open now, so Atlas did not clear the image URLs that showed it in ${entry.name || 'that world'}.`, 20_000);
      return;
    }
    // Clear from the copy as it is now (an edit may have landed meanwhile).
    const now = elementsShowing(key, getState().data.elements);
    for (const e of now) await persistFieldPatch(e, 'image_url', null).catch(() => { /* toasted in persist */ });
    const elsewhere = referenced - showing.length;
    toasts.success('Picture removed from OnlyWorlds'
      + (now.length > 0 ? ` and cleared from ${now.length === 1 ? 'its element' : `${now.length} elements`}.` : '.')
      + (elsewhere > 0 ? ` ${elsewhere} more element${elsewhere === 1 ? '' : 's'} on OnlyWorlds, not yet in this copy, use it; they will show no picture.` : ''));
  } catch (err) {
    showProblem(err, { doing: 'removing the picture', worldId: entry.id, toasts });
  } finally {
    btn.disabled = false;
    btn.textContent = 'Remove picture';
  }
}
