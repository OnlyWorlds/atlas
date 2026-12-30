/** The words for who somebody is to another (`core/tie-word.ts`): how one is kept, what it is looked up by, and what it is known for. */
import { describe, expect, it } from 'vitest';
import { isSentence, kinShapeOf, leadsOnItself, lookUp, meansKin, tidyWord, trueBothWays, withoutArticle } from '../../src/core/tie-word';

describe('how a typed word is kept', () => {
  it.each([
    ['brother', 'brother'], ['  half\n brother ', 'half brother'], ['the brother', 'the brother'], ['BROTHER', 'BROTHER'],
    ['mother of', 'mother'], ['Brother of', 'Brother'], ['brother,', 'brother'], ['brother.', 'brother'], ['mother of …', 'mother'], ['rival!?', 'rival'],
    ['keeper of the scale', 'keeper of the scale'], ['Debtor, of sorts', 'Debtor, of sorts'], ['in debt to', 'in debt to'], ['stand-in', 'stand-in'],
    // These say nothing without their "of".
    ['jealous of', 'jealous of'], ['in front of', 'in front of'], ['very proud of', 'very proud of'],
    // And so does anything longer that isn't a word for kin.
    ['never heard of', 'never heard of'], ['someone she has never heard of', 'someone she has never heard of'], ['the one person on the quay she has never heard of', 'the one person on the quay she has never heard of'],
    ['keeper of', 'keeper'], ['the brother of', 'the brother'], ['half sister of', 'half sister'], ['my mother of', 'my mother'],
    ['of', 'of'], ['...', ''], ['   ', ''],
  ])('"%s" as "%s"', (typed, kept) => { expect(tidyWord(typed)).toBe(kept); });
});

describe('what it is looked up by', () => {
  it.each([
    ['The Brother', 'brother'], ['her brother', 'brother'], ['my mother', 'mother'], ['best friends', 'best friend'], ['friends with', 'friend'],
    ['enemies', 'enemy'], ['allies with', 'ally'], ['half brothers', 'half-brother'], ['wives', 'wife'], ['children', 'child'], ['mother of,', 'mother'],
    ['boss', 'boss'], ['there', 'there'], ['an', 'an'],
  ])('"%s" by "%s"', (word, by) => { expect(lookUp(word)).toBe(by); });

  it('with somebody, a parent or a child is no kin of theirs, and as true of the one as of the other', () => {
    for (const w of ['parent with', 'parents with', 'child with', 'Children with']) expect([kinShapeOf(w), meansKin(w), trueBothWays(w)], w).toEqual([null, false, true]);
    expect([kinShapeOf('mother to'), kinShapeOf('parent of')]).toEqual(['child', 'child']);
  });

  it('kin, the family tree\'s shapes, and words true both ways', () => {
    for (const w of ['the brother', 'Twins', 'half sister', 'her cousins']) expect(meansKin(w), w).toBe(true);
    for (const w of ['brother in arms', 'godmother', 'constructor']) expect(meansKin(w), w).toBe(false);
    expect(['my mother', 'the son', 'wives', 'godfather'].map(kinShapeOf)).toEqual(['child', 'parent', 'marriage', null]);
    for (const w of ['friends', 'best friends', 'friends with', 'old enemies', 'the neighbour', 'Twin']) expect(trueBothWays(w), w).toBe(true);
    for (const w of ['debtor', 'brother', 'befriended', 'friend of the house']) expect(trueBothWays(w), w).toBe(false);
  });
});

it('a sentence is long, or has a comma or a stop in it, and is never true both ways', () => {
  for (const w of ['Debtor, of sorts', 'drowned; his brother steered', 'x'.repeat(31), 'the man who once betrayed his best friend']) expect([isSentence(w), trueBothWays(w)], w).toEqual([true, false]);
  for (const w of ['customer he never saw', 'the one who knows', 'somebody she owes', 'never friends']) expect(isSentence(w), w).toBe(true);
  for (const w of ['never heard of', 'the one who knows about', 'shepherd', 'nevermore', 'the heir', 'keeper of the scale', 'half-brother', '🗝'.repeat(30), 'x'.repeat(30)]) expect(isSentence(w), w).toBe(false);
});

it('leads on by itself only by a whole last word; loses an article only where a word is left', () => {
  expect(['in debt to', 'looked up to', 'jealous of', 'proof', 'stand-in'].map(leadsOnItself)).toEqual([true, true, true, false, false]);
  expect(['the brother', 'a rival', 'theorist', 'the'].map(withoutArticle)).toEqual(['brother', 'rival', 'theorist', 'the']);
});
