/**
 * That a text has landed, and where it is now, in the words every place that says so uses: the Description box
 * of a short page (`middle/element-detail-short.ts`) and the writing room's corner (`middle/writing-workspace.ts`).
 * Synced, it is in two places, and the header says how far. The desktop app has words of its own.
 *
 * "Saved" alone is read as online by whoever opened the world from there. So where nothing goes up just now (no PIN
 * here yet, a sync that was stopped or paused, no network) it says both: where it is, and where it isn't yet.
 */
import { appWords } from './app-words';
import { filesWhereOf } from './browser-worlds';
import { waitsOnPin } from './saves-online';
import { getState } from './state';

export function savedWords(worldId: string): string {
  const { registry, sync } = getState();
  const entry = registry.worlds.find(w => w.id === worldId);
  const linked = entry?.state === 'api-linked';
  const engine = sync.activeSync;
  const waits = waitsOnPin(entry, registry) || engine?.kind === 'error' || (engine?.kind === 'paused' && engine.reason !== 'held');
  if (linked && !waits) return 'Saved';
  const here = filesWhereOf(entry) === 'folder' ? 'Saved in its folder'
    : import.meta.env.VITE_ATLAS_SHELL ? appWords('element.savedInside') : 'Saved in this browser';
  return linked ? `${here}, not on onlyworlds.com yet` : here;
}
