/**
 * "Download the whole world", from a click (1.17, contract §5.1): one
 * path for every door (Settings, This world; the line under its name). A world with
 * hidden elements says so first. The save picker opens inside the click, before
 * any work; the toast says honestly
 * what happened (a picked file is saved; a Blob is only handed to the
 * browser's downloads).
 */
import type { ToastManager } from './toast-manager';
import type { WorldRegistryEntry } from '../core/types';
import { downloadName, downloadWorld, pickSaveTarget } from '../setup/world-download';
import { showProblem } from './problem-fixes';
import { PrivateRecordsModal } from './private-records-modal';
import { appWords } from '../core/app-words';
import { isMemoryWorld } from '../core/memory-world';
import { getState } from '../core/state';
import { mayCopy } from './hidden-copy-modal';
import { ownEntryWords, ownFilesCount, type OwnEntry } from '../store/own-files';

/** The person's own files in the world's folder, which the world file does not hold: how many, and the first three by name. */
export function notInFile(own: readonly OwnEntry[]): string {
  const n = own.reduce((sum, e) => sum + e.files, 0);
  const names = own.slice(0, 3).map(ownEntryWords).join(', ');
  const rest = own.length > 3 ? ` and ${ownFilesCount(own.slice(3))} more` : '';
  return `Not in it: ${ownFilesCount(own)} of your own kept beside the world, ${names}${rest}. ${n === 1 ? 'It stays' : 'They stay'} where ${n === 1 ? 'it is' : 'they are'}.`;
}

export async function downloadWorldFromClick(
  world: WorldRegistryEntry,
  toasts: ToastManager,
  busy: (on: boolean) => void = () => {},
): Promise<boolean | null> {
  // Hidden elements go along, only marked: said first, so the press that goes on opens the picker.
  const { active, data } = getState();
  if (active?.worldId === world.id && !await mayCopy(data.elements)) return null;
  let target: Awaited<ReturnType<typeof pickSaveTarget>>;
  try {
    target = await pickSaveTarget(downloadName(world));
  } catch (err) {
    showProblem(err, { doing: 'choosing where to save the world', folder: 'picked', toasts });
    return false;
  }
  if (!target) return null; // the user closed the save picker: nothing was tried
  busy(true);
  try {
    // A world whose records a tool keeps private asks first (folder spec §4.5 rule 11).
    const done = await downloadWorld(world, target, { ask: q => new PrivateRecordsModal().ask(q) });
    if (!done) return null; // the person chose no file
    const { file, leftOut, ownLeftOut } = done;
    const kept = isMemoryWorld(world)
      ? `${target.kind === 'picker' ? 'Saved' : 'Your browser is saving'} ${file}. Atlas opens it in a normal window, to read.`
      : target.kind === 'picker'
      ? `Saved ${file}. Keep it, best somewhere else as well: it brings this world back.`
      : import.meta.env.VITE_ATLAS_SHELL ? appWords('download.saving', { file }) : `Your browser is saving ${file}. Keep the file, best somewhere else as well: it brings this world back.`;
    const said = leftOut.length ? `${kept} Private records were left out.` : kept;
    // What the file does not bring back is said once it is made: whoever deletes the folder next would lose it.
    if (ownLeftOut.length) toasts.success(`${said} ${notInFile(ownLeftOut)}`, 12_000);
    else toasts.success(said);
    return true;
  } catch (err) {
    console.warn('[download-world] failed:', err);
    showProblem(err, { doing: 'downloading this world', toasts });
    return false;
  } finally {
    busy(false);
  }
}
