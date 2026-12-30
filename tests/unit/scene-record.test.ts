/** The record of a scene two hands wrote (`src/core/scene-record.ts`, 1.152.1): one for a world and a scene, kept, following ids that move. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { dropRecordsOf, forgetRecordsForTests, isOwn, keepMine, putStory, remapRecords, sceneRecord, storeRecord, waitingIn, writeStoryOver } from '../../src/core/scene-record';
import { sameText } from '../../src/core/same-text';
import { MockFolderStore } from '../fixtures/mock-folder-store';

const [S, S2, M, M2] = ['a1', 'a2', 'b1', 'b2'].map(x => `0192a000-0000-7000-8000-0000000000${x}`);
const json = (id: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'elementChip', attrs: { id, type: 'character', label: 'Marit' } }] }] });
/** Kept, then read as after a reload. */
const reloaded = (w: string, id: string) => { forgetRecordsForTests(); return sceneRecord(w, id); };
afterEach(() => { vi.restoreAllMocks(); localStorage.clear(); forgetRecordsForTests(); });

describe('a scene\'s record', () => {
  it('is one for a world and a scene, and outlives the page with what my text was typed over', () => {
    const rec = sceneRecord('w', S);
    expect(sceneRecord('w', S)).toBe(rec);
    rec.stands = 'Before';
    keepMine(rec, { markdown: 'One', json: json(M) });
    keepMine(rec, { markdown: 'Two', json: json(M) });
    keepMine(sceneRecord('w2', S), { markdown: 'Other', json: json(M) });
    rec.given = ['Given'];
    storeRecord(rec);
    expect(reloaded('w', S)).toMatchObject({ mine: { markdown: 'Two', json: json(M) }, base: 'Before', given: ['Given'], theirs: null, stored: true });
    expect([sceneRecord('w2', S).mine!.markdown, sceneRecord('w', S2).mine]).toEqual(['Other', null]);
    expect([waitingIn('w'), waitingIn('w3')]).toEqual([[{ id: S, markdown: 'Two' }], []]);
  });

  it('goes with its world and touches no other; one that holds nothing leaves nothing behind', () => {
    for (const [w, id] of [['w', S], ['w', S2], ['w2', S]]) keepMine(sceneRecord(w, id), { markdown: 'x', json: json(M) });
    dropRecordsOf('w');
    expect([sceneRecord('w', S).mine, sceneRecord('w', S2).mine, sceneRecord('w2', S).mine !== null, localStorage.length]).toEqual([null, null, true, 1]);
    const rec = sceneRecord('w2', S);
    rec.mine = null;
    storeRecord(rec);
    expect(localStorage.length).toBe(0);
  });

  it('follows its scene and its links when ids move, one kept before this session too', () => {
    const rec = sceneRecord('w', S);
    keepMine(rec, { markdown: `[Marit](ow://character/${M}) came.`, json: json(M) });
    rec.given = [`[Marit](ow://character/${M}) went.`];
    storeRecord(rec);
    for (const seen of [true, false]) {
      if (!seen) forgetRecordsForTests();
      const [from, to] = seen ? [S, S2] : [S2, S];
      const [m, n] = seen ? [M, M2] : [M2, M];
      remapRecords('w', new Map([[from, to], [m, n]]));
      expect(localStorage.length).toBe(1);
      expect(reloaded('w', from).mine).toBeNull();
      expect(sceneRecord('w', to)).toMatchObject({ mine: { markdown: `[Marit](ow://character/${n}) came.`, json: json(n) }, given: [`[Marit](ow://character/${n}) went.`] });
    }
  });

  it('new ids take what was unlinked with them, in a text that waits and in the open one', () => {
    const rec = sceneRecord('w', S);
    keepMine(rec, { markdown: 'Mine', json: null, unlinked: [{ id: M, field: 'characters' }] });
    rec.unlinked = [{ id: M, field: 'characters' }];
    remapRecords('w', new Map([[M, M2]]));
    expect(rec.unlinked).toEqual([{ id: M2, field: 'characters' }]);
    expect(reloaded('w', S).mine).toMatchObject({ unlinked: [{ id: M2, field: 'characters' }] });
  });

  it('says whether the browser had room, and keeps the words alone where there is room for no more', () => {
    const real = Storage.prototype.setItem;
    let most = 0;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, k: string, v: string) { if (v.length > most) throw new DOMException('full', 'QuotaExceededError'); real.call(this, k, v); });
    const rec = sceneRecord('w', S);
    keepMine(rec, { markdown: 'One', json: json(M) });
    expect([rec.stored, localStorage.length]).toEqual([false, 0]);
    most = 120;
    keepMine(rec, { markdown: 'One', json: json(M) });
    expect([rec.stored, reloaded('w', S).mine]).toEqual([true, { markdown: 'One', json: null }]);
  });
});

