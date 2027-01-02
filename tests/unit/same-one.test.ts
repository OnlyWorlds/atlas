/** "Is “the West Light” the one you already have?" (`core/same-one.ts`): what is asked, what isn't, and the link a yes writes. */
import { describe, expect, it } from 'vitest';
import type { Element } from '../../src/core/types';
import { PROPOSED_MARK } from '../../src/core/review-mark';
import { linkedSameOne, sameOneIn, sameOneKey } from '../../src/core/same-one';

const nobody = (): boolean => false;
let n = 0;
const el = (type: string, name: string, more: object = {}): Element =>
  ({ id: `0192b000-0000-7000-8000-${String(++n).padStart(12, '0')}`, type, name, ...more }) as unknown as Element;
const aagje = (description: string, more: object = {}): Element => el('character', 'Aagje Dorn', { description, ...more });
/** What is asked under `text`, with these in the world. */
const asked = (text: string, ...others: Element[]): string | null => { const a = aagje(text); return sameOneIn(a, [a, ...others], nobody, [])?.words ?? null; };

describe('what is asked', () => {
  it('is the name as it stands in the text, and a yes leaves every word', () => {
    const light = el('location', 'The West Light'), a = aagje('Keeps the West Light. Nobody visits the West Light.');
    const q = sameOneIn(a, [a, light], nobody, [])!;
    expect([q.words, q.other]).toEqual(['the West Light', light.id]);
    expect(linkedSameOne(q, 'location')).toBe(`Keeps [the West Light](ow://location/${light.id}). Nobody visits the West Light.`);
  });

  it('is a name of one word with its capital, where it begins the text too, and no word a question begins with', () => {
    expect(asked("Mara's sister.", el('character', 'Mara'))).toBe('Mara');
    expect(asked('She planted a rose.', el('character', 'Rose'))).toBeNull();
    expect(asked('Will she come back?', el('character', 'Will'))).toBeNull();
  });

  it('is nothing where two could be meant', () => {
    expect(asked('Sleeps at the Rose.', el('location', 'The Rose'), el('character', 'Rose'))).toBeNull();
    expect(asked('Fears the ferryman.', el('character', 'The Ferryman'), el('title', 'The ferryman'))).toBeNull();
    expect(asked('Sleeps at the Rose.', el('location', 'The Rose'))).toBe('the Rose');
  });

  it('is nothing where three could be, or where the article is no part of the name', () => {
    expect(asked('Sleeps at the Rose.', el('location', 'The Rose'), el('character', 'Rose'), el('creature', 'Rose'))).toBeNull();
    expect(asked('Sleeps at the Rose.', el('location', 'The Rose'), el('institution', 'The Rose'), el('character', 'Rose'))).toBeNull();
    expect(asked('Waits for Rose.', el('location', 'The Rose'), el('character', 'Rose'))).toBe('Rose');
  });

  it('is no shorter name inside a longer one, whoever bears that', () => {
    const bram = el('character', 'Bram'), rose = el('character', 'Rose');
    expect(asked('Married Bram Tolley.', bram, el('character', 'Bram Tolley', { [PROPOSED_MARK]: { by: 'somebody', at: '2027-01-01' } }))).toBeNull();
    for (const type of ['narrative', 'zone', 'map']) expect(asked('Lived through The Rose War.', rose, el(type, 'The Rose War')), type).toBeNull();
    expect(asked('Lived through The Rose War, and lost Rose.', rose, el('narrative', 'The Rose War'))).toBe('Rose');
  });

  it('is nothing further on than the lines a box shows', () => {
    const light = el('location', 'The West Light');
    expect(asked(`${'The sea was high. '.repeat(30)}She kept the West Light.`, light)).toBeNull();
  });

  it('is nothing of itself, and the next name where the first is out', () => {
    const light = el('location', 'The West Light'), wim = el('character', 'Wim Dorn'), a = aagje('Aagje Dorn keeps the West Light with Wim Dorn.');
    const all = [a, light, wim], q = sameOneIn(a, all, nobody, [])!;
    expect(q.other).toBe(light.id);
    expect(sameOneIn(a, all, nobody, [sameOneKey(q)])!.other).toBe(wim.id);
  });
});

describe('what is not asked', () => {
  it('is whoever the two are tied to already: by a field either way, a Relation, or a link in a text either way', () => {
    const light = el('location', 'The West Light'), text = 'Keeps the West Light.';
    const by: [Element, Element[]][] = [];
    const field = aagje(text, { location: light.id }); by.push([field, [field, light]]);
    const a = aagje(text); by.push([a, [a, { ...light, founders: [a.id] } as Element]]);
    by.push([a, [a, light, el('relation', 'keeps', { actor: a.id, locations: [light.id] })]]);
    by.push([a, [a, { ...light, description: `[Aagje Dorn](ow://character/${a.id}) lives here.` } as Element]]);
    const linked = aagje(`Keeps [the West Light](ow://location/${light.id}). The West Light is old.`); by.push([linked, [linked, light]]);
    for (const [me, all] of by) expect(sameOneIn(me, all, nobody, []), JSON.stringify(all)).toBeNull();
  });

  it('is one that is hidden, held for review, kept here alone, or an area or a map', () => {
    const text = 'Keeps the West Light.';
    expect(asked(text, el('location', 'The West Light', { hidden: true }))).toBeNull();
    expect(asked(text, el('location', 'The West Light', { [PROPOSED_MARK]: { by: 'somebody', at: '2027-01-01' } }))).toBeNull();
    expect(asked(text, el('zone', 'The West Light'))).toBeNull();
    expect(asked(text, el('map', 'The West Light'))).toBeNull();
    const light = el('location', 'The West Light'), a = aagje(text);
    expect(sameOneIn(a, [a, light], id => id === light.id, [])).toBeNull();
    expect(sameOneIn(a, [a, light], id => id === a.id, [])).toBeNull();
  });

  it('is a name inside code or an address, and nothing of a text with none', () => {
    const light = el('location', 'The West Light');
    expect(asked('See `the West Light`.', light)).toBeNull();
    expect(asked('See [the West Light](https://example.org).', light)).toBeNull();
    expect(asked('', light)).toBeNull();
  });
});
