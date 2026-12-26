/**
 * Who lives at a Location, who holds it, who works there, and where an Institution is based: Relations whose
 * `supertype` is Home, Holding or Staff, read by the standard's page `profiles/location-ties.md` (schema-dist
 * dist.174; its fixture is `tests/fixtures/location-ties.fixture.json`). Ids in, ids out: nothing is looked up.
 * A Character's `location` is where they are now, and never a home.
 */

import { trimAndFold } from '@onlyworlds/sdk';
import type { Element } from './types';
import { isHiddenMark } from './hidden-mark';
import { isProposed } from './review-mark';

type Raw = Record<string, unknown>;
export type TieWord = 'home' | 'holding' | 'staff';

export interface LocationTie {
  relation: Element;
  kind: TieWord;
  /** The tie's own word (Owner, Caretaker), as written and trimmed; null on a Home, and where none is written. */
  word: string | null;
  /** Whoever has the tie. `actor`: the one its `actor` names, else those its `institutions` name. */
  who: string[];
  byActor: boolean;
  location: string;
  start: number | null;
}

const SPACE = /\p{White_Space}/u;
/** Unicode's White_Space off both ends, as the room page trims: `trim()` takes a byte order mark as well, which stays. */
function trimmed(s: string): string {
  let a = 0, b = s.length;
  while (a < b && SPACE.test(s[a])) a++;
  while (b > a && SPACE.test(s[b - 1])) b--;
  return s.slice(a, b);
}

const named = (v: unknown): v is string => typeof v === 'string' && v !== '';
const ids = (v: unknown): string[] => (Array.isArray(v) ? [...new Set(v.filter(named))] : []);
const whole = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) ? v : null);

/** The ties that count at `now`. A hidden Relation and one still a proposal are none. */
export function locationTies(world: readonly Element[], now: number | null): LocationTie[] {
  const out: LocationTie[] = [];
  for (const relation of world) {
    if (relation.type !== 'relation') continue;
    const r = relation as unknown as Raw;
    const kind = typeof r.supertype === 'string' ? trimAndFold(r.supertype) : '';
    if (kind !== 'home' && kind !== 'holding' && kind !== 'staff') continue;
    if (isHiddenMark(relation) || isProposed(relation)) continue;
    const locations = ids(r.locations), byActor = named(r.actor), who = byActor ? [r.actor as string] : ids(r.institutions);
    if (locations.length !== 1 || who.length === 0) continue;
    const start = whole(r.start_date), end = whole(r.end_date);
    if (now === null ? end !== null : (start !== null && start > now) || (end !== null && end <= now)) continue;
    const word = kind !== 'home' && typeof r.subtype === 'string' ? trimmed(r.subtype) || null : null;
    out.push({ relation, kind, word, who, byActor, location: locations[0], start });
  }
  return out;
}

/** The ties that say where each Character lives, by the Character: none for one whose home the world does not say. */
function homesOfCharacters(ties: readonly LocationTie[]): Map<string, string> {
  const by = new Map<string, LocationTie[]>();
  for (const t of ties) if (t.kind === 'home' && t.byActor) by.set(t.who[0], [...(by.get(t.who[0]) ?? []), t]);
  const homes = new Map<string, string>();
  for (const [who, own] of by) {
    const latest = own.reduce<number | null>((m, t) => (t.start !== null && (m === null || t.start > m) ? t.start : m), null);
    const said = new Set(own.filter((t) => t.start === latest || t.start === null).map((t) => t.location));
    if (said.size === 1) homes.set(who, [...said][0]);
  }
  return homes;
}

/** Where somebody lives, or is based: one at most for a Character, any number for an Institution. */
export function homesOf(ties: readonly LocationTie[], id: string, type: 'character' | 'institution'): string[] {
  if (type === 'character') { const home = homesOfCharacters(ties).get(id); return home === undefined ? [] : [home]; }
  return [...new Set(ties.filter((t) => t.kind === 'home' && !t.byActor && t.who.includes(id)).map((t) => t.location))];
}

/**
 * The Locations a Character's running Homes name where the dates choose none of them, else empty. The page's answer stays
 * "no home"; this is for saying why, since a second house written as a Home would make both go without a word.
 */
export function homesUnsettled(ties: readonly LocationTie[], id: string): string[] {
  if (homesOfCharacters(ties).has(id)) return [];
  return [...new Set(ties.filter((t) => t.kind === 'home' && t.byActor && t.who[0] === id).map((t) => t.location))];
}

/** Who is at home at a Location: the Characters who live there, and the Institutions based there. */
export function atHome(ties: readonly LocationTie[], location: string): string[] {
  const here = [...homesOfCharacters(ties)].filter(([, home]) => home === location).map(([who]) => who);
  return [...new Set([...here, ...ties.filter((t) => t.kind === 'home' && !t.byActor && t.location === location).flatMap((t) => t.who)])];
}

/** Pairs, each once: at a Location who holds it or works there; `of: 'who'`, the Locations somebody holds or works at. */
export function tiePairs(ties: readonly LocationTie[], kind: 'holding' | 'staff', id: string, of: 'location' | 'who' = 'location'): Array<[string, string | null]> {
  const out = new Map<string, [string, string | null]>();
  for (const t of ties) {
    if (t.kind !== kind || !(of === 'location' ? t.location === id : t.who.includes(id))) continue;
    for (const other of of === 'location' ? t.who : [t.location]) out.set(JSON.stringify([other, t.word]), [other, t.word]);
  }
  return [...out.values()];
}
