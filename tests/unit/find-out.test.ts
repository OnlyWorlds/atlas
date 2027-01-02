/** What somebody would like to find out next: whose world asks it, what the line holds, whom it names (`core/find-out.ts`). */
import { describe, expect, it } from 'vitest';
import { findOutNames, findOutOf, firstNamesIn, foundOf, hasTheirOwn, leftHere, mayFindOut, oneLine } from '../../src/core/find-out';
import type { Element, WorldRegistryEntry } from '../../src/core/types';

const here = { touring: false, demo: false };
const entry = (over: Record<string, unknown> = {}) => ({ id: 'w', name: 'W', state: 'local-only', created_at: 'x', folder: { handle_key: 'k', folder_name: 'f' }, ...over }) as unknown as WorldRegistryEntry;
let n = 0;
const el = (type: string, name: string, over: Record<string, unknown> = {}) => ({ id: `0192a000-0000-7000-8000-${String(++n).padStart(12, '0')}`, type, name, ...over }) as unknown as Element;
const none = () => false;
const names = (text: string, all: Element[], kept: (id: string) => boolean = none) => findOutNames(text, all, kept).map(e => e.name);

describe('where it may stand', () => {
  it('in a world this person may write in; never in the tour, the demo, or one that is only read', () => {
    expect(mayFindOut(entry(), here)).toBe(true);
    expect(mayFindOut(entry({ state: 'api-linked', api: { world_id: 's', api_key: 'k' } }), here)).toBe(true);
    expect(mayFindOut(entry(), { touring: true, demo: false })).toBe(false);
    expect(mayFindOut(entry(), { touring: false, demo: true })).toBe(false);
    for (const over of [{ demo: true }, { copy_of: {} }, { api: { world_id: 's', api_key: 'k', read_only: true } }, { cleared_at: 'x' }]) expect(mayFindOut(entry(over), here), JSON.stringify(over)).toBe(false);
    expect(mayFindOut(undefined, here)).toBe(false);
  });

  it('once the world holds an element they made', () => {
    expect(hasTheirOwn(entry(), [], none)).toBe(false);
    expect(hasTheirOwn(entry(), [el('location', 'The inn')], none)).toBe(true);
    // A Pin, an area's Markers, a proposal nobody took and what one only knows of are none.
    for (const other of [el('pin', ''), el('marker', ''), el('character', 'Odo', { known_of: true })]) expect(hasTheirOwn(entry(), [other], none), other.type).toBe(false);
    const guest = entry({ state: 'api-linked', api: { world_id: 's', api_key: 'k', member_role: 'guest', membership: 'me' } });
    expect(hasTheirOwn(guest, [el('location', 'The inn', { created_by: 'somebody' })], none)).toBe(false);
    expect(hasTheirOwn(guest, [el('location', 'The inn', { created_by: 'me' })], none)).toBe(true);
  });
});

describe('the line', () => {
  it('is one line of at most 200 characters, and never ends in half a character', () => {
    expect(oneLine('  Who is\r\nthe  guest? ')).toBe('Who is the guest?');
    expect(oneLine('a'.repeat(300))).toHaveLength(200);
    expect(oneLine(`${'a'.repeat(199)}\u{1F333}`)).toBe('a'.repeat(199));
  });

  it('reads as none where the entry holds anything else', () => {
    for (const bad of [undefined, null, 'Who?', [], {}, { text: 3 }, { text: '   ', at: 'x' }]) expect(findOutOf({ find_out: bad as never }), JSON.stringify(bad)).toBeNull();
    expect(findOutOf({ find_out: { text: 'Who?' } as never })).toEqual({ text: 'Who?', at: '' });
  });

  it('a screen reader hears the day it was left, and after seven days only that it was', () => {
    const at = new Date(2026, 11, 31, 21, 0); // a Thursday
    const day = 86_400_000;
    expect(leftHere(at.toISOString(), at.getTime() + day)).toBe('You left this here on Thursday');
    expect(leftHere(at.toISOString(), at.getTime() + 7 * day - 1)).toBe('You left this here on Thursday');
    expect(leftHere(at.toISOString(), at.getTime() + 7 * day)).toBe('You left this here');
    expect(leftHere('', at.getTime())).toBe('You left this here');
    expect(leftHere(at.toISOString(), at.getTime() - day)).toBe('You left this here');
  });
});

