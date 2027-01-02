/** A name inside one of Atlas's own sentences (`src/core/bidi.ts`): one full stop at its end goes, the name itself never changes. */
import { describe, expect, it } from 'vitest';
import { inText } from '../../src/core/bidi';
import { cardCopy, storyLines } from '../../src/core/strand-journey';
import type { OwStrand } from '../../src/core/strand';
import { promiseFor, sentenceFor } from '../../src/ui/home-grid-place';
import { belongQuestion, nameAlone, nameIn, tieLine, tieWords } from '../../src/core/strand-ties';

describe('inText', () => {
  it.each([
    ['A lantern-keeper watching the drowned causeway.', 'A lantern-keeper watching the drowned causeway'],
    ['She is mad. ', 'She is mad'],
    ['Sammy Davis Jr.', 'Sammy Davis Jr'],
    ['灯台守。', '灯台守'],
    ['  .', '  .'],
    ['वह घर में है।', 'वह घर में है'],
    ['شهر۔', '\u2068شهر\u2069'],
  ])('%s', (name, said) => expect(inText(name)).toBe(said));
  it.each(['Mara', 'J.R.', 'Simon P.', 'Jean-J.', 'Simon E\u0301.', 'And then...', 'And then…', 'Who is it?', 'Run!', '.', 'X.', 'St. Ives', 'No. 5'])('%s stays', name => expect(inText(name)).toBe(name));
});

it('no sentence of a strand ends twice, or in its middle', () => {
  const keeper = { id: 'k', type: 'character', name: 'A keeper on the causeway.' };
  const quay = { id: 'q', type: 'location', name: 'The quay, at night.' };
  const names = { character: { start: nameIn(keeper, true), mid: nameIn(keeper) }, location: { start: nameIn(quay, true), mid: nameIn(quay) } };
  const s = { narrative: { id: 'n', type: 'narrative', name: 'It rained.' }, event: { id: 'e', type: 'event', name: 'The dam broke.' }, character: keeper, location: quay, now: quay } as unknown as OwStrand;
  const lines = [
    belongQuestion(names.character.mid), tieLine('founded', names), tieWords('here', 'location', names),
    cardCopy('event', s).title, cardCopy('location', s).title, cardCopy('now', s).title, cardCopy('now', s).what!,
    ...storyLines(s).map(l => l.map(p => ('text' in p ? p.text : p.name)).join('')),
  ];
  for (const line of lines) expect(line).not.toMatch(/\.\.|\.\?|\. [a-z]|\.,/);
  const at = { single: true, field: 'location' } as never;
  expect([sentenceFor(at, keeper as never, quay as never), promiseFor(at, keeper as never, quay as never)]).toEqual(['A keeper on the causeway is in The quay, at night', 'A keeper on the causeway will be in The quay, at night']);
  expect(nameAlone(keeper)).toBe('A keeper on the causeway.');
  expect(tieWords('here', 'location', names)).toBe('A keeper on the causeway is here now');
});
