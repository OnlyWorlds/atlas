/**
 * Who stands at a Location's Pin on an open map, unasked (Atlas 1.156.0), the pure rules: nothing is written,
 * nothing is stored. `tabs/right/standing-pins.ts` draws them.
 *
 *   Everybody whose `location` is a Location with a Pin on the map, and who has no Pin of their own there:
 *   Characters and Creatures. What else can be somewhere stays with the right-click (`ghost-pins.ts`).
 *   In a small world (the short page's count) that is all of them. In a larger one it is only who came there
 *   in this session while the map stood open (`newlyPut`), or by a name typed on the Location's own page, map or no
 *   map (`putByHand`), so a full map stays as quiet as it is.
 */
import type { Element, Pin } from './types';
import { linkIdOf, newestEditFirst } from './guide';
import { SMALL_WORLD } from './short-page';
import { countedElements } from './strand-journey';

/** Who can stand at a Location. */
const STANDS: ReadonlySet<string> = new Set(['character', 'creature']);

/** At most this many at one Pin; the others are a count. */
export const MOST_STANDING = 6;

/** The Location somebody who can stand is at; null for everything else, and for somebody who is nowhere. */
export const standsAt = (el: Element): string | null =>
  (STANDS.has(el.type) ? linkIdOf((el as { location?: unknown }).location) : null);

/** Is this a small world, by the short page's own count? Read in pieces: a large one is known after its first. */
export function isSmallWorld(all: readonly Element[], kept: (id: string) => boolean): boolean {
  let counted = 0;
  for (let i = 0; i < all.length; i += 100) {
    counted += countedElements(all.slice(i, i + 100), kept).length;
    if (counted > SMALL_WORLD) return false;
  }
  return true;
}

/** The last touched first; two touched in the same instant by their ids, so a redraw never swaps them. */
const lastTouchedFirst = (a: Element, b: Element): number => newestEditFirst(a, b) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * Who stands at which Pin, by the Pin's id, the last touched first. `pins`: every Pin of this map; `people`:
 * whoever may stand here (`everybody`, or the ones just put); a Pin with nobody is left out. A Location with two
 * Pins on one map, which only a file can hold, has its people at the first by id: nobody stands twice.
 */
export function whoStands(pins: ReadonlyArray<Pick<Pin, 'id' | 'element_id' | 'x' | 'y'>>, people: Iterable<Element>, byId: ReadonlyMap<string, Element>): Map<string, Element[]> {
  const pinned = new Set<string>();
  const pinOf = new Map<string, string>();
  for (const p of pins) {
    if (!p.element_id) continue;
    pinned.add(p.element_id);
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y) || byId.get(p.element_id)?.type !== 'location') continue;
    const first = pinOf.get(p.element_id);
    if (first === undefined || p.id < first) pinOf.set(p.element_id, p.id);
  }
  const out = new Map<string, Element[]>();
  for (const el of people) {
    const pin = pinOf.get(standsAt(el) ?? '');
    if (pin === undefined || pinned.has(el.id)) continue;
    const there = out.get(pin);
    if (there) there.push(el); else out.set(pin, [el]);
  }
  for (const there of out.values()) there.sort(lastTouchedFirst);
  return out;
}

/** By world, for the session: who was put at which Location on its own page (`ui/who-here-write.ts`). */
const byHand = new Map<string, Map<string, string>>();
export function putByHand(worldId: string, id: string, at: string): void {
  let on = byHand.get(worldId);
  if (!on) { on = new Map(); byHand.set(worldId, on); }
  on.set(id, at);
}
export const handPut = (worldId: string): ReadonlyMap<string, string> | undefined => byHand.get(worldId);

/** Where everybody is, for the next look (`newlyPut`). */
export function placesOf(all: readonly Element[]): Map<string, string | null> {
  const out = new Map<string, string | null>();
  for (const el of all) if (STANDS.has(el.type)) out.set(el.id, standsAt(el));
  return out;
}

/** More than this many put somewhere by one change is an import, not somebody's hand. */
const A_HAND_PUTS = 6;

/**
 * Who came to a Location between two looks at the world by a change made here, with where: whatever wrote it, a
 * tick, the field, a card. Never by a sync: a record taken from there carries its server's stamp as its own. And
 * never by the many: a file brought in moves more people at once than a hand does.
 */
export function newlyPut(before: ReadonlyMap<string, string | null>, all: readonly Element[]): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  for (const el of all) {
    const at = standsAt(el);
    if (at === null || before.get(el.id) === at) continue;
    const { local_updated_at: here, server_updated_at: there } = el as { local_updated_at?: unknown; server_updated_at?: unknown };
    if (there && here === there) continue;
    out.push([el.id, at]);
  }
  return out.length > A_HAND_PUTS ? [] : out;
}
