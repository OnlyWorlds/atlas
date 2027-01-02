/**
 * What of a world is only here, where the world itself is on onlyworlds.com and waits on its PIN (Atlas 1.170.1).
 * Somebody opens it from their account and changes nothing: all of it is there, so nothing says that it lives in this
 * browser. Once something is changed, that and only that is here alone. Pure.
 */
import type { Element, WorldRegistryEntry } from './types';
import { appWords } from './app-words';
import { ATLAS_LOCAL_ONLY_FIELDS } from './constants';
import { isFilled } from './guide';
import { isOwnPicture } from './own-picture';
import { editedSinceBaseline } from '../store/sync-stamp';

/** Is any element made or changed here, and not on OnlyWorlds as it stands? A deletion leaves nothing here to lose. */
export const changedHere = (elements: readonly Element[]): boolean => elements.some(notThere);

const notThere = (el: Element): boolean => !(el as { server_updated_at?: unknown }).server_updated_at || editedSinceBaseline(el);

/** Since when the longest of them waits to get there: 0 where that can't be read, null with none. `but`: whose waiting is no loss. */
export function waitingSince(elements: readonly Element[], but: (el: Element) => boolean = () => false): number | null {
  let since: number | null = null;
  for (const el of elements) {
    if (!notThere(el) || but(el)) continue;
    const at = Date.parse(String((el as { local_updated_at?: unknown }).local_updated_at ?? ''));
    since = Math.min(since ?? Infinity, Number.isFinite(at) ? at : 0);
  }
  return since;
}

/** What of those fields a person puts there. The others are Atlas's own notes, most of them sync's: nothing of anybody's is lost with one. */
const SYNC_NOTES: ReadonlySet<string> = new Set(['atlas_baseline_unknown', 'atlas_hidden_shown_online', 'atlas_page_pub', 'atlas_told']);
const OWN_FIELDS = ATLAS_LOCAL_ONLY_FIELDS.filter(f => !SYNC_NOTES.has(f));

/** Is anything kept beside the elements that no sync takes along: the world's notes, aliases, a page, a picture? Of a picture also one that an element, or the world (`worldPicture`), names by its path in the folder. */
export const keptBeside = (entry: WorldRegistryEntry, elements: readonly Element[], worldPicture?: unknown): boolean =>
  !!entry.notes?.trim() || isOwnPicture(worldPicture) || elements.some(el => isOwnPicture(el.image_url) || OWN_FIELDS.some(f => isFilled((el as unknown as Record<string, unknown>)[f])));

/** The guide's line on the step that asks for a copy. `pinWaits`: only what was changed is here alone. */
export function keptOnlyHereLine(world: string, pinWaits: boolean): string {
  if (pinWaits) return import.meta.env.VITE_ATLAS_SHELL ? appWords('home.changesOnlyInside', { world }) : `What you changed in ${world} is kept only in this browser.`;
  return import.meta.env.VITE_ATLAS_SHELL ? appWords('home.keptOnlyInside', { world }) : `${world} is kept only in this browser.`;
}
