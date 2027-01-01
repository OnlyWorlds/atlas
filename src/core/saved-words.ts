/**
 * That a text has landed, and where it is now, in the words every place that says so uses: the Description box
 * of a short page (`middle/element-detail-short.ts`) and the writing room's corner (`middle/writing-workspace.ts`).
 * Synced, it is in two places, and the header says how far. The desktop app has words of its own.
 *
 * "Saved" alone is read as online by whoever opened the world from there. So in one that waits on a PIN it says both:
 * where the text is, and where it isn't yet. Nothing written there can have gone up, whatever the network does; what a
 * running sync has sent and what not is the header's to say.
 */
import { appWords } from './app-words';
import { filesWhereOf } from './browser-worlds';
import { waitsOnPin } from './saves-online';
import { getState } from './state';

export function savedWords(worldId: string): string {
  const { registry } = getState();
  const entry = registry.worlds.find(w => w.id === worldId);
  const waits = waitsOnPin(entry, registry);
  if (entry?.state === 'api-linked' && !waits) return 'Saved';
  const here = filesWhereOf(entry) === 'folder' ? 'Saved in its folder'
    : import.meta.env.VITE_ATLAS_SHELL ? appWords('element.savedInside') : 'Saved in this browser';
  return waits ? `${here}, not on onlyworlds.com yet` : here;
}