describe('putStory', () => {
  it('writes over what the editor was drawn from or saved, and hands back any other, this session\'s own too', async () => {
    const folder = new MockFolderStore();
    await folder.open(null);
    await folder.createElementVerbatim('narrative' as never, { id: S, type: 'narrative', name: 'N', story: 'A' } as never);
    const story = async () => (await folder.getElement(S))!.story;
    const rec = sceneRecord('w', S);
    rec.stands = 'A';
    expect(await putStory(folder, rec, 'B', { story: 'B' })).toBeNull();
    expect([rec.stands, await putStory(folder, rec, 'C', { story: 'C' }, false), rec.stands]).toEqual(['B', null, 'B']);
    expect([(await putStory(folder, rec, 'D', { story: 'D' }))!.story, isOwn(rec, 'C')]).toEqual(['C', true]);
    await folder.updateElement(S, { story: 'Theirs' });
    expect([(await putStory(folder, rec, 'D', { story: 'D' }))!.story, await story(), rec.running, rec.handed]).toEqual(['Theirs', 'Theirs', 0, []]);
    await expect(putStory(folder, sceneRecord('w', S2), 'E', { story: 'E' })).rejects.toThrow();
    expect(sceneRecord('w', S2).running).toBe(0);
  });
});

describe('writeStoryOver', () => {
  it('writes over the text the new one was made from alone, and calls it mine only where that one was', async () => {
    const folder = new MockFolderStore();
    await folder.open(null);
    await folder.createElementVerbatim('narrative' as never, { id: S, type: 'narrative', name: 'N', story: 'A' } as never);
    const story = async () => (await folder.getElement(S))!.story;
    expect([await writeStoryOver(folder, 'w', S, 'Other', { story: 'x' }), await story()]).toEqual([false, 'A']);
    expect([await writeStoryOver(folder, 'w', S, 'A', { story: 'B' }), await story()]).toEqual([true, 'B']);
    const rec = sceneRecord('w', S);
    rec.stands = 'B';
    expect([await writeStoryOver(folder, 'w', S, 'B', { story: 'C' }), isOwn(rec, 'C')]).toEqual([true, true]);
    // Mine waits over B, the editor was drawn beside theirs since: a link in theirs is still theirs.
    keepMine(Object.assign(rec, { stands: 'B' }), { markdown: 'Mine', json: null });
    rec.stands = 'Theirs';
    await folder.updateElement(S, { story: 'Theirs' });
    expect([await writeStoryOver(folder, 'w', S, 'Theirs', { story: 'Theirs, linked' }), isOwn(rec, 'Theirs, linked')]).toEqual([true, false]);
    await expect(writeStoryOver(folder, 'w', S2, '', { story: 'x' })).rejects.toThrow();
  });
});

it('one text is one text whatever its line ends; a word, a space inside or a line more is another', () => {
  expect([sameText('a\r\nb\r\n', 'a\nb'), sameText(null, ''), sameText(undefined, '\n')]).toEqual([true, true, true]);
  expect([sameText('a b', 'a  b'), sameText('a\nb', 'a\n\nb'), sameText('a', null), sameText(' a', 'a')]).toEqual([false, false, false, false]);
});
