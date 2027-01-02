/**
 * A picture that lies in the world's folder, on the real folder store (`src/core/own-picture.ts`): what lands over its
 * path, and that the path goes where its file goes when elements are given new ids.
 */
import { describe, it, expect } from 'vitest';
import { FakeDirHandle } from '../fixtures/fake-fs';
import { FakeOwApiClient } from '../fixtures/fake-ow-client';
import { FsFolderStore } from '../../src/store/folder-store-fs';
import { startRekey, recoverRekey, rollbackRekey, repairRekeyedLinks } from '../../src/store/rekey';
import type { FolderStore } from '../../src/store/folder-store';
import { mergeLocalIntoApi } from '../../src/sync/make-online';
import { pictureKeptOf } from '../../src/core/own-picture';

const O = '00000000-0000-4000-8000-0000000000a1';
const N = '00000000-0000-4000-8000-0000000000b1';
const ODA = '00000000-0000-4000-8000-0000000000c1';
const WREN = '00000000-0000-4000-8000-0000000000c2';
const A = 'https://example.com/a.png';
const AT = '2026-05-01T00:00:00+00:00';

const j = (v: unknown) => JSON.stringify(v, null, 2) + '\n';
const file = (id: string, name: string, image_url: string) => [`elements/character/${name.toLowerCase()}--${id.slice(-8)}.json`, j({ id, type: 'character', name, image_url, local_updated_at: '2026-01-01T00:00:00.000Z' })] as const;

/** Mara's picture in her own folder, which Oda and the world name too; Wren's lies loose. */
function shore(): FakeDirHandle {
  const root = new FakeDirHandle('w');
  root.put('world.json', j({ id: 'w1', name: 'Shore', image_url: `media/${O}/mara.png` }));
  root.put(...file(O, 'Mara', `media/${O}/mara.png`));
  root.put(...file(ODA, 'Oda', `media/${O}/old/oda é.png`));
  root.put(...file(WREN, 'Wren', 'media/wren.png'));
  root.put(`media/${O}/mara.png`, 'MARA');
  root.put(`media/${O}/old/oda é.png`, 'ODA');
  root.put('media/wren.png', 'WREN');
  return root;
}
async function open(root: FakeDirHandle): Promise<FsFolderStore> {
  const s = new FsFolderStore({ tabId: 'test', disableHeartbeat: true, forceTakeLock: true });
  await s.open(root as unknown as FileSystemDirectoryHandle);
  return s;
}
const pictureOf = async (s: FolderStore, id: string) => (await s.getElement(id))?.image_url;
const worldPicture = async (s: FolderStore) => ((await s.readWorldMeta()) as { image_url?: string }).image_url;

/** A store that stops at a call, as a tab closed there. */
const closedAt = (s: FolderStore, method: string): FolderStore => new Proxy(s, {
  get: (t, prop) => {
    const v = Reflect.get(t, prop) as unknown;
    return prop === method ? () => { throw new Error('closed'); } : typeof v === 'function' ? v.bind(t) : v;
  },
});

/** Everything names a file that is there. */
async function allThere(root: FakeDirHandle, s: FolderStore): Promise<void> {
  for (const p of [await pictureOf(s, ODA), await pictureOf(s, WREN), await worldPicture(s)]) expect(root.get(p!), p).toBeTruthy();
}

