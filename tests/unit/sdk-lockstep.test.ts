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
import { markdownLinkSpans as sdkLinkSpans } from '@onlyworlds/sdk';
import { markdownLinkSpans } from '../../src/core/markdown-link-label';

const SDK_VERSION = '4.261.0';
const FIXTURE_SHA256 = '887ffaeb148e061c6d6d9c7e8583a672430e13cda5d50a8cfb8b31c94046142f';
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

/**
 * Atlas keeps its own copy of the link grammar's walk (`markdown-link-label.ts`: the share scrub reads the
 * openers it pairs, which the SDK does not export), so every reader takes a link by one grammar (conv. 198):
 * the scrub, autolink, unlink and the word count read a link as the renderer draws it. This holds the copy to
 * the pinned SDK's exported `markdownLinkSpans` on a seeded corpus built from the grammar's own pieces (a
 * corpus of single characters never builds an image inside a link, so it cannot see 4.260.1's mend) and on a
 * fixed list of links holding images. A grammar change in a later SDK turns this red before a bump lands.
 */
describe('Atlas\'s link grammar is the pinned SDK\'s', () => {
  // Whole targets as pieces, so an image inside a link comes up (81 of the 20,000 strings tell 4.259.1's walk
  // from 4.261.0's); the loose `](`, `)` and `]` keep the broken and the half-written in.
  const PIECES = ['[', '![', ']', ')', '](p)', '](https://p "t")', '](ow://character/x)', '](', '\\', '\\!', '\\[', '\n', '\n\n', 'a', 'b ', ' ', '`', '<x>'];
  const FIXED = [
    '[![a](p) b](y)',
    '[![a](https://p) Kira](ow://character/x)',
    '[![big map](https://p "a long title") Kira](https://y)',
    '[![a](ow://character/x) b](https://y)',
    '[a ![b](p) c](y) and [d](e)',
    '[![![a](p)](q) b](y)',
    '[\\![a](p) b](y)',
    '\\[![a](p) b](y)',
    '[![a](p) [b](q) c](y)',
    '![a](p)',
    '[![a](p)](y)(z)',
    '[x ![a](<p q>) y](<z>)',
  ];

  it('equal spans on a fixed list of links holding images', () => {
    for (const text of FIXED) expect(markdownLinkSpans(text), text).toEqual(sdkLinkSpans(text));
  });

  it('equal spans on 20,000 seeded strings of the grammar\'s pieces', () => {
    let seed = 4261;
    const rnd = (): number => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
    for (let n = 0; n < 20000; n++) {
      const len = 2 + Math.floor(rnd() * 16);
      let text = '';
      for (let k = 0; k < len; k++) text += PIECES[Math.floor(rnd() * PIECES.length)];
      const ours = markdownLinkSpans(text);
      const theirs = sdkLinkSpans(text);
      if (JSON.stringify(ours) !== JSON.stringify(theirs)) expect(ours, JSON.stringify(text)).toEqual(theirs);
    }
  });
});
