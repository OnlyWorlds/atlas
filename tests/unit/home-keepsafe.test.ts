/**
 * The keep-safe card (1.17 bout 5, contract §6.1):
 * shown for a world of the user's own kept in this browser once it
 * holds something worth keeping; hidden for a week by × or by a download,
 * and back only when the world changed since; reduced, never hidden, for a
 * world online or exported as JSON.
 */
import { describe, expect, it } from 'vitest';
import { keepSafeCard, KEEPSAFE_THRESHOLD } from '../../src/middle/home-keepsafe';
import type { Element, WorldRegistryEntry } from '../../src/core/types';

const NOW = Date.parse('2026-10-20T12:00:00.000Z');
const DAY = 86_400_000;
const iso = (t: number) => new Date(t).toISOString();

function entry(over: Partial<WorldRegistryEntry> = {}): WorldRegistryEntry {
  return { id: 'w1', name: 'W', state: 'local-only', where: 'browser', created_at: '2026-10-01T00:00:00.000Z', folder: { handle_key: 'world-x', folder_name: 'w-x-1a2b' }, ...over };
}
function chars(n: number, at = NOW - 3 * DAY): Element[] {
  return Array.from({ length: n }, (_, i) => ({ id: `c${i}`, name: `C${i}`, type: 'character', local_updated_at: iso(at) }) as unknown as Element);
}
const card = (e: WorldRegistryEntry, els: Element[], over: { loading?: boolean } = {}) =>
  keepSafeCard({ entry: e, elements: els, loading: over.loading ?? false, now: NOW });

