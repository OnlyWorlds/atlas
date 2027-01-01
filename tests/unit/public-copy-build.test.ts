/**
 * The public world's files (1.123, `buildWorldFiles` over the keyless reader):
 * whole by keel's own counts (a type short by one opens nothing), the
 * public slice's mark and where it came from in world.json, the list walk
 * that starts with the largest types and stops at a failed one, keel's 429
 * paced inside the build with one pause for the lists turned away together,
 * and the files equal to what the same world zipped and read back gives.
 * keel is played as its public reader answers.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildWorldFiles, matchesCounts, notWholeLine } from '../../src/setup/demo-copy';
import { PublicWorldReader, PublicWaitsSpent } from '../../src/sync/public-reader';
import { setOpfsRootForTests } from '../../src/core/browser-worlds';
import { memoryDirectory } from '../../src/store/memory-dir';
import { readWorldZip, zipWorld } from '../../src/store/world-file';
import { ALL_ELEMENT_TYPES } from '../../src/core/types';
import { PlainError } from '../../src/core/plain-error';

const W = '721d154b-43f3-4cc1-b7b4-7ea2b83c401e';
const T = '2026-11-06T10:00:00.000Z';
const BOOK = '01a13c6f-8806-7cb5-b60e-b2e8c5787b33';
const CH1 = '01a1b17c-f4a2-7537-ba96-b51d6eb4cc6c';

interface KeelOpts { counts?: Record<string, number>; total?: number; failType?: string; tooMany?: number }

function keel(o: KeelOpts = {}) {
  const lists: string[] = [];
  let tooMany = o.tooMany ?? 0;
  const rows: Record<string, Record<string, unknown>[]> = {
    narrative: [
      { id: BOOK, type: 'narrative', name: 'Blood Meridian (the novel)', supertype: 'Book', parent_narrative: null, updated_at: T },
      { id: CH1, type: 'narrative', name: 'Chapter I', supertype: 'Chapter', parent_narrative: BOOK, order: 1, updated_at: T },
    ],
    character: [{ id: 'c0000000-0000-4000-8000-000000000001', type: 'character', name: 'The kid', created_by: 'someone', changed_by: 'someone', changed_via: 'atlas', changed_client: 'someone', doors: ['someone'], came_in: 'seat', updated_at: T }],
  };
  const counts = o.counts ?? { narrative: 2, character: 1 };
  const json = (status: number, body: unknown, extra: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...extra } });
  const fetch = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    if (url.searchParams.get('world') !== W) return json(404, { error: { type: 'not_found', code: 'not_found', message: 'World not found.' } });
    if (tooMany > 0) { tooMany--; return json(429, { error: { type: 'rate_limit_error', code: 'rate_limited', message: 'Slow down.' } }, { 'Retry-After': '2' }); }
    const path = url.pathname.replace('/api/v2', '').replace(/\/$/, '');
    if (path === '/world') {
      const total = o.total ?? Object.values(counts).reduce((a, b) => a + b, 0);
      return json(200, { id: W, name: 'Blood Meridian', description: 'The scalp country.', time_basic_unit: 'Year', time_range_current: 1850, updated_at: T, counts: { total, types: counts } });
    }
    const type = path.slice(1);
    lists.push(type);
    if (type === o.failType) return json(500, { error: { type: 'api_error', code: 'server_error', message: 'Boom.' } });
    return json(200, { data: rows[type] ?? [], has_more: false, next_cursor: null });
  });
  return { fetch: fetch as unknown as typeof globalThis.fetch, lists };
}

function sourceFor(k: ReturnType<typeof keel>, extra: Partial<Parameters<typeof buildWorldFiles>[0]> = {}) {
  const reader = new PublicWorldReader(W, { fetch: k.fetch, sleep: async () => {} });
  return {
    worldId: W, client: reader, fallbackName: 'this world', read: () => reader.readWorld(),
    exportedAs: { kind: 'public', role: null, character: null }, requireCounts: true, ...extra,
  };
}

beforeEach(() => { setOpfsRootForTests(async () => memoryDirectory('fake-opfs')); });
afterEach(() => { setOpfsRootForTests(null); });

describe('a public world comes down whole, or not at all', () => {
  it('whole: the file holds the world under its own id, marked as the public slice, and where it came from', async () => {
    const built = await buildWorldFiles(sourceFor(keel()));
    expect(built.kind).toBe('files');
    if (built.kind !== 'files') return;
    const read = built.world;
    expect(read.worldId).toBe(W);
    expect(read.worldName).toBe('Blood Meridian');
    const meta = JSON.parse(new TextDecoder().decode(read.files.find(f => f.path === 'world.json')!.data));
    expect(meta.exported_as).toEqual({ kind: 'public', role: null, character: null });
    expect(meta.source.world).toBe(W);
    expect(Number.isFinite(Date.parse(meta.source.at))).toBe(true);
    expect(meta.api).toBeUndefined();
    expect(meta.time_current).toBe(1850);
    expect(read.files.filter(f => f.path.startsWith('elements/')).length).toBe(3);
  });

  it('the files are what the same world gives as a world file, written and read back', async () => {
    const built = await buildWorldFiles(sourceFor(keel()));
    if (built.kind !== 'files') throw new Error('nothing built');
    const text = (files: { path: string; data: Uint8Array }[]) => files.map(f => [f.path, new TextDecoder().decode(f.data)]);
    const there = readWorldZip(zipWorld(built.world.files, 'blood-meridian-721d154b'));
    expect(text(built.world.files)).toEqual(text(there.files));
    expect(built.world.worldName).toBe(there.worldName);
    // Who wrote an element is in keel's answer and in neither.
    expect(JSON.stringify(text(built.world.files))).not.toMatch(/someone|created_by|changed_|doors|came_in/);
  });

  it('a type short by one against keel\'s counts opens nothing, in the not-whole words', async () => {
    const err = await buildWorldFiles(sourceFor(keel({ counts: { narrative: 3, character: 1 } }))).catch(e => e);
    expect(err).toBeInstanceOf(PlainError);
    expect(err.message).toBe(notWholeLine('Blood Meridian'));
  });

  it('a total that does not add up is short too; no counts at all is no proof of whole', async () => {
    expect(matchesCounts({ narrative: 2, character: 1 }, { total: 4, types: { narrative: 2, character: 1 } })).toBe(false);
    expect(matchesCounts({ narrative: 2, character: 1 }, { total: 3, types: { narrative: 2, character: 1 } })).toBe(true);
    expect(matchesCounts({ narrative: 2 }, { total: 3, types: { narrative: 2, ghost: 1 } })).toBe(false);
    const k = keel();
    const reader = new PublicWorldReader(W, { fetch: k.fetch });
    const noCounts = sourceFor(k, { read: async () => ({ meta: (await reader.readWorld()).meta, counts: null }) });
    await expect(buildWorldFiles(noCounts)).rejects.toThrow(notWholeLine('Blood Meridian'));
  });

  it('the walk starts with the types that hold the most, and starts no list once one has failed', async () => {
    const whole = keel();
    await buildWorldFiles(sourceFor(whole));
    expect(whole.lists.slice(0, 2)).toEqual(['narrative', 'character']);
    expect([...whole.lists].sort()).toEqual([...ALL_ELEMENT_TYPES].sort());
    const k = keel({ failType: 'narrative' });
    await expect(buildWorldFiles(sourceFor(k))).rejects.toBeTruthy();
    await new Promise(r => setTimeout(r, 20));
    // The six already asked for are the most that can be.
    expect(k.lists.length).toBeLessThanOrEqual(6);
  });

  it('the fourth 429 in one open is a stop, and three are waited out', async () => {
    await expect(buildWorldFiles(sourceFor(keel({ tooMany: 4 })))).rejects.toBeInstanceOf(PublicWaitsSpent);
    const ok = await buildWorldFiles(sourceFor(keel({ tooMany: 3 })));
    expect(ok.kind).toBe('files');
  });

  it('lists turned away together share one pause, and none is asked during it', async () => {
    const k = keel();
    let turnAway = 0;
    let asked = 0;
    let pausing = false;
    let duringPause = 0;
    const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (pausing) duringPause++;
      if (new URL(String(input)).pathname.replace(/\/$/, '').endsWith('/world')) return k.fetch(input, init);
      asked++;
      if (turnAway > 0) {
        turnAway--;
        return new Response(JSON.stringify({ error: { type: 'rate_limit_error', code: 'rate_limited', message: 'Slow down.' } }), { status: 429, headers: { 'Content-Type': 'application/json', 'Retry-After': '2' } });
      }
      return k.fetch(input, init);
    }) as typeof globalThis.fetch;
    const reader = new PublicWorldReader(W, {
      fetch,
      sleep: async () => { pausing = true; await new Promise(r => setTimeout(r, 20)); pausing = false; },
    });
    turnAway = 6;
    const built = await buildWorldFiles({ ...sourceFor(k), client: reader, read: () => reader.readWorld() });
    expect(built.kind).toBe('files');
    expect(reader.waitsTaken).toBe(1);
    expect(duringPause).toBe(0);
    expect(asked).toBe(ALL_ELEMENT_TYPES.length + 6);
  });

  /** A reader on a played keel whose list answers are the test's own (null: keel's). */
  function playedReader(answer: (type: string, nth: number, cursor: string | null) => Promise<Response | null> | Response | null, sleep: () => Promise<void> = async () => {}) {
    const k = keel();
    const asked: string[] = [];
    const reader = new PublicWorldReader(W, {
      sleep,
      fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(String(input));
        const type = url.pathname.replace('/api/v2/', '').replace(/\/$/, '');
        if (type === 'world') return k.fetch(input, init);
        asked.push(type);
        return await answer(type, asked.filter(t => t === type).length, url.searchParams.get('cursor')) ?? k.fetch(input, init);
      }) as typeof globalThis.fetch,
    });
    return { reader, asked, source: { ...sourceFor(k), client: reader, read: () => reader.readWorld() } };
  }
  const refusal = (status: number, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify({ error: { type: 'api_error', code: 'x', message: 'No.' } }), { status, headers: { 'Content-Type': 'application/json', ...headers } });

  it('a failed list ends the others at the page they are on', async () => {
    const page = (n: number) => new Response(JSON.stringify({ data: [], has_more: true, next_cursor: `c${n}` }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    const { asked, source } = playedReader(async (type, nth) => {
      if (type === 'narrative') { await new Promise(r => setTimeout(r, 15)); return refusal(500); }
      await new Promise(r => setTimeout(r, 2));
      return page(nth);
    });
    await expect(buildWorldFiles(source)).rejects.toBeTruthy();
    const then = asked.length;
    expect(then).toBeGreaterThan(6);
    await new Promise(r => setTimeout(r, 40));
    expect(asked.length).toBe(then);
  });

  it('a 429 sent before a pause and answered after it takes no second pause', async () => {
    let paused = false;
    const { reader, source } = playedReader(async (type, nth) => {
      if (nth > 1 || !['narrative', 'character'].includes(type)) return null;
      if (type === 'narrative') { while (!paused) await new Promise(r => setTimeout(r, 1)); await new Promise(r => setTimeout(r, 10)); }
      return refusal(429, { 'Retry-After': '1' });
    }, async () => { paused = true; });
    expect((await buildWorldFiles(source)).kind).toBe('files');
    expect(reader.waitsTaken).toBe(1);
  });

  it('a 503 that names a wait is waited out; one that names none is a failure', async () => {
    const waits = playedReader((type, nth) => type === 'character' && nth === 1 ? refusal(503, { 'Retry-After': '1' }) : null);
    expect((await buildWorldFiles(waits.source)).kind).toBe('files');
    expect(waits.reader.waitsTaken).toBe(1);
    const fails = playedReader(type => type === 'character' ? refusal(503) : null);
    await expect(buildWorldFiles(fails.source)).rejects.toBeTruthy();
    expect(fails.reader.waitsTaken).toBe(0);
  });

  it('the answer must name the world asked for', async () => {
    const k = keel();
    const reader = new PublicWorldReader(W, { fetch: k.fetch });
    const other = sourceFor(k, { worldId: '44444444-5555-4666-8777-888888888888', read: () => reader.readWorld() });
    await expect(buildWorldFiles(other)).rejects.toThrow(/did not send/);
  });
});
