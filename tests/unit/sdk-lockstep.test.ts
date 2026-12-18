/**
 * Atlas and the page viewer (OnlyWorlds/show-tool) draw a published story,
 * and a card's and a pop-up's text fields (by one field rule, the SDK's
 * `isMarkdownField`, placed by `cardFieldPlace`, a copy in each), by
 * one renderer and one address rule, the SDK's, on one exact version: the
 * author's preview equals the served page only while both pin the same
 * release. This names it here; the viewer's `scripts/check-prose.mjs` names
 * it there, and the release brief carries both lockfile lines. A bump moves
 * all three together, and the parity fixture is drawn again on it.
 *
 * The viewer checks its own copy of the parity fixture, so each repo also
 * holds its copy to a sha256 constant of its own: here `FIXTURE_SHA256`,
 * there the same name in `scripts/check-prose.mjs`. Neither check can see the
 * other repo. A rewrite of this file (the wrapper's `owLink`,
 * `buildPagePayload`, `renderPayloadPage`) goes red here until this constant
 * moves; the viewer's check stays green on its old copy and old constant. The
 * tie is the release brief, which compares the two constants before a flight:
 * they must be equal. The hash reads the text with LF line endings, so a
 * checkout that writes CRLF reads the same.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect } from 'vitest';

const SDK_VERSION = '4.264.0';
const FIXTURE_SHA256 = '7c3166d2eab70732643759d7d4f7d97ed139bc66c6ce929827b0a056eb7f39c1';
const read = (rel: string): Record<string, any> => JSON.parse(readFileSync(resolve(__dirname, '../..', rel), 'utf8'));

describe(`@onlyworlds/sdk is pinned at exactly ${SDK_VERSION}, as the page viewer pins it`, () => {
  it('the parity fixture is the one the viewer checks (its sha256)', () => {
    const text = readFileSync(resolve(__dirname, '../fixtures/prose-parity.fixture.json'), 'utf8').replace(/\r\n/g, '\n');
    expect(createHash('sha256').update(text, 'utf8').digest('hex')).toBe(FIXTURE_SHA256);
  });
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
