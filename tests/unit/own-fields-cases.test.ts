/**
 * The standard's own-fields cases (schema-dist's README, "Reading schema.json"), vendored byte for byte from
 * release `v0.34.1-dist.153` into `tests/fixtures/folder-reader/`: an element's own fields are its base and
 * type fields as `schema.json` lists them (a link to any type is its two keys), and a key under an extension
 * prefix as written; `world` and every key the server lists (`server_fields.json`: its stamps, authors and
 * marks) are not, whatever their prefix. Atlas's rule is `isWorldFieldOf`, which a published card asks
 * (1.125.61): each case's body, read key by key in its order, gives the case's `own_fields`.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { isWorldFieldOf } from '../../src/core/share-payload';

const FILE = resolve(process.cwd(), 'tests', 'fixtures', 'folder-reader', 'own-fields.cases.json');
const bytes = readFileSync(FILE);
const file = JSON.parse(bytes.toString('utf8')) as { cases: Array<{ name: string; type: string; body: Record<string, unknown>; own_fields: string[] }> };

describe('the own-fields cases', () => {
  it("are the release's bytes (sha256 fe9bd8e5…)", () => {
    expect(createHash('sha256').update(bytes).digest('hex').startsWith('fe9bd8e5')).toBe(true);
    expect(file.cases.length).toBe(14);
  });

  for (const c of file.cases) {
    it(c.name, () => {
      expect(Object.keys(c.body).filter(k => isWorldFieldOf(c.type, k))).toEqual(c.own_fields);
    });
  }
});
