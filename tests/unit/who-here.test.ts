/**
 * "Who is here?" on a Location's page, the pure rules (`src/core/who-here.ts`, 1.170.0): where it is asked, who shows
 * and in which order, whom a typed name may already mean, the words, and that a large world stays quick.
 */
import { describe, expect, it } from 'vitest';
import type { Element, WorldRegistryEntry } from '../../src/core/types';
import { asksWhoIsHere, offeredFor, offerWords, sameNameHere, tidyName, whoIsHere } from '../../src/core/who-here';

const mk = (id: string, type: string, name: string, extra: Record<string, unknown> = {}): Element => ({ id, type, name, ...extra }) as unknown as Element;
const entry = (extra: Record<string, unknown> = {}): WorldRegistryEntry => ({ id: 'w', name: 'W', state: 'local-only', ...extra }) as unknown as WorldRegistryEntry;
const at = (minute: number): string => new Date(Date.UTC(2027, 0, 1, 10, minute)).toISOString();
const none = (): boolean => false;
const plain = { demo: false, touring: false, kept: false };
const ids = (els: readonly Element[]): string[] => els.map(e => e.id);

const quay = mk('quay', 'location', 'Hallow Quay');
const salt = mk('salt', 'location', 'Saltmouth');

describe('where it is asked', () => {
  it('on a Location somebody may add to, whatever they may do there, and on nothing else', () => {
    expect(asksWhoIsHere(quay, entry(), plain)).toBe(true);
    expect(asksWhoIsHere(quay, undefined, plain)).toBe(true);
    for (const member_role of ['owner', 'co_builder', 'contributor', 'guest']) expect(asksWhoIsHere(quay, entry({ state: 'api-linked', api: { member_role } }), plain), member_role).toBe(true);
    expect(asksWhoIsHere(mk('c', 'character', 'Marit'), entry(), plain)).toBe(false);
  });
  it('not in a view-only world, the tour, the demo world, on one known of or kept outside the view', () => {
    expect(asksWhoIsHere(quay, entry({ state: 'api-linked', api: { read_only: true } }), plain)).toBe(false);
    expect(asksWhoIsHere(quay, entry({ demo: true }), plain)).toBe(false);
    for (const where of ['demo', 'touring', 'kept'] as const) expect(asksWhoIsHere(quay, entry(), { ...plain, [where]: true }), where).toBe(false);
    expect(asksWhoIsHere(mk('k', 'location', 'Far', { known_of: true }), entry(), plain)).toBe(false);
  });
});

describe('who shows', () => {
  it('Characters by their own location, in any shape a tool writes it, the last touched first', () => {
    const inn = mk('inn', 'location', 'The inn', { parent_location: 'quay' });
    const all = [
      quay, inn,
      mk('a', 'character', 'Ada', { location: 'quay', local_updated_at: at(1) }),
      mk('b', 'character', 'Bo', { location: { id: 'quay', name: 'Hallow Quay' }, local_updated_at: at(3) }),
      mk('c', 'character', 'Cy', { location: ['quay'], local_updated_at: at(2), hidden: true }),
      mk('d', 'character', 'Dov', { location: 'inn', local_updated_at: at(9) }),
      mk('e', 'creature', 'Gull', { location: 'quay' }),
      mk('f', 'object', 'Boat', { location: 'quay' }),
      mk('g', 'character', 'Born here', { birthplace: 'quay' }),
    ];
    expect(ids(whoIsHere(all, 'quay'))).toEqual(['b', 'c', 'a']);
  });
  it('two touched in the same instant keep their order, whatever the list\'s', () => {
    const two = [mk('y', 'character', 'Y', { location: 'quay', local_updated_at: at(1) }), mk('x', 'character', 'X', { location: 'quay', local_updated_at: at(1) })];
    expect(ids(whoIsHere(two, 'quay'))).toEqual(ids(whoIsHere([...two].reverse(), 'quay')));
  });
});

describe('a name typed', () => {
  const marit = mk('m', 'character', 'Marit  Vey', { location: 'quay' });
  it('is one line with no space around it', () => expect(tidyName('  Marit \n Vey ')).toBe('Marit Vey'));
  it('is somebody here already by the whole name, whatever its capitals or spaces, and by no part of it', () => {
    expect(sameNameHere([quay, marit], 'quay', 'marit vey')).toBe(marit);
    expect(sameNameHere([quay, marit], 'quay', 'Marit')).toBeUndefined();
    expect(sameNameHere([quay, marit], 'salt', 'Marit Vey')).toBeUndefined();
  });
  it('offers at most three who begin with it: that very name first, then the last touched; nobody who is here', () => {
    const all = [
      quay, salt, marit,
      mk('1', 'character', 'Marit', { local_updated_at: at(1) }),
      mk('2', 'character', 'Marit Oske', { local_updated_at: at(4) }),
      mk('3', 'character', 'Maritza', { local_updated_at: at(3) }),
      mk('4', 'character', 'MARIT the elder', { local_updated_at: at(2) }),
      mk('5', 'character', 'Old Marit', { local_updated_at: at(9) }),
      mk('6', 'creature', 'Marit', { local_updated_at: at(9) }),
    ];
    expect(ids(offeredFor(all, 'quay', 'marit', entry(), none))).toEqual(['1', '2', '3']);
    expect(offeredFor(all, 'quay', '  ', entry(), none)).toEqual([]);
  });
  it('offers nobody this person may not change, nor one known of, proposed or kept outside the view', () => {
    const role = entry({ state: 'api-linked', api: { member_role: 'contributor', membership: 'me' } });
    const all = [
      mk('mine', 'character', 'Marit', { created_by: 'me' }), mk('theirs', 'character', 'Marit', { created_by: 'other' }),
      mk('stub', 'character', 'Marit', { known_of: true }), mk('asked', 'character', 'Marit', { created_by: 'me', x_review_proposed: { by: 'x' } }),
      mk('kept', 'character', 'Marit', { created_by: 'me' }),
    ];
    expect(ids(offeredFor(all, 'quay', 'Marit', role, id => id === 'kept'))).toEqual(['mine']);
  });
});

describe('the words of an offer', () => {
  const say = (location?: unknown) => offerWords(mk('m', 'character', 'Marit Vey', location === undefined ? {} : { location }), [quay, salt]);
  it('say where they are, and where the press would take them from', () => {
    expect(say('salt')).toEqual({ who: 'Marit Vey, in Saltmouth', press: 'Move Marit Vey here from Saltmouth' });
    expect(say()).toEqual({ who: 'Marit Vey, in no Location yet', press: 'Marit Vey is here' });
    expect(say('')).toEqual(say());
    expect(say('gone')).toEqual({ who: "Marit Vey, somewhere Atlas can't find here", press: "Move Marit Vey here from somewhere Atlas can't find here" });
  });
});

it('a world of 5,000 Characters answers a letter at once', () => {
  const all = [quay, salt, ...Array.from({ length: 5000 }, (_, i) => mk(`c${i}`, 'character', `Marit ${i} of the long northern shore`, { location: i % 3 === 0 ? 'quay' : i % 3 === 1 ? 'salt' : null, local_updated_at: at(i % 59) }))];
  const letter = (): void => { whoIsHere(all, 'quay'); offeredFor(all, 'quay', 'm', entry(), none); sameNameHere(all, 'quay', 'm'); };
  letter();
  const began = performance.now();
  for (let i = 0; i < 5; i++) letter();
  const each = (performance.now() - began) / 5;
  expect(each).toBeLessThan(150);
});
