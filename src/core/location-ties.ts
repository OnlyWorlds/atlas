/**
 * Who lives at a Location, who holds it, who works there, and where an Institution is based: Relations whose
 * `supertype` is Home, Holding or Staff, read by the standard's page `profiles/location-ties.md`. The reader is the
 * SDK's (`locationTies`), held to the standard's fixture here too (`tests/fixtures/location-ties.fixture.json`).
 * A Character's `location` is where they are now, and never a home.
 */

import type { locationTies } from '@onlyworlds/sdk';

/** The ties of a world as they count at its now, and what one asks them. */
export type LocationTies = ReturnType<typeof locationTies>;

/**
 * The Locations a Character's running Homes name where the dates choose none of them, else empty. The page's answer stays
 * "no home"; this is for saying why, since a second house written as a Home would make both go without a word.
 */
export function homesUnsettled(ties: LocationTies, id: string): string[] {
  if (ties.homeOf(id) !== null) return [];
  return [...new Set(ties.ties.filter((t) => t.kind === 'home' && t.by === 'actor' && t.who === id).map((t) => t.location))];
}
