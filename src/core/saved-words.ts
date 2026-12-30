/**
 * That a text has landed, and where it is now, in the words every place that says so uses: the Description box
 * of a short page (`middle/element-detail-short.ts`) and the writing room's corner (`middle/writing-workspace.ts`).
 * Synced, it is in two places, and the header says how far. The desktop app has words of its own.
 */
import { appWords } from './app-words';
import { filesWhereOf } from './browser-worlds';
import { getState } from './state';

export function savedWords(worldId: string): string {
  const entry = getState().registry.worlds.find(w => w.id === worldId);
  if (entry?.state === 'api-linked') return 'Saved';
  if (filesWhereOf(entry) === 'folder') return 'Saved in its folder';
  return import.meta.env.VITE_ATLAS_SHELL ? appWords('element.savedInside') : 'Saved in this browser';
}