describe('keepSafeCard', () => {
  it(`shows past ${KEEPSAFE_THRESHOLD} elements, a scene with words, or a map with an image`, () => {
    expect(card(entry(), chars(KEEPSAFE_THRESHOLD - 1))).toBeNull();
    expect(card(entry(), chars(KEEPSAFE_THRESHOLD))).toEqual({ reduced: null });
    const scene = { id: 'n', name: 'Ch 1', type: 'narrative', story: 'It began.', local_updated_at: iso(NOW) } as unknown as Element;
    expect(card(entry(), [scene])).toEqual({ reduced: null });
    expect(card(entry(), [{ ...scene, story: '   ' } as Element])).toBeNull();
    const map = { id: 'm', name: 'Map', type: 'map', image_url: 'https://x/y.png', local_updated_at: iso(NOW) } as unknown as Element;
    expect(card(entry(), [map])).toEqual({ reduced: null });
    expect(card(entry(), [{ ...map, image_url: undefined, image_media_id: 'media-1' } as unknown as Element])).toEqual({ reduced: null });
  });

  it('the story of a strand still being made does not ask for a copy; another written story, a map or the count still do', () => {
    const story = { id: 'n', name: 'Moppets', type: 'narrative', story: 'It began.', local_updated_at: iso(NOW) } as unknown as Element;
    const other = { ...story, id: 'n2', name: 'Another' } as Element;
    const making = (els: Element[]) => keepSafeCard({ entry: entry(), elements: els, loading: false, now: NOW, strand: { story: 'n', whole: false } });
    expect(making([story])).toBeNull();
    expect(making([story, other])).toEqual({ reduced: null });
    expect(making([story, ...chars(KEEPSAFE_THRESHOLD - 1)])).toEqual({ reduced: null });
    const map = { id: 'm', name: 'Map', type: 'map', image_url: 'https://x/y.png', local_updated_at: iso(NOW) } as unknown as Element;
    expect(making([story, map])).toEqual({ reduced: null });
    // Not the open world (no strand read): its text counts again.
    expect(keepSafeCard({ entry: entry(), elements: [story], loading: false, now: NOW, strand: null })).toEqual({ reduced: null });
  });

  it('words behind a tie of two people ask as a whole strand does; the tie alone, or words on another Relation, do not', () => {
    const [a, b, c] = chars(3) as unknown as Array<{ id: string }>;
    const tie = (over: Record<string, unknown> = {}) => ({ id: 'r', type: 'relation', name: 'C1, debtor of C0', supertype: 'Personal', subtype: 'debtor', actor: b.id, characters: [a.id], description: 'Forty marks, and never a word of it.', local_updated_at: iso(NOW - 3 * DAY), ...over }) as unknown as Element;
    const world = (r: Element) => [...chars(3), r];
    expect(card(entry(), world(tie()))).toEqual({ reduced: null });
    for (const over of [{ description: undefined }, { description: '  ' }, { characters: [a.id, c.id] }, { name: 'The debt' }]) expect(card(entry(), world(tie(over))), JSON.stringify(over)).toBeNull();
    // A copy lies somewhere already, or it was put off.
    expect(card(entry({ state: 'api-linked', api: { world_id: 's', api_key: 'k' } } as never), world(tie()))).toBeNull();
    expect(card(entry({ kept_export_at: iso(NOW - DAY) }), world(tie()))).toBeNull();
    expect(card(entry({ keep_nudge_snoozed_until: iso(NOW + DAY) }), world(tie()))).toBeNull();
    expect(card(entry({ where: undefined }), world(tie()))).toBeNull();
  });

  it('an area drawn on a map, or a Location put on one, asks as a whole strand does; an area nobody drew, or somebody else\'s Pin, does not', () => {
    const el = (type: string, id: string, over: Record<string, unknown> = {}) => ({ id, type, name: id, local_updated_at: iso(NOW - 3 * DAY), ...over }) as unknown as Element;
    const map = el('map', 'm'), wood = el('zone', 'z'), inn = el('location', 'l'), odo = el('character', 'o');
    const mark = el('marker', 'k', { map: 'm', zone: 'z', x: 10, y: 20 });
    const pin = (of: Element) => el('pin', 'p', { map: 'm', element_id: of.id, element_type: of.type, x: 10, y: 20 });
    const drawn = [map, wood, mark], put = [map, inn, pin(inn)];
    for (const world of [drawn, put]) {
      expect(card(entry(), world)).toEqual({ reduced: null });
      // A copy lies somewhere already, or it was put off.
      expect(card(entry({ state: 'api-linked', api: { world_id: 's', api_key: 'k' } } as never), world)).toBeNull();
      expect(card(entry({ kept_export_at: iso(NOW - DAY) }), world)).toBeNull();
      expect(card(entry({ keep_nudge_snoozed_until: iso(NOW + DAY) }), world)).toBeNull();
    }
    for (const world of [[map], [map, wood], [wood, mark], [map, inn], [map, odo, pin(odo)]]) expect(card(entry(), world), world.map(e => e.id).join()).toBeNull();
  });

  it('a whole strand asks for a copy whatever its size (the first steps\' last step, handed on); a strand still being made does not', () => {
    const quiet = { id: 'n', name: 'Moppets', type: 'narrative', local_updated_at: iso(NOW - 3 * DAY) } as unknown as Element;
    const five = [quiet, ...chars(4)];
    expect(keepSafeCard({ entry: entry(), elements: five, loading: false, now: NOW, strand: { story: 'n', whole: true } })).toEqual({ reduced: null });
    expect(keepSafeCard({ entry: entry(), elements: five, loading: false, now: NOW, strand: { story: 'n', whole: false } })).toBeNull();
    expect(keepSafeCard({ entry: entry(), elements: five, loading: false, now: NOW, strand: null })).toBeNull();
    // Only where the first steps' copy step would have asked: not an online world (a member of someone's
    // world whose owner finished the strand), not one exported as JSON. Their 25 and their texts still ask.
    const whole = { story: 'n', whole: true };
    expect(keepSafeCard({ entry: entry({ state: 'api-linked', api: { world_id: 's', api_key: 'k' } } as never), elements: five, loading: false, now: NOW, strand: whole })).toBeNull();
    expect(keepSafeCard({ entry: entry({ kept_export_at: iso(NOW - DAY) }), elements: five, loading: false, now: NOW, strand: whole })).toBeNull();
    expect(keepSafeCard({ entry: entry({ state: 'api-linked', api: { world_id: 's', api_key: 'k' } } as never), elements: [...five, ...chars(25)], loading: false, now: NOW, strand: whole })).toEqual({ reduced: 'online' });
    // Still never for a folder world, and a download still hides it.
    expect(keepSafeCard({ entry: entry({ where: undefined }), elements: five, loading: false, now: NOW, strand: { story: 'n', whole: true } })).toBeNull();
    expect(keepSafeCard({ entry: entry({ kept_download_at: iso(NOW) }), elements: five, loading: false, now: NOW, strand: { story: 'n', whole: true } })).toBeNull();
  });

  it('never for a folder world, the tour, a view-only world, a cleared one, or while loading', () => {
    const els = chars(30);
    expect(card(entry({ where: undefined }), els)).toBeNull();
    expect(card(entry({ demo: true }), els)).toBeNull();
    expect(card(entry({ state: 'api-linked', api: { world_id: 's', api_key: 'k', read_only: true } }), els)).toBeNull();
    expect(card(entry({ cleared_at: iso(NOW) }), els)).toBeNull();
    expect(card(entry(), els, { loading: true })).toBeNull();
  });

  it('a download hides it until the world changed since AND a week has passed', () => {
    const els = chars(30, NOW - 3 * DAY);
    expect(card(entry({ kept_download_at: iso(NOW - 2 * DAY) }), els)).toBeNull();                        // nothing changed since
    expect(card(entry({ kept_download_at: iso(NOW - 2 * DAY) }), chars(30, NOW - DAY))).toBeNull();          // changed, but under a week
    expect(card(entry({ kept_download_at: iso(NOW - 8 * DAY) }), els)).toEqual({ reduced: null });           // changed after, a week on
    expect(card(entry({ kept_download_at: iso(NOW - 8 * DAY) }), chars(30, NOW - 9 * DAY))).toBeNull();      // a week on, nothing changed
  });

  it('× hides it for a week', () => {
    expect(card(entry({ keep_nudge_snoozed_until: iso(NOW + DAY) }), chars(30))).toBeNull();
    expect(card(entry({ keep_nudge_snoozed_until: iso(NOW - 1) }), chars(30))).toEqual({ reduced: null });
  });

  it('online or exported as JSON: still shown, reduced', () => {
    expect(card(entry({ state: 'api-linked', api: { world_id: 's', api_key: 'k' } }), chars(30))).toEqual({ reduced: 'online' });
    expect(card(entry({ kept_export_at: iso(NOW - DAY) }), chars(30))).toEqual({ reduced: 'export' });
  });
});
