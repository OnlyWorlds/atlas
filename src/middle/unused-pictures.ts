/**
 * The pictures nothing uses any more, said where somebody meets them: under a Map's "Local image", and for the whole
 * world in Settings. A picture swapped for what it showed still goes along with the folder, so it is named, and the
 * person deletes it or leaves it. Nothing is deleted unasked.
 */

import { getActiveStore } from '../core/active-store';
import { inText } from '../core/bidi';
import { isAtlasOnlyStorage } from '../core/browser-worlds';
import { rescanNow, type RescanOutcome } from '../core/live-folder';
import { getState } from '../core/state';
import { nameIn } from '../core/strand-ties';
import type { Element, MediaItem } from '../core/types';
import { showProblem } from '../ui/problem-fixes';
import type { ToastManager } from '../ui/toast-manager';
// view-only-ok: both callers draw this only for a world that can change (conv. 149).

/** Asked before a picture goes for good. */
export const deleteQuestion = (filename: string): string =>
  `Delete ${inText(filename)} for good? It can't be brought back. Copies you made of this world before still have it, and a picture you put online stays there.`;

/** Under a Map's picture: one line for one file. */
export const unusedLine = (filename: string): string => `${inText(filename)} is no longer used, but it is still kept with this world.`;

/** Over the list in Settings. */
export const unusedHead = (n: number): string =>
  (n === 1 ? 'One picture is no longer used, but it is still kept with this world:' : `${n} pictures are no longer used, but they are still kept with this world:`);

/** In that list: the file, and the Map it was for where there still is one. */
export function unusedEntry(item: MediaItem, byId: ReadonlyMap<string, Element>): string {
  const el = byId.get(item.element_id);
  return el ? `${inText(item.filename)}, for ${nameIn(el)}` : inText(item.filename);
}

/** A file's words with its press. `gone` runs once it is deleted, or was no longer there to delete. */
export function unusedRow(item: MediaItem, words: string, toasts: ToastManager, gone: () => void): HTMLElement {
  const row = document.createElement('div');
  row.className = 'atlas-unused-picture';
  row.dataset.media = item.id;
  const text = document.createElement('span');
  text.textContent = words;
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'atlas-map-localimage-btn';
  btn.dataset.action = 'delete-unused-picture';
  btn.textContent = 'Delete it';
  btn.setAttribute('aria-label', `Delete ${inText(item.filename)}`);
  // The world this line is about; another may be open by the time it is pressed.
  const store = getActiveStore();
  btn.addEventListener('click', async () => {
    if (!store || store !== getActiveStore() || !window.confirm(deleteQuestion(item.filename))) return;
    btn.disabled = true;
    try {
      // Another program may have given it to a Map since this line was drawn. In the browser's own storage none can.
      const entry = getState().registry.worlds.find(w => w.id === getState().active?.worldId);
      const seen: Partial<RescanOutcome> = isAtlasOnlyStorage(entry) ? {} : await rescanNow({ force: true });
      if (store !== getActiveStore()) return;
      if (seen.skipped) {
        btn.disabled = false;
        toasts.info(`${inText(item.filename)} was not deleted: Atlas can't look through the folder just now. Try again in a moment.`);
        return;
      }
      if (await store.removeUnusedMedia(item.element_id, item.id)) toasts.success(`Deleted ${inText(item.filename)}`);
      else toasts.info(`${inText(item.filename)} was not deleted. It is in use again or no longer there, or a file of this world can't be read.`);
      gone();
    } catch (err) {
      console.error('[unused-pictures] delete failed:', err);
      btn.disabled = false;
      showProblem(err, { doing: 'deleting the picture', toasts });
    }
  });
  row.append(text, btn);
  return row;
}
