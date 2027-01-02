/**
 * No request to onlyworlds.com holds a path of the folder as a picture (`src/core/own-picture.ts`).
 *
 * Every road that sends runs here through the real clients over a `fetch` that fails on any body in which an
 * `image_url`, at any depth, begins with `media/`; behind it stands the fake server. A road that is added later
 * joins this file.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mswServer } from '../setup';
import { statefulV2Handlers } from '../msw-handlers';
import { statefulSharingHandlers } from '../msw-sharing-handlers';
import { MockFolderStore } from '../fixtures/mock-folder-store';
import { MonotonicClock } from '../fixtures/monotonic-clock';
import { OwV2ClientAdapter } from '../../src/sync/ow-v2-client-adapter';
import { SharingClient } from '../../src/sync/sharing-client';
import { SyncEngine } from '../../src/sync/sync-engine';
import { mergeLocalIntoApi } from '../../src/sync/make-online';
import { startRekey } from '../../src/store/rekey';
import { buildPagePayload } from '../../src/core/share-payload';
import type { Element } from '../../src/core/types';

const V2 = 'https://test-ow.local/api/v2';
const SHARING = 'https://test-ow.local/api/sharing';
const MARA = '00000000-0000-4000-8000-00000000a001';
const ODA = '00000000-0000-4000-8000-00000000a002';
const A = 'https://example.com/a.png';
const path = (name: string) => `media/${name}.png`;

/** Where in a body a picture is a path, or null. */
function pathIn(body: unknown, at = ''): string | null {
  if (!body || typeof body !== 'object') return null;
  for (const [k, v] of Object.entries(body)) {
    if (k === 'image_url' && typeof v === 'string' && v.startsWith('media/')) return `${at}.${k}`;
    const inside = pathIn(v, `${at}.${k}`);
    if (inside) return inside;
  }
  return null;
}

let folder: MockFolderStore;
let server: ReturnType<typeof statefulV2Handlers>;
let sharing: ReturnType<typeof statefulSharingHandlers>;
/** What went up, by method and route, and what was wrong with it. */
let sent: Array<{ road: string; body: Record<string, unknown> }>;
let wrong: string[];
let plainFetch: typeof fetch;

beforeEach(async () => {
  const clock = new MonotonicClock('2026-01-01T00:00:00.000Z');
  folder = new MockFolderStore();
  folder.setClock(clock.next);
  await folder.open(null);
  server = statefulV2Handlers({ baseUrl: V2, clock: clock.next });
  sharing = statefulSharingHandlers(SHARING);
  mswServer.use(...server.handlers, ...sharing.handlers);
  sent = [];
  wrong = [];
  plainFetch = globalThis.fetch;
  const through = plainFetch.bind(globalThis);
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (typeof init?.body === 'string') {
      const road = `${init.method} ${String(input).replace(V2, '').replace(SHARING, '/sharing')}`;
      const body = JSON.parse(init.body) as Record<string, unknown>;
      sent.push({ road, body });
      const at = pathIn(body);
      if (at) { wrong.push(`${road} ${at}`); throw new TypeError(`a path of the folder in a body: ${road} ${at}`); }
    }
    return through(input, init);
  }) as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = plainFetch;
  expect(wrong).toEqual([]);
});

const adapter = () => new OwV2ClientAdapter({ apiKey: 'test-key', apiPin: '1234', baseUrl: V2 });
const engineOf = (policy?: 'local-wins' | 'pause-and-review') => new SyncEngine({ folder, client: adapter(), policy });
const make = (id: string, name: string, more: object = {}) => folder.createElement('character', { id, name, image_url: path(name.toLowerCase()), ...more } as Partial<Element>);
const online = (id = MARA) => server.state.get('character')!.get(id)!;
const roads = () => sent.map(s => s.road.replace(/[0-9a-f-]{36}/g, '<id>'));
const clean = (r: { failures: unknown[] }) => expect(r.failures).toEqual([]);

it('the guard itself: a body with a path, however deep, is refused', async () => {
  await expect(fetch(`${V2}/x`, { method: 'POST', body: JSON.stringify({ items: [{ element: { image_url: path('mara') } }] }) })).rejects.toThrow('a path of the folder');
  expect(wrong).toEqual(['POST /x .items.0.element.image_url']);
  wrong = [];
  expect(pathIn({ description: 'media/ is where they are', image_url: A })).toBeNull();
});

