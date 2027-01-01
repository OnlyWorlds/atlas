/**
 * The pictures nothing uses any more, said where somebody meets them: under a Map's "Local image", and for the whole
 * world in Settings. A picture swapped for what it showed still goes along with the folder, so it is named, and the
 * person deletes it or leaves it. Nothing is deleted unasked.
 */

import { getActiveStore } from '../core/active-store';
import { inText } from '../core/bidi';
import { nameIn } from '../core/strand-ties';
import type { Element, MediaItem } from '../core/types';
import { showProblem } from '../ui/problem-fixes';
import type { MediaRemoval } from '../store/folder-store';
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

/** Why it was left: a file of this world names it still, or can't be read just now. */
export const keptLine = (filename: string, r: MediaRemoval): string => (r.namedIn
  ? `${inText(filename)} was not deleted: ${inText(r.namedIn)} in this world's files still names it.`
  : `${inText(filename)} was not deleted: Atlas can't read ${inText(r.unread ?? '')} just now, and that file may name it.`);

const PRESS = 'Delete it';
/** How the list a line stands in is drawn again. */
const redraws = new WeakMap<HTMLElement, () => void>();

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
  btn.textContent = PRESS;
  btn.setAttribute('aria-label', `Delete ${inText(item.filename)}`);
  // The world this line is about; another may be open by the time it is pressed.
  const store = getActiveStore();
  btn.addEventListener('click', async () => {
    if (!store || store !== getActiveStore() || !window.confirm(deleteQuestion(item.filename))) return;
    btn.disabled = true;
    btn.textContent = 'Deleting…';
    const again = (): void => { btn.disabled = false; btn.textContent = PRESS; };
    try {
      const r = await store.removeUnusedMedia(item.element_id, item.id);
      if (!r.deleted && (r.namedIn || r.unread)) {
        again();
        toasts.info(keptLine(item.filename, r));
        return;
      }
      if (r.deleted) toasts.success(`Deleted ${inText(item.filename)}`);
      else toasts.info(`${inText(item.filename)} was no longer there, or is in use again.`);
      // And every other line about it: the page may have been drawn anew while the files were read.
      for (const other of document.querySelectorAll<HTMLElement>('.atlas-unused-picture')) if (other !== row && other.dataset.media === item.id) redraws.get(other)?.();
      gone();
    } catch (err) {
      console.error('[unused-pictures] delete failed:', err);
      again();
      showProblem(err, { doing: 'deleting the picture', toasts });
    }
  });
  row.append(text, btn);
  redraws.set(row, gone);
  return row;
}
