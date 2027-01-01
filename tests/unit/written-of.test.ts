/** Who has written of somebody before their page was made (`core/written-of.ts`): whom it finds, and whom it must not. */
import { describe, expect, it } from 'vitest';
import type { Element } from '../../src/core/types';
import { isProposed, PROPOSED_MARK } from '../../src/core/review-mark';
import { writtenOf, WRITTEN_WORDS } from '../../src/core/written-of';

const nobody = (): boolean => false;
let n = 0;
const el = (type: string, name: string, more: object = {}): Element =>
  ({ id: `0192a000-0000-7000-8000-${String(++n).padStart(12, '0')}`, type, name, local_updated_at: `2027-01-01T10:${String(n % 60).padStart(2, '0')}:00Z`, ...more }) as unknown as Element;
/** What is said of `name`, by whoever holds `text`. */
const said = (name: string, text: string, more: object = {}): string | null => {
  const them = el('character', name, more);
  const w = writtenOf(them, [them, el('character', 'Marit Oske', { description: text })], nobody)[0];
  if (w) expect(w.words.slice(w.name.start, w.name.end).length).toBeGreaterThan(2);
  return w?.words ?? null;
};

describe('the sentence a name stands in', () => {
  it('is said whole, with where the name is', () => {
    const bram = el('character', 'Bram Tolley'), marit = el('character', 'Marit Oske', { description: 'She runs the ferry. Will not carry Bram Tolley. Nobody asks.' });
    expect(writtenOf(bram, [bram, marit], nobody)).toEqual([{ id: marit.id, words: 'Will not carry Bram Tolley.', name: { start: 15, end: 26 } }]);
  });

  it('is found in any case for a name of several words, and where it begins the sentence', () => {
    expect(said('Bram Tolley', 'Nobody likes bram tolley here.')).toBe('Nobody likes bram tolley here.');
    expect(said('Bram Tolley', 'Bram Tolley came back.')).toBe('Bram Tolley came back.');
  });

  it('reads its marks and links away', () => {
    const ferry = '0192a000-0000-7000-8000-0000000000ff';
    expect(said('Bram Tolley', `She **never** takes *Bram Tolley* on [the ferry](ow://location/${ferry}).`)).toBe('She never takes Bram Tolley on the ferry.');
  });

  it('is cut on both sides where it is long, the name always in it', () => {
    const long = `${'The river was high and the ropes were wet, '.repeat(20)}and Bram Tolley stood there, ${'and it rained, '.repeat(40)}`;
    const words = said('Bram Tolley', long)!;
    expect(words.length).toBeLessThanOrEqual(WRITTEN_WORDS);
    expect(words).toMatch(/^….*Bram Tolley.*…$/);
  });

  it('comes from any text somebody writes in, and from a story', () => {
    const bram = el('character', 'Bram Tolley');
    const by = [el('character', 'Marit', { motivations: 'To be rid of Bram Tolley.' }), el('narrative', 'The ferry', { story: 'In the night Bram Tolley came.' }), el('location', 'The inn', { description: 'Bram Tolley sleeps here.' })];
    expect(writtenOf(bram, [bram, ...by], nobody).map(w => w.id)).toEqual(by.map(e => e.id).reverse());
  });
});

describe('a name of one word', () => {
  // Each used as a word and as a name: only the name is shown.
  for (const [name, word, them] of [
    ['Rose', 'She planted a rose.', 'She planted it for Rose.'],
    ['Will', 'He will not come.', 'He asked Will twice.'],
    ['May', 'It may rain.', 'Nobody had told May.'],
    ['Hope', 'There is no hope.', 'They sent for Hope.'],
    ['Mark', 'It left a mark.', 'It was Mark again.'],
    ['Grace', 'A day of grace.', 'He danced with Grace.'],
    ['Hunter', 'A hunter came by.', 'The boat is called Hunter.'],
  ]) it(`${name} is no ${word}`, () => {
    expect(said(name, word)).toBeNull();
    expect(said(name, them)).toBe(them);
    expect(said(name, `${word} ${them}`)).toBe(them);
  });

  it('is not taken where it merely begins a sentence, a line, a point or what somebody says', () => {
    for (const text of ['Will you come?', 'No. Will you come?', 'So it is:\nWill you come?', '- Will you come?', '2. Will you come?', 'He said: “Will you come?”', "'Will you come?'", '**Will** you come?', '> Will you come?']) {
      expect(said('Will', text), text).toBeNull();
    }
    expect(said('Will', 'Will you come? I asked Will.')).toBe('I asked Will.');
  });

  it('is the one shown, and not the word spelled the same beside it', () => {
    const shown = (name: string, text: string): string => {
      const them = el('character', name), w = writtenOf(them, [them, el('character', 'Marit', { description: text })], nobody)[0];
      return `${w.words.slice(0, w.name.start)}[${w.words.slice(w.name.start, w.name.end)}]${w.words.slice(w.name.end)}`;
    };
    expect(shown('Will', 'I will ask Will.')).toBe('I will ask [Will].');
    expect(shown('Will', 'Will you ask Will?')).toBe('Will you ask [Will]?');
    const far = shown('Rose', `He cut a rose ${'and another one '.repeat(10)}to give it to Rose.`);
    expect(far).toMatch(/^….*to give it to \[Rose\]\.$/);
  });

  it('stands behind a title, an initial or an elision', () => {
    for (const [name, text] of [['Moreau', 'They sent for Dr. Moreau.'], ['Moreau', 'Dr. Moreau came.'], ['Mary', 'She prays to St. Mary.'], ['Tolley', 'Signed by J. Tolley.'], ['Anna', "La casa d'Anna."], ['Anna', 'La casa d’Anna.']]) {
      expect(said(name, text), text).toContain(name);
    }
  });

  it('is not taken behind a dash that begins a line, a bracket, a turned mark or a bar', () => {
    for (const text of ['— Will you come?', '– Will you come?', 'So (Will it rain?)', '[Will it rain?]', '¿Will it rain?', '| Will it rain |']) expect(said('Will', text), text).toBeNull();
    expect(said('Will', 'The wind — Will felt it — had turned.')).not.toBeNull();
  });

  it('with no capital in it is not looked for; in a script without capitals the word counts', () => {
    expect(said('moss', 'There is moss on the wall.')).toBeNull();
    expect(said('محمد', 'رأيت محمد في السوق.')).toBe('رأيت محمد في السوق.');
    expect(said('ნინო', 'დილით ნინო მოვიდა.')).toBe('დილით ნინო მოვიდა.');
  });

  it('inside a longer name somebody else bears is theirs', () => {
    const bram = el('character', 'Bram'), tolley = el('character', 'Bram Tolley'), marit = el('character', 'Marit', { description: 'She fears Bram Tolley.' });
    expect(writtenOf(bram, [bram, tolley, marit], nobody)).toEqual([]);
    expect(writtenOf(tolley, [bram, tolley, marit], nobody)).toHaveLength(1);
  });
});

