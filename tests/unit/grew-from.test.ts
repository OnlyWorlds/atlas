/**
 * What an element grew from, as its page says it (`src/core/grew-from.ts`, `src/middle/element-detail-grew.ts`, 1.180.0):
 * the sentence for each kind of seed, silence where there is nothing to read, the way back, and an address that
 * follows its element to a new id. Which seeds count is the SDK's reader's, with its own cases.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { patchSlice } from '../../src/core/state';
import { isProfileField } from '../../src/core/constants';
import { grewSentence, grownFrom, type GrewPiece } from '../../src/core/grew-from';
import type { Element } from '../../src/core/types';
import { buildGrewLine } from '../../src/middle/element-detail-grew';
import { profileFieldEntriesFor, structuredFieldEntriesFor } from '../../src/middle/element-detail-custom-fields';
import { renderReferencedBy } from '../../src/middle/element-detail-refs';
import { rekeyBody } from '../../src/store/rekey-body';

const W = '019b7c10-4a11-7c3e-9f02-5d1be0a7c100';
const R = '019b7c10-4a11-7c3e-9f02-5d1be0a7c101';
const S = '019b7c10-4a11-7c3e-9f02-5d1be0a7c102';
const N = '019b7c10-4a11-7c3e-9f02-5d1be0a7c103';
const ROSE = `ow://character/${R}`;
const rose = (more: object = {}) => ({ id: R, type: 'character', name: 'Rose', ...more }) as unknown as Element;
const story = (grew: unknown) => ({ id: S, type: 'narrative', name: 'The Berth Left Free', x_grew_from: grew }) as unknown as Element;
const read = (pieces: GrewPiece[] | null) => pieces?.map(p => (p.kind === 'element' ? '[Rose]' : p.kind === 'link' ? `[${p.text}]` : p.text)).join('') ?? null;
const says = (grew: unknown, seed = rose()) => { const all = [seed, story(grew)]; return read(grewSentence(W, all, S)); };
const open = (elements: Element[]) => { patchSlice('active', { worldId: 'w', meta: { id: W, name: 'W' } } as never); patchSlice('data', { elements, loading: false } as never); };

afterEach(() => { patchSlice('active', null); patchSlice('data', { elements: [], loading: false } as never); });

describe('the sentence', () => {
  it('a seed of this world: what grew comes first, and without a part only where from', () => {
    expect(says([{ at: ROSE, part: 'the one question she asks.' }])).toBe('The one question she asks grew from [Rose].');
    expect(says([{ at: ROSE }])).toBe('Grew from [Rose].');
  });
  it('any other: whose it is in brackets, somebody\u2019s own words after it, pressable with an address', () => {
    expect(says([{ what: 'an ink drawing of a face that never was', by: 'Victor Hugo', part: 'the mossy head, the dark mouth', at: 'https://example.org/face' }]))
      .toBe('The mossy head, the dark mouth grew from [an ink drawing of a face that never was] (Victor Hugo).');
    expect(says([{ what: 'something said at the table', by: 'Mara', words: 'Nobody has ever seen the miller sleep.' }]))
      .toBe('Grew from something said at the table (Mara): \u201cNobody has ever seen the miller sleep.\u201d');
    expect(says([{ what: 'a dream', words: 'the door was open', at: 'my notebook' }])).toBe('Grew from a dream: \u201cthe door was open.\u201d');
  });
  it('several, a sentence each', () => {
    expect(says([{ at: ROSE }, { what: 'a page of notes' }])).toBe('Grew from [Rose]. Grew from a page of notes.');
  });
  it('a long part is cut, so that the source stands', () => {
    expect(says([{ at: ROSE, part: 'x'.repeat(5000) }])).toBe(`X${'x'.repeat(79)}\u2026 grew from [Rose].`);
  });
  it('a seed in another world opens on the site, where a browser can', () => {
    const all = [story([{ what: 'a song', at: `ow://${N}/character/${R}` }])];
    expect(grewSentence(W, all, S)).toContainEqual({ kind: 'link', text: 'a song', href: `https://www.onlyworlds.com/w/${N}/character/${R}` });
  });
  it('words in quotation marks of their own are quoted once', () => {
    expect(says([{ what: 'a saying', words: '\u201cNobody sleeps.\u201d' }])).toBe('Grew from a saying: \u201cNobody sleeps.\u201d');
    expect(says([{ what: 'a saying', words: '"Yes," he said, "no."' }])).toBe('Grew from a saying: \u201c"Yes," he said, "no."\u201d'.replace('."\u201d', '.".\u201d'));
  });
  it('a stranger\u2019s text and a stranger\u2019s number of seeds are read in a moment', () => {
    const t = performance.now();
    expect(says([{ at: ROSE, part: `${'. '.repeat(200_000)}x` }])).toMatch(/^[. ]+\u2026 grew from \[Rose\]\.$/);
    expect(says(Array.from({ length: 20_000 }, (_, i) => ({ what: `seed ${i}` })))!.split('Grew from')).toHaveLength(11);
    expect(performance.now() - t).toBeLessThan(4000);
    // Read once; every draw after it takes what was read.
    const all = [story(Array.from({ length: 20_000 }, (_, i) => ({ what: `seed ${i}` })))];
    grewSentence(W, all, S);
    const again = performance.now();
    for (let i = 0; i < 50; i++) grewSentence(W, all, S);
    expect(performance.now() - again).toBeLessThan(200);
  });
  it('says nothing where there is nothing to read, and not that there is', () => {
    for (const grew of [undefined, null, 'Rose', [], [{}], [{ part: 'the door' }], [{ at: `ow://character/${N}` }], [{ at: R }]]) expect(says(grew)).toBeNull();
  });
  it('a hidden seed is read by whoever holds the world, as its page is', () => {
    expect(says([{ at: ROSE }], rose({ hidden: true }))).toBe('Grew from [Rose].');
  });
});

describe('the page', () => {
  it('draws it with the name as a press, nobody\u2019s text as markup, and an outside link that tells nothing', () => {
    open([rose({ name: '<b>Rose</b>' }), story([{ at: ROSE }, { what: '<img src=x>', at: 'https://example.org/' }])]);
    const line = buildGrewLine(story(null))!;
    expect(line.querySelector('b, img')).toBeNull();
    const [a, out] = [...line.querySelectorAll('a')];
    expect([a.textContent, a.getAttribute('href')]).toEqual(['<b>Rose</b>', `#/w/w/element/${R}`]);
    expect([out.textContent, out.getAttribute('href'), out.rel]).toEqual(['<img src=x>', 'https://example.org/', 'noopener noreferrer']);
    expect(buildGrewLine(rose())).toBeNull();
  });
  it('at the foot of the seed stands what grew from it', () => {
    const all = [rose(), story([{ at: ROSE }])];
    expect(grownFrom(W, all, R)).toEqual([S]);
    open(all);
    expect(renderReferencedBy(all[0])!.querySelector('.atlas-detail-refs-grown')!.textContent).toContain('The Berth Left Free');
    expect(renderReferencedBy(all[1])).toBeNull();
  });
  it('the raw value stands nowhere, and the key stays off a published page', () => {
    const e = story([{ at: `ow://character/${N}` }]);
    expect(profileFieldEntriesFor(e)).toEqual([]);
    expect(structuredFieldEntriesFor(e)).toEqual([]);
    expect(isProfileField('x_grew_from')).toBe(true);
  });
});

it('an address follows its element to a new id, and one into another world stays', () => {
  const far = `ow://${N}/character/${R}`;
  const { body } = rekeyBody(story([{ at: ROSE, part: 'the door' }, { what: 'a song', at: far }]), new Map([[R, N]]));
  expect((body as unknown as { x_grew_from: unknown }).x_grew_from).toEqual([{ at: `ow://character/${N}`, part: 'the door' }, { what: 'a song', at: far }]);
});
