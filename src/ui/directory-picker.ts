/**
 * Directory-picker indirection.
 *
 * Production calls `window.showDirectoryPicker()` (FS Access API, requires
 * user gesture). Tests inject an override via `window.__atlasTestApi.pickDirectory`
 * to return an OPFS handle without the picker dialog.
 *
 * Returns null if the user cancels (AbortError).
 */

import { PlainError } from '../core/plain-error';
import { appWords } from '../core/app-words';

interface TestApiPick {
  pickDirectory?: () => Promise<FileSystemDirectoryHandle | null>;
}

declare global {
  interface Window {
    showDirectoryPicker?: (opts?: { mode?: 'read' | 'readwrite' }) => Promise<FileSystemDirectoryHandle>;
  }
}

/**
 * What a cancelled pick says. A cancel is usually just a cancel, but
 * Chrome also refuses to hand out the top of Desktop, Documents, Downloads
 * and the user's home folder: the dialog shows its own refusal and then
 * returns exactly like a cancel, so "Change folder" looked like it did
 * nothing at all. One quiet line covers both readings.
 */
/** Said when a folder door is reached on a browser without the folder picker. */
export const NO_FOLDER_PICKER_LINE =
  'This browser cannot open folders. Worlds here live in this browser instead.';

/**
 * Said before the picker opens, on every door that leads to it: the browser's own question ("Allow this
 * site to edit files?") reads like a warning, and somebody who says no there is stuck. The app asks nothing.
 */
export const BROWSER_WILL_ASK = import.meta.env.VITE_ATLAS_SHELL ? '' : 'Your browser will ask whether Atlas may edit files in the folder you pick. Choose Allow: that is how Atlas saves your world.';

export const PICKER_CANCELLED_HINT =
  import.meta.env.VITE_ATLAS_SHELL ? appWords('picker.cancelled') : 'No folder chosen. If the picker refused one, choose a subfolder: the browser does not open the top of Desktop, Documents or Downloads.';

export async function pickDirectory(): Promise<FileSystemDirectoryHandle | null> {
  const test = (window as unknown as { __atlasTestApi?: TestApiPick }).__atlasTestApi;
  if (test?.pickDirectory) {
    return test.pickDirectory();
  }
  if (!window.showDirectoryPicker) {
    // A backstop: folder doors are hidden where the picker is missing (conv. 129).
    throw new PlainError(NO_FOLDER_PICKER_LINE);
  }
  try {
    return await window.showDirectoryPicker({ mode: 'readwrite' });
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') return null;
    throw err;
  }
}