describe('who says nothing', () => {
  const bram = el('character', 'Bram Tolley');
  const text = { description: 'Will not carry Bram Tolley.' };
  const lines = (...others: Element[]): string[] => writtenOf(bram, [bram, ...others], nobody).map(w => w.id);

  it('a link in the text says it already', () => expect(lines(el('character', 'Marit', { description: `Will not carry [Bram Tolley](ow://character/${bram.id}).` }))).toEqual([]));

  it('nor whoever is linked with them: a field either way, or a Relation', () => {
    const inn = el('location', 'The inn', text);
    const at = el('character', 'Bram Tolley', { location: inn.id });
    expect(writtenOf(at, [at, inn], nobody)).toEqual([]);
    const marit = el('character', 'Marit', text);
    expect(lines(marit)).toHaveLength(1);
    expect(lines(marit, el('relation', 'Marit and Bram', { actor: marit.id, characters: [bram.id] }))).toEqual([]);
  });

  it('but the area drawn for a Location bears its name with it, and a proposal nobody has taken takes none away', () => {
    const area = el('zone', 'Crow Wood'), wood = el('location', 'Crow Wood', { zone: area.id });
    const odo = el('character', 'Odo', { description: 'Sleeps in Crow Wood.' });
    expect(writtenOf(wood, [wood, area, odo], nobody).map(w => w.id)).toEqual([odo.id]);
    const again = el('character', 'Bram Tolley', { [PROPOSED_MARK]: { by: 'somebody', at: '2027-01-01' } });
    expect(lines(again, el('character', 'Marit', text))).toHaveLength(1);
  });

  it('nor one of two who bear the name', () => expect(lines(el('character', 'Bram Tolley'), el('character', 'Marit', text))).toEqual([]));

  it('nor a proposal nobody has taken, a message, a Map or an area', () => {
    const proposed = el('character', 'Proposed', { ...text, [PROPOSED_MARK]: { by: 'somebody', at: '2027-01-01' } });
    expect(isProposed(proposed)).toBe(true);
    expect(lines(proposed, el('map', 'The map', text), el('zone', 'The wood', text), el('narrative', 'A word', { supertype: 'Message', story: text.description }))).toEqual([]);
  });

  it('nor anything kept in this browser alone', () => {
    const marit = el('character', 'Marit', text);
    expect(writtenOf(bram, [bram, marit], id => id === marit.id)).toEqual([]);
  });
});

it('is quick on a large world, a text with no full stop, and one of a word a line', () => {
  const bram = el('character', 'Bram Tolley');
  const big = Array.from({ length: 3000 }, (_, i) => el('location', `Hamlet ${i}`, { description: `A hamlet of ${i} houses on the river.` }));
  const flat = el('character', 'Flat', { description: `${'word '.repeat(8000)}Bram Tolley ${'word '.repeat(8000)}` });
  const lines = el('character', 'Lines', { description: `${'word\n'.repeat(8000)}Bram Tolley` });
  const empty = Array.from({ length: 3000 }, (_, i) => el('narrative', `Chapter ${i}`, { description: 'Not written yet.' }));
  const all = [bram, flat, lines, ...big, ...empty], from = performance.now();
  const got = writtenOf(bram, all, nobody);
  expect(got).toHaveLength(2);
  for (const w of got) expect(w.words.length).toBeLessThanOrEqual(WRITTEN_WORDS);
  expect(performance.now() - from).toBeLessThan(1500);
});
