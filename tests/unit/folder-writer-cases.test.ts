/**
 * The folder writer's case files (folder spec §3.2, folder format 0.3.30), vendored
 * byte for byte from schema-dist's releases `v0.34.1-dist.150` (id-tail),
 * `v0.34.1-dist.154` (lone-surrogate-ids, two half-pair rows) and `v0.34.1-dist.156`
 * (unsafe-ids, case-collide, and one-id-twice, the writer's rule for an id given twice) into
 * `tests/fixtures/folder-writer/`: their sha256 first, then the id tail through
 * Atlas's own name function, then the bytes Atlas writes for every id it mints.
 * The store-level replays (unsafe ids, folded names) are
 * `tests/unit/folder-store.file-names.test.ts`.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';
import { elementFilename, elementFilenameFullId, slugify } from '../../src/store/fs-utils';
import { newElementId } from '../../src/store/folder-store';

const DIR = resolve(process.cwd(), 'tests', 'fixtures', 'folder-writer');
const SHA_PREFIX: Record<string, string> = {
  'id-tail.cases.json': '9684866e',
  'unsafe-ids.cases.json': 'e7adc2d8',
  'lone-surrogate-ids.cases.json': '5e087869',
  'case-collide.cases.json': '8786bbaf',
  'one-id-twice.cases.json': '3d1b6af8',
};

describe('the vendored case files', () => {
  for (const [name, prefix] of Object.entries(SHA_PREFIX)) {
    it(`${name} is the release's bytes (sha256 ${prefix}…)`, () => {
      const sha = createHash('sha256').update(readFileSync(join(DIR, name))).digest('hex');
      expect(sha.startsWith(prefix)).toBe(true);
    });
  }
});

describe('id-tail.cases.json: the tail through elementFilename', () => {
  const cases = JSON.parse(readFileSync(join(DIR, 'id-tail.cases.json'), 'utf8')) as {
    written: Array<{ id: string; name: string; path: string }>;
  };
  for (const c of cases.written) {
    it(`${JSON.stringify(c.id)} named ${JSON.stringify(c.name)} → ${c.path}`, () => {
      expect(`elements/character/${elementFilename(c.id, c.name)}`).toBe(c.path);
    });
  }
});

/**
 * Atlas's name functions as they were before the SDK's (master up to 1.125.51), kept here as
 * the reference the byte-equality unit compares against: the tail was the last 8 UTF-16 units.
 */
function oldTail(id: string): string {
  if (id.length <= 8) return id;
  const raw = id.slice(-8);
  if (raw.includes('--') || raw.startsWith('-')) {
    const compact = id.replace(/-/g, '');
    return compact.length <= 8 ? compact : compact.slice(-8);
  }
  return raw;
}
const oldShort = (id: string, name: string | null) => { const s = slugify(name ?? ''); return s ? `${s}--${oldTail(id)}.json` : `${id}.json`; };
const oldFull = (id: string, name: string | null) => { const s = slugify(name ?? ''); return s ? `${s}--${id}.json` : `${id}.json`; };

describe('bytes unchanged for every id Atlas or keel mints', () => {
  it('1,000 minted ids across ten names, every seventh uppercased: the short and full names are byte-equal', () => {
    const names: Array<string | null> = ['Bob', 'José', '', null, 'Ünïcödé', '😀 Dragon', 'a'.repeat(60), 'Ω', '  ', 'K-9'];
    const diffs: string[] = [];
    for (let i = 0; i < 1000; i++) {
      const id = i % 7 === 0 ? newElementId().toUpperCase() : newElementId();
      const n = names[i % names.length];
      if (elementFilename(id, n) !== oldShort(id, n)) diffs.push(`short ${id} ${n}`);
      if (elementFilenameFullId(id, n) !== oldFull(id, n)) diffs.push(`full ${id} ${n}`);
    }
    expect(diffs).toEqual([]);
  });
});