describe('new ids', () => {
  it('every path into the folder that moved follows it: her own, another element\'s, the world\'s; a loose file\'s stays', async () => {
    const root = shore();
    const s = await open(root);
    await startRekey(s, { worldId: 'w1', ids: [O], mintId: () => N });
    await s.awaitTidies();
    expect(await pictureOf(s, N)).toBe(`media/${N}/mara.png`);
    expect(await pictureOf(s, ODA)).toBe(`media/${N}/old/oda é.png`);
    expect(await worldPicture(s)).toBe(`media/${N}/mara.png`);
    expect(await pictureOf(s, WREN)).toBe('media/wren.png');
    expect(root.list().filter(p => p.startsWith(`media/${O}/`))).toEqual([]);
    expect(root.get(`media/${N}/mara.png`)).toBe('MARA');
    await allThere(root, s);
    await s.close();
  });

  it.each(['readCharts', 'readWorldPrefs', 'deleteElement', 'removeMediaDir'])('stopped at %s and finished later, it ends the same', async (method) => {
    const root = shore();
    const s = await open(root);
    await expect(startRekey(closedAt(s, method), { worldId: 'w1', ids: [O], mintId: () => N })).rejects.toThrow('closed');
    await recoverRekey(s);
    await s.awaitTidies();
    expect(await pictureOf(s, N)).toBe(`media/${N}/mara.png`);
    expect(await worldPicture(s)).toBe(`media/${N}/mara.png`);
    await allThere(root, s);
    await s.close();
  });

  it('undone, every path is as it was, and its file is there', async () => {
    const root = shore();
    const s = await open(root);
    await expect(startRekey(closedAt(s, 'deleteElement'), { worldId: 'w1', ids: [O], mintId: () => N })).rejects.toThrow('closed');
    expect(await worldPicture(s)).toBe(`media/${N}/mara.png`);
    await rollbackRekey(s);
    await s.awaitTidies();
    expect(await pictureOf(s, O)).toBe(`media/${O}/mara.png`);
    expect(await pictureOf(s, ODA)).toBe(`media/${O}/old/oda é.png`);
    expect(await worldPicture(s)).toBe(`media/${O}/mara.png`);
    expect(root.list().filter(p => p.startsWith(`media/${N}/`))).toEqual([]);
    await allThere(root, s);
    await s.close();
  });

  it('a file that could not be read then follows once it can', async () => {
    const root = shore();
    const s = await open(root);
    await s.listElements();
    const [oda, text] = file(ODA, 'Oda', `media/${O}/old/oda é.png`);
    root.put(oda, '<<<<<<< a conflict');
    const r = await startRekey(s, { worldId: 'w1', ids: [O], mintId: () => N });
    expect(r.unrewritten).toEqual([ODA]);
    root.put(oda, text);
    await s.close();
    const again = await open(root);
    await again.listElements();
    expect(await repairRekeyedLinks(again)).toEqual([ODA]);
    await allThere(root, again);
    await again.close();
  });

  it('linking with an online world that holds her by name: the path goes with her file to her id there', async () => {
    const root = shore();
    const s = await open(root);
    const client = new FakeOwApiClient();
    await client.createElement('character', { id: N, name: 'Mara' });
    const r = await mergeLocalIntoApi(s, client, 'b');
    await s.awaitTidies();
    expect(r.failures).toEqual([]);
    expect(await pictureOf(s, N)).toBe(`media/${N}/mara.png`);
    expect(client.calls.some(c => 'body' in c && 'image_url' in (c.body as object))).toBe(false);
    await allThere(root, s);
    await s.close();
  });
});

describe('what lands on disk', () => {
  it('a record without a picture, or with a path, leaves the path; an address lands', async () => {
    const root = shore();
    const s = await open(root);
    await s.applyServerRecord('character', { id: WREN, name: 'Wren', birthday: 1 }, AT);
    expect(await pictureOf(s, WREN)).toBe('media/wren.png');
    for (const image_url of ['', null, 'media/other.png']) {
      await s.applyServerRecord('character', { id: WREN, name: 'Wren', image_url }, AT);
      expect(await pictureOf(s, WREN)).toBe('media/wren.png');
    }
    await s.applyServerRecord('character', { id: WREN, name: 'Wren', image_url: A }, AT);
    const path = root.list().find(p => p.includes('wren--'))!;
    expect(JSON.parse(root.get(path)!)).toMatchObject({ image_url: A, server_updated_at: AT });
    await s.close();
  });

  it('a path that is served lands nowhere, and a stub keeps none of this copy\'s', async () => {
    const s = await open(shore());
    const made = await s.applyServerRecord('character', { id: N, name: 'Ilse', image_url: 'media/ilse.png' }, AT);
    expect(made.image_url).toBe('');
    await s.applyServerRecord('character', { id: WREN, name: 'Wren', image_url: '', known_of: true }, AT);
    expect(await pictureOf(s, WREN)).toBe('');
    await s.close();
  });

  it('the address in the answer to a write lands with its stamp, over a path alone', async () => {
    const s = await open(shore());
    const at = (await s.getElement(WREN))!.local_updated_at;
    await s.stampServerUpdatedAt(WREN, 'character', AT, at, pictureKeptOf({ image_url: A }));
    expect(await pictureOf(s, WREN)).toBe(A);
    await s.stampServerUpdatedAt(WREN, 'character', AT, at, pictureKeptOf({ image_url: 'https://example.com/b.png' }));
    expect(await pictureOf(s, WREN)).toBe(A);
    await s.close();
  });
});
