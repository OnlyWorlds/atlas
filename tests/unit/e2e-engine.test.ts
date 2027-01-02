/**
 * A spec that runs in Safari's engine (`@firefox`, `@private`) takes its `test` from `tests/e2e/engine.ts`, which gives
 * each test a profile of its own there. With Playwright's own it runs in a private window, where no world can be kept.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

const DIR = join(__dirname, '../e2e');

it('every spec Safari\'s engine runs takes its test from ./engine', () => {
  const tagged = readdirSync(DIR).filter(f => f.endsWith('.spec.ts')).map(f => ({ f, text: readFileSync(join(DIR, f), 'utf8') })).filter(({ text }) => /@firefox|@private/.test(text));
  expect(tagged.length).toBeGreaterThan(20);
  expect(tagged.filter(({ text }) => !/from '\.\/engine'/.test(text) || /import \{[^}]*\btest\b[^}]*\} from '@playwright\/test'/.test(text)).map(({ f }) => f)).toEqual([]);
});
