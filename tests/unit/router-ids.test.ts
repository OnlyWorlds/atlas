/**
 * An id in the address stays one segment (conv. 201): a folder written by another tool can hold an element
 * whose id has `/`, `?`, `#` or `%` in it ("../x"), and every room's address must carry it whole, or the element
 * opens as "not in this world". A canonical id's address is unchanged by the encoding.
 */
import { describe, it, expect } from 'vitest';
import {
  parseHash, elementHash, mapHash, timelineHash, writingHash, knowledgeHash, knowledgeKnowerHash, shareHash, worldHash,
  roomHash, elementsHash,
} from '../../src/core/router';
import { writingHashForNarrative } from '../../src/middle/writing-helpers';

const W = '0f0f0f0f-0000-4000-8000-00000000a1a1';
// Half a surrogate pair (an id 1.125.52 keeps in its file) and a literal "%u" must round-trip too.
const ODD = ['../x', 'a/b', 'x/../y', 'a?b', 'x#y', '50%', 'abc%2Fdef', 'é1', '😀 1', 'abc\uD800', '\uDC00x', 'a\uD800/b', 'a%u0041', 'my/world'];

describe('an id in the address stays one segment', () => {
  for (const id of ODD) {
    it(`carries ${JSON.stringify(id)} whole through every room`, () => {
      expect(parseHash(elementHash(W, id))).toEqual({ worldId: W, mode: 'element', elementId: id });
      expect(parseHash(mapHash(W, id))).toMatchObject({ worldId: W, mode: 'map', mapId: id });
      expect(parseHash(mapHash(W, 'm1', id))).toMatchObject({ worldId: W, mode: 'map', mapId: 'm1', elementId: id });
      expect(parseHash(timelineHash(W, id))).toEqual({ worldId: W, mode: 'timeline', elementId: id });
      expect(parseHash(writingHash(W, id))).toMatchObject({ worldId: W, mode: 'writing', narrativeId: id });
      expect(parseHash(writingHashForNarrative(W, id))).toMatchObject({ worldId: W, mode: 'writing', narrativeId: id });
      expect(parseHash(knowledgeHash(W, id))).toMatchObject({ worldId: W, mode: 'knowledge', knowledgeId: id });
      expect(parseHash(knowledgeKnowerHash(W, id))).toMatchObject({ worldId: W, mode: 'knowledge', knowerId: id });
      expect(parseHash(shareHash(W, id))).toMatchObject({ worldId: W, mode: 'share', pageId: id });
      expect(parseHash(worldHash(id))).toMatchObject({ worldId: id, mode: 'home' });
    });
  }

  it('a room by its word keeps an odd world id whole', () => {
    expect(parseHash(roomHash('my/world', 'elements'))).toMatchObject({ worldId: 'my/world', mode: 'elements' });
    expect(roomHash('my/world', 'elements')).toBe(elementsHash('my/world'));
  });

  it('leaves a canonical id as it was written', () => {
    const id = '019a18aa-1234-7abc-8def-0123456789ab';
    expect(elementHash(W, id)).toBe(`#/w/${W}/element/${id}`);
    expect(mapHash(W, id, id)).toBe(`#/w/${W}/map/${id}/element/${id}`);
  });

  it('reads a segment that is not valid percent-encoding as written', () => {
    expect(parseHash(`#/w/${W}/element/100%`)).toEqual({ worldId: W, mode: 'element', elementId: '100%' });
  });
});