describe('the names in it', () => {
  it('are whole words, at most three, the longest first', () => {
    const all = [el('location', 'The inn'), el('character', 'Odo'), el('character', 'Marit Vell'), el('object', 'The Salt Lantern'), el('character', 'Ann')];
    expect(names('Who is the guest at the inn?', all)).toEqual(['The inn']);
    expect(names('Who is at the inner gate?', all)).toEqual([]);
    expect(names('Did Odo give Marit Vell the salt lantern at the inn?', all)).toEqual(['The Salt Lantern', 'Marit Vell', 'The inn']);
    expect(names('Who knows?', all)).toEqual([]);
  });

  it('one word counts with its capital, at the start of the line too, but for a word a question begins with', () => {
    const all = [el('character', 'Rose'), el('character', 'Odo'), el('character', 'Will')];
    expect(names('Why does Rose leave?', all)).toEqual(['Rose']);
    expect(names('Who cut the rose?', all)).toEqual([]);
    expect(names('Odo: what does he hide?', all)).toEqual(['Odo']);
    expect(names('Rose knows. Odo does not.', all)).toEqual(['Rose', 'Odo']);
    expect(names('Will he come?', all)).toEqual([]);
    for (const word of ['What', 'Why', 'How', 'Should']) expect(names(`${word} does he hide?`, [el('character', word)]), word).toEqual([]);
    expect(names('Will he ask Will?', all)).toEqual(['Will']);
    expect(names('ODO: what does he hide?', all)).toEqual([]);
  });

  it('leave out whom it is hidden that they are there, and say nobody shorter in their place', () => {
    const inn = el('location', 'The inn');
    expect(names('Who is at the inn?', [inn])).toEqual(['The inn']);
    for (const over of [{ hidden: true }, { known_of: true }, { x_review_proposed: { at: '2026-12-31T10:00:00Z' } }]) expect(names('Who is at the inn?', [{ ...inn, ...over } as Element]), JSON.stringify(over)).toEqual([]);
    expect(names('Who is at the inn?', [inn], id => id === inn.id)).toEqual([]);
    // One who is there and bears that very name is meant.
    for (const over of [{ known_of: true }, { x_review_proposed: { at: '2026-12-31T10:00:00Z' } }]) {
      const twin = el('location', 'The Inn', { ...over, id: '0192a000-0000-7000-8000-0000000000f1' });
      for (const all of [[inn, twin], [twin, inn]]) expect(names('Who is at the inn?', all), JSON.stringify(over)).toEqual(['The inn']);
    }
    for (const over of [{ hidden: true }, { known_of: true }, { x_review_proposed: { at: '2026-12-31T10:00:00Z' } }]) expect(names('Who hid Odo Marsh?', [el('character', 'Odo Marsh', over), el('character', 'Odo')]), JSON.stringify(over)).toEqual([]);
  });
});

describe('first names in an answer (1.183.0)', () => {
  const who = (id: string, name: string, type = 'character'): Element => ({ id, type, name }) as unknown as Element;
  const names = (text: string, all: Element[]): string[] => firstNamesIn(text, all, () => false).map(e => String(e.name));
  const AAGJE = who('a', 'Aagje Dorn');
  it('one Character alone who bears it', () => {
    expect(names("It was Aagje's own brother", [AAGJE, who('b', 'Wim Dorn')])).toEqual(['Aagje Dorn']);
    expect(names('aagje knows', [AAGJE])).toEqual([]);
    expect(names('Aagjes brother', [AAGJE])).toEqual([]);
  });
  it('nobody where two bear it, where it is a name of its own, a title or no Character', () => {
    expect(names('Aagje knows', [AAGJE, who('b', 'Aagje Vos')])).toEqual([]);
    expect(names('Aagje knows', [AAGJE, who('b', 'Aagje')])).toEqual([]);
    expect(names('Old friends, Sir', [who('o', 'Old Tom'), who('c', 'Sir Vos')])).toEqual([]);
    expect(names('Port is left', [who('p', 'Port Vey', 'location')])).toEqual([]);
  });
  it('a word is no name, a name with a sign in it is one, and one nobody is offered still bears it', () => {
    expect(names('Will he come? No, May was cold', [who('w', 'Will Turner'), who('m', 'May Ostrander')])).toEqual([]);
    expect(names("Jean-Luc did, D'Arcy too", [who('j', 'Jean-Luc Roy'), who('d', "D'Arcy Lund"), who('x', 'Jean Valjean')])).toEqual(['Jean-Luc Roy', "D'Arcy Lund"]);
    expect(names('Aagje knows', [AAGJE, { ...who('h', 'Aagje Vos'), x_review_proposed: {} } as unknown as Element])).toEqual([]);
  });
  it('two answers of one time are two', () => {
    const at = '2027-01-01T20:00:00.000Z';
    expect(new Set(foundOf({ found_out: [{ asked: 'a', text: 'b', at }, { asked: 'c', text: 'd', at }] }).map(f => f.at)).size).toBe(2);
  });
  it('reads what is no answer as none', () => {
    for (const bad of [undefined, null, {}, 'x', [null, { text: '' , at: 'x' }, { text: 'a' }]]) expect(foundOf({ found_out: bad as never })).toEqual([]);
  });
});
