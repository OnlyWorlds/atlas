/**
 * What of a world is only here, where the world itself is on onlyworlds.com and waits on its PIN (Atlas 1.170.1).
 * Somebody opens it from their account and changes nothing: all of it is there, so nothing says that it lives in this
 * browser. Once something is changed, that and only that is here alone. Pure.
 */
import type { Element, WorldRegistryEntry } from './types';
import { appWords } from './app-words';
import { ATLAS_LOCAL_ONLY_FIELDS } from './constants';
import { isFilled } from './guide';
import { editedSinceBaseline } from '../store/sync-stamp';

/** Is any element made or changed here, and not on OnlyWorlds as it stands? A deletion leaves nothing here to lose. */
export const changedHere = (elements: readonly Element[]): boolean =>
  elements.some(el => !(el as { server_updated_at?: unknown }).server_updated_at || editedSinceBaseline(el));

/** What of those fields a person puts there. The others are Atlas's own notes, most of them sync's: nothing of anybody's is lost with one. */
const SYNC_NOTES: ReadonlySet<string> = new Set(['atlas_baseline_unknown', 'atlas_hidden_shown_online', 'atlas_page_pub', 'atlas_told']);
const OWN_FIELDS = ATLAS_LOCAL_ONLY_FIELDS.filter(f => !SYNC_NOTES.has(f));

/** Is anything kept beside the elements that no sync takes along: the world's notes, aliases, a page, a picture? */
export const keptBeside = (entry: WorldRegistryEntry, elements: readonly Element[]): boolean =>
  !!entry.notes?.trim() || elements.some(el => OWN_FIELDS.some(f => isFilled((el as unknown as Record<string, unknown>)[f])));

/** The guide's line on the step that asks for a copy. `pinWaits`: only what was changed is here alone. */
export function keptOnlyHereLine(world: string, pinWaits: boolean): string {
  if (pinWaits) return import.meta.env.VITE_ATLAS_SHELL ? appWords('home.changesOnlyInside', { world }) : `What you changed in ${world} is kept only in this browser.`;
  return import.meta.env.VITE_ATLAS_SHELL ? appWords('home.keptOnlyInside', { world }) : `${world} is kept only in this browser.`;
}
