/** The text that waits beside its scene (`src/core/waiting-text.ts`, 1.152.1): kept by world and scene, following ids that move. */
import { afterEach, describe, expect, it } from 'vitest';
import { dropWaitingWithout, keepWaiting, remapWaiting, waitingFor } from '../../src/core/waiting-text';
import { sameText } from '../../src/core/same-text';

const [S, S2, M, M2] = ['a1', 'a2', 'b1', 'b2'].map(x => `0192a000-0000-7000-8000-0000000000${x}`);
const json = (id: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'elementChip', attrs: { id, type: 'character', label: 'Marit' } }] }] });
afterEach(() => localStorage.clear());

describe('a text that waits', () => {
  it('is one for a world and a scene', () => {
    keepWaiting('w', S, { markdown: 'One', json: json(M) });
    keepWaiting('w', S, { markdown: 'Two', json: json(M) });
    keepWaiting('w2', S, { markdown: 'Other', json: json(M) });
    expect([waitingFor('w', S)!.markdown, waitingFor('w2', S)!.markdown, waitingFor('w', S2)]).toEqual(['Two', 'Other', null]);
    expect(Date.parse(waitingFor('w', S)!.at)).toBeGreaterThan(0);
  });

  it('goes with the scenes that are gone, and with its world, and touches no other', () => {
    for (const [w, id] of [['w', S], ['w', S2], ['w2', S]]) keepWaiting(w, id, { markdown: 'x', json: json(M) });
    dropWaitingWithout('w', new Set([S2]));
    expect([waitingFor('w', S), waitingFor('w', S2) !== null, waitingFor('w2', S) !== null]).toEqual([null, true, true]);
    dropWaitingWithout('w', null);
    expect([waitingFor('w', S2), waitingFor('w2', S) !== null]).toEqual([null, true]);
  });

  it('follows its scene and its links when ids move', () => {
    keepWaiting('w', S, { markdown: `[Marit](ow://character/${M}) came.`, json: json(M) });
    remapWaiting('w', new Map([[S, S2], [M, M2]]));
    expect(waitingFor('w', S)).toBeNull();
    expect(waitingFor('w', S2)).toMatchObject({ markdown: `[Marit](ow://character/${M2}) came.`, json: json(M2) });
  });
});

it('one text is one text whatever its line ends; a word, a space inside or a line more is another', () => {
  expect([sameText('a\r\nb\r\n', 'a\nb'), sameText(null, ''), sameText(undefined, '\n')]).toEqual([true, true, true]);
  expect([sameText('a b', 'a  b'), sameText('a\nb', 'a\n\nb'), sameText('a', null), sameText(' a', 'a')]).toEqual([false, false, false, false]);
});
