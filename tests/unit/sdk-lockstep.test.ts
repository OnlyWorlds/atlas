/**
 * Atlas and the page viewer (OnlyWorlds/show-tool) draw a published story by
 * one renderer and one address rule, the SDK's, on one exact version: the
 * author's preview equals the served page only while both pin the same
 * release. This names it here; the viewer's `scripts/check-prose.mjs` names
 * it there, and the release brief carries both lockfile lines. A bump moves
 * all three together, and the parity fixture is drawn again on it.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect } from 'vitest';

const SDK_VERSION = '4.259.0';
const read = (rel: string): Record<string, any> => JSON.parse(readFileSync(resolve(__dirname, '../..', rel), 'utf8'));

describe(`@onlyworlds/sdk is pinned at exactly ${SDK_VERSION}, as the page viewer pins it`, () => {
  it('package.json pins it exactly, no range', () => {
    expect(read('package.json').dependencies['@onlyworlds/sdk']).toBe(SDK_VERSION);
  });
  it('the lockfile resolves it there', () => {
    const lock = read('package-lock.json');
    expect(lock.packages[''].dependencies['@onlyworlds/sdk']).toBe(SDK_VERSION);
    expect(lock.packages['node_modules/@onlyworlds/sdk'].version).toBe(SDK_VERSION);
  });
  it('the installed package is that version', () => {
    expect(read('node_modules/@onlyworlds/sdk/package.json').version).toBe(SDK_VERSION);
  });
  it('the preview and page parity fixture was drawn on it', () => {
    expect(read('tests/fixtures/prose-parity.fixture.json').sdk).toBe(SDK_VERSION);
  });
});
