/**
 * The keep-safe card (1.17, contract §6.1): a world of
 * the user's own that lives only in this browser asks for a copy before it
 * matters. Pure: the home renders what this answers.
 *
 * Shown past the threshold (25 elements, or a scene with words, or a map with
 * an image, or a whole strand, or words behind a tie of two people, or an area drawn on a map, or a Location put on one; the story of a strand still being made does not count), never for a folder world, the tour, a view-only world, a cleared
 * one, or while the world is still loading. A download hides it until the
 * world changed since AND a week has passed; × hides it for a week. A world
 * that is online, or exported as JSON, still gets it, reduced: the account or
 * the file holds the elements but not what Atlas keeps beside them. A linked
 * world waiting on the account PIN is on onlyworlds.com as it was brought here, and
 * saves nothing there yet: no card until something is changed here, then one about that
 * (`pin`, 1.170.1), however little it is.
 *
 * Named limit: "changed" is the newest `local_updated_at` of the elements the
 * home holds; notes, charts, styles and the world's name do not move it.
 */

import type { Element, WorldRegistryEntry } from '../core/types';
import { isBrowserWorld } from '../core/browser-worlds';
import { changedHere, keptBeside } from '../core/changed-here';
import { plainTiesOf } from '../core/plain-tie';
import { isOnSomeMap, mapsOfZones } from '../core/on-map';
import { entryIsViewOnly } from '../core/view-only';

export const KEEPSAFE_THRESHOLD = 25;
const WEEK_MS = 7 * 86_400_000;

export interface KeepSafeCard {
  /**
   * `online` / `export`: the elements have a copy elsewhere, the rest does not. `pin`: the world is on
   * onlyworlds.com, and what was changed here is not.
   */
  reduced: 'online' | 'export' | 'pin' | null;
}

/** The strand's part in the ask: its story's id, and whether it is whole (`strandWhole`: all three, or a five's Character and one Location). */
export interface KeepSafeStrand {
  story: string | null;
  whole: boolean;
}

/**
 * A whole strand asks for a copy whatever its size where the first steps' last step, the copy, would
 * have asked: a world with no copy anywhere, neither online nor exported (`guideDots`' copy dot), so
 * a member of someone's online world is not asked because the owner finished the strand (1.123.4's
 * gate). The story of a strand still being made does not ask: its text is the journey's first answer.
 * Any other written story still does. What somebody wrote behind a tie of two people asks as a whole strand
 * does (1.151.0): whoever makes a second person often never finishes the strand. So does an area somebody drew, or a
 * Location put on a map (1.174.0): whoever has drawn an island wants to hear where it is safe.
 */
function worthKeeping(entry: WorldRegistryEntry, elements: Element[], strand: KeepSafeStrand | null, online: boolean): boolean {
  if (elements.length >= KEEPSAFE_THRESHOLD) return true;
  if (!online && !entry.kept_export_at && (strand?.whole || wordsBehindATie(elements) || onItsMap(elements))) return true;
  const strandStory = strand ? strand.story : null;
  return elements.some(el => {
    const e = el as Element & { story?: unknown; image_url?: unknown; image_media_id?: unknown };
    if (el.type === 'narrative') return el.id !== strandStory && typeof e.story === 'string' && e.story.trim() !== '';
    if (el.type === 'map') return !!e.image_url || !!e.image_media_id;
    return false;
  });
}

/** Is there an area or a path drawn on a map here, or a Location that stands on one? */
function onItsMap(elements: readonly Element[]): boolean {
  const maps = new Set(elements.filter(el => el.type === 'map').map(el => el.id));
  if (maps.size === 0) return false;
  if ([...mapsOfZones(elements)].some(([zone, on]) => [...on].some(m => maps.has(m)) && elements.some(el => el.id === zone && el.type === 'zone'))) return true;
  return elements.some(el => el.type === 'location' && isOnSomeMap(el.id, elements));
}

/** Is there anything written on a line between two people (`core/plain-tie.ts`)? */
function wordsBehindATie(elements: readonly Element[]): boolean {
  const ties = new Set(plainTiesOf(elements).map(t => t.id));
  return ties.size > 0 && elements.some(el => ties.has(el.id) && typeof el.description === 'string' && el.description.trim() !== '');
}

function newestChangeAt(elements: Element[]): number {
  let max = 0;
  for (const el of elements) {
    const t = Date.parse(String((el as { local_updated_at?: unknown }).local_updated_at ?? ''));
    if (Number.isFinite(t) && t > max) max = t;
  }
  return max;
}

export function keepSafeCard(input: {
  entry: WorldRegistryEntry | undefined;
  elements: Element[];
  loading: boolean;
  now: number;
  /** The world's strand (`keepSafeStrand`); null or absent when the world is not the open one. */
  strand?: KeepSafeStrand | null;
  /**
   * Linked and waiting on the account PIN (`waitsOnPin`, 1.125.0): nothing made here has reached
   * onlyworlds.com yet, so the card is about that, never "Your OnlyWorlds account holds".
   */
  waitsOnPin?: boolean;
}): KeepSafeCard | null {
  const { entry, elements, loading, now } = input;
  if (!entry || loading || !isBrowserWorld(entry) || entry.demo === true || entry.cleared_at) return null;
  // A view-only copy (conv. 177) is kept safe by the world it copies.
  if (entryIsViewOnly(entry)) return null;
  const online = entry.state === 'api-linked' && !!entry.api && !input.waitsOnPin;
  // Brought from the account: as one online, but for what was changed here. Untouched it has nothing that is only here.
  const waits = entry.state === 'api-linked' && !!entry.api && !!input.waitsOnPin;
  const pin = waits && changedHere(elements);
  if (waits && !pin && !keptBeside(entry, elements)) return null;
  if (!pin && !worthKeeping(entry, elements, input.strand ?? null, online || waits)) return null;
  const snoozed = Date.parse(entry.keep_nudge_snoozed_until ?? '');
  if (Number.isFinite(snoozed) && now < snoozed) return null;
  const downloaded = Date.parse(entry.kept_download_at ?? '');
  if (Number.isFinite(downloaded)) {
    const changedSince = newestChangeAt(elements) > downloaded;
    if (!changedSince || now < downloaded + WEEK_MS) return null;
  }
  const reduced = pin ? 'pin' : online || waits ? 'online' : entry.kept_export_at ? 'export' : null;
  return { reduced };
}

/** A week from `now`: when × hides the card until. */
export function snoozeUntil(now: number): string {
  return new Date(now + WEEK_MS).toISOString();
}