describe('elements', () => {
  it('one new element, then an update of it', async () => {
    await make(MARA, 'Mara');
    const engine = engineOf();
    clean(await engine.pushOnce());
    await folder.updateElement(MARA, { description: 'Keeps the lamp' });
    clean(await engine.pushOnce());
    expect(roads()).toEqual(['POST /character', 'PATCH /character/<id>']);
    expect(sent.every(s => !('image_url' in s.body))).toBe(true);
    expect((await folder.getElement(MARA))!.image_url).toBe(path('mara'));
  });

  it('several at once', async () => {
    await make(MARA, 'Mara');
    await make(ODA, 'Oda');
    clean(await engineOf().pushOnce());
    expect(roads()).toEqual(['POST /bulk']);
    expect(server.state.get('character')!.size).toBe(2);
  });

  it('a review settled by "mine"', async () => {
    await make(MARA, 'Mara');
    const engine = engineOf('pause-and-review');
    await engine.pushOnce();
    server.__mutate('character', MARA, { image_url: A, description: 'Theirs' });
    await folder.updateElement(MARA, { description: 'Mine' });
    await engine.pushOnce();
    sent = [];
    await engine.resolveConflict(MARA, 'overwrite-mine');
    expect(roads()).toEqual(['PATCH /character/<id>']);
    expect(online()).toMatchObject({ image_url: A, description: 'Mine' });
    expect((await folder.getElement(MARA))!.image_url).toBe(A);
  });

  it('linking with "mine wins", the held and the new', async () => {
    await adapter().createElement('character', { id: MARA, name: 'Mara', image_url: A });
    await make(MARA, 'Mara', { description: 'Mine' });
    await make(ODA, 'Oda');
    sent = [];
    clean(await mergeLocalIntoApi(folder, adapter(), 'b'));
    expect(roads().sort()).toEqual(['PATCH /character/<id>', 'POST /character']);
    expect(online()).toMatchObject({ image_url: A, description: 'Mine' });
  });
});

it('an element given a new id, and what names a picture in its folder', async () => {
  await make(MARA, 'Mara', { image_url: `media/${MARA}/mara.png` });
  await make(ODA, 'Oda', { image_url: `media/${MARA}/oda.png` });
  const NEW = '00000000-0000-4000-8000-00000000b001';
  await startRekey(folder, { worldId: 'w', ids: [MARA], mintId: () => NEW });
  clean(await engineOf().pushOnce());
  expect((await folder.getElement(NEW))!.image_url).toBe(`media/${NEW}/mara.png`);
  expect((await folder.getElement(ODA))!.image_url).toBe(`media/${NEW}/oda.png`);
  expect([...server.state.get('character')!.keys()].sort()).toEqual([ODA, NEW].sort());
});

describe('the world', () => {
  it('its own fields', async () => {
    await folder.writeWorldMeta({ image_url: path('shore') });
    const engine = engineOf();
    await engine.syncNow();
    await folder.writeWorldMeta({ description: 'The shore' });
    await engine.syncNow();
    expect(sent).toEqual([{ road: 'PATCH /world', body: { description: 'The shore' } }]);
  });

  it('a field handed to the client itself', async () => {
    await adapter().patchWorldMeta({ description: 'The shore', image_url: path('shore') });
    expect(sent).toEqual([{ road: 'PATCH /world', body: { description: 'The shore' } }]);
  });
});

it('a published page, and the same page published again', async () => {
  const MAP = '00000000-0000-4000-8000-00000000a003';
  const PIN = '00000000-0000-4000-8000-00000000a004';
  const PAGE = '00000000-0000-4000-8000-00000000a005';
  const el = (id: string, type: string, name: string, more: object = {}) => ({ id, type, name, local_updated_at: 'x', ...more }) as unknown as Element;
  const world = [
    el(MARA, 'character', 'Mara', { image_url: path('mara'), description: 'Keeps the lamp' }),
    el(ODA, 'character', 'Oda', { image_url: A }),
    el(MAP, 'map', 'The shore', { image_url: path('shore'), width: 10, height: 10 }),
    el(PIN, 'pin', '', { map_id: MAP, element_id: MARA, x: 1, y: 1 }),
  ];
  const page = el(PAGE, 'narrative', 'Who lives here', {
    subtype: 'page', atlas_page_intent: 'show',
    atlas_page_blocks: [
      { id: 'b1', kind: 'element-card', elementId: MARA, variant: 'full', fields: ['description'] },
      { id: 'b2', kind: 'collection', elementIds: [MARA, ODA] },
      { id: 'b3', kind: 'map', mapId: MAP, pinIds: [PIN], fullPinIds: [PIN] },
    ],
  });
  const payload = buildPagePayload(page, [...world, page]);
  expect(payload.elements[MARA].image_url).toBe(undefined);
  expect(payload.elements[ODA].image_url).toBe(A);
  const client = new SharingClient({ baseUrl: SHARING, apiKey: 'k', pin: '1' });
  await client.publish({ slug: 'who-lives-here', title: 'Who lives here', intent: 'show', payload });
  await client.republish('who-lives-here', { payload });
  expect(roads()).toEqual(['POST /sharing/pages/', 'PATCH /sharing/pages/who-lives-here/']);
});
