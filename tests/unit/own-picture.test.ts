/**
 * The one reader of "is this picture a file of the folder" (`src/core/own-picture.ts`), what lands over it, and that
 * nobody else asks the question in words of its own.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { isOwnPicture, isPictureAddress, pictureAfter, pictureKeptOf, webPicture } from '../../src/core/own-picture';
import { toV2WireShape } from '../../src/sync/ow-v2-client-adapter';
import { copyDiff, onlyOwnPictureApart } from '../../src/sync/same-copy';
import { stampedBody } from '../../src/store/sync-stamp';
import type { Element } from '../../src/core/types';

const PATH = 'media/mara.png';
const A = 'https://example.com/a.png';

describe('a path of the folder', () => {
  it('begins with media/, exactly so, and is read before any trim', () => {
    expect(isOwnPicture(PATH)).toBe(true);
    expect(isOwnPicture('media/')).toBe(true);
    for (const v of [' media/mara.png', 'Media/mara.png', '/media/mara.png', './media/mara.png', 'media', 'https://x.org/media/a.png', '', null, undefined, 7, {}]) {
      expect(isOwnPicture(v)).toBe(false);
    }
  });

  it('is no address; anything else that is not empty is one, and only http and https can be asked for', () => {
    expect(isPictureAddress(PATH)).toBe(false);
    expect(isPictureAddress(' media/mara.png')).toBe(true);
    expect(isPictureAddress('  ')).toBe(false);
    expect(webPicture(` ${A} `)).toBe(A);
    for (const v of [PATH, ' media/mara.png', 'data:image/png;base64,AA', '', undefined]) expect(webPicture(v)).toBe('');
  });

  it('stays through anything but an address', () => {
    for (const served of [undefined, null, '', PATH, 'media/other.png']) expect(pictureAfter(PATH, served)).toBe(PATH);
    expect(pictureAfter(PATH, A)).toBe(A);
  });

  it('lands nowhere when OnlyWorlds serves one, and every other value lands as it came', () => {
    expect(pictureAfter(undefined, PATH)).toBe('');
    expect(pictureAfter(A, PATH)).toBe('');
    expect(pictureAfter(A, '')).toBe('');
    expect(pictureAfter(A, null)).toBe(null);
    expect(pictureAfter(A, undefined)).toBe(undefined);
  });
});

describe('the body that goes up', () => {
  it.each(['create', 'update'] as const)('leaves the field out on %s, never sent empty', (op) => {
    expect('image_url' in toV2WireShape({ id: 'x', name: 'Mara', image_url: PATH }, 'character', op)).toBe(false);
  });
  it('carries an address and an emptied field as they are', () => {
    expect(toV2WireShape({ name: 'Mara', image_url: A }, 'character', 'update').image_url).toBe(A);
    expect(toV2WireShape({ name: 'Mara', image_url: '' }, 'character', 'update').image_url).toBe('');
    expect(toV2WireShape({ name: 'Mara', image_url: null }, 'character', 'update').image_url).toBe(null);
  });
});

describe('the comparison', () => {
  const mara = (image_url?: unknown, more: object = {}) => ({ id: 'x', type: 'character', name: 'Mara', ...(image_url === undefined ? {} : { image_url }), ...more }) as unknown as Element;
  it('passes over the picture where either side holds a path', () => {
    for (const other of [undefined, '', A, 'media/other.png']) {
      expect(copyDiff(mara(PATH), mara(other) as never, 'character')).toEqual([]);
      expect(copyDiff(mara(other), mara(PATH) as never, 'character')).toEqual([]);
    }
  });
  it('still tells two addresses apart, and an address from nothing', () => {
    expect(copyDiff(mara(A), mara('https://example.com/b.png') as never, 'character')).toEqual(['image_url']);
    expect(copyDiff(mara(A), mara('') as never, 'character')).toEqual(['image_url']);
  });
  it('knows when that picture is all that is between two copies', () => {
    expect(onlyOwnPictureApart(mara(PATH), mara(A) as never)).toBe(true);
    expect(onlyOwnPictureApart(mara(PATH), mara(A, { birthplace: 'y' }) as never)).toBe(false);
    expect(onlyOwnPictureApart(mara(A), mara('') as never)).toBe(false);
    // A hide not sent yet is this copy's own word.
    expect(onlyOwnPictureApart(mara(PATH, { hidden: true }), mara(A) as never)).toBe(false);
  });
});

describe('the stamp', () => {
  const at = '2026-01-02T00:00:00.000Z';
  const here = (image_url?: string) => ({ id: 'x', type: 'character', name: 'Mara', local_updated_at: '2026-01-01T00:00:00.000Z', server_updated_at: '2026-01-01T00:00:00.000Z', ...(image_url === undefined ? {} : { image_url }) }) as Element;
  const stamp = (el: Element) => stampedBody(el, at, el.local_updated_at, pictureKeptOf({ image_url: A }));
  it('lands an address over a path', () => {
    expect(stamp(here(PATH)).image_url).toBe(A);
  });
  it('and over nothing else: what the copy says itself is no stamp\'s to change', () => {
    expect(stamp(here('https://example.com/mine.png')).image_url).toBe('https://example.com/mine.png');
    expect(stamp(here('')).image_url).toBe('');
    expect('image_url' in stamp(here())).toBe(false);
  });
  it('an answer with a path or nothing leaves the copy as it is', () => {
    expect(pictureKeptOf({ image_url: PATH })).toBe(undefined);
    expect(pictureKeptOf({ image_url: '' })).toBe(undefined);
  });
});

describe('one reader', () => {
  it('no other line of the source asks it in words of its own', () => {
    const root = join(process.cwd(), 'src');
    const files = (readdirSync(root, { recursive: true }) as string[]).filter(f => f.endsWith('.ts') && !f.replace(/\\/g, '/').endsWith('core/own-picture.ts'));
    expect(files.length).toBeGreaterThan(100);
    // A text, a template or a pattern that begins with the folder's name and a slash, the folder's constant included.
    const asks = /['"`]media\/|\^media(\\\/|\/)|['"`]\$\{MEDIA_DIR\}\/|MEDIA_DIR \+ ['"`]\//;
    const found = files.flatMap(f => readFileSync(join(root, f), 'utf8').split('\n')
      .filter(line => !/^\s*(\*|\/\/|\/\*)/.test(line) && asks.test(line.replace(/\/\/.*$/, '').replace(/\/\*.*?\*\//g, '')))
      .map(line => `${f}: ${line.trim()}`));
    expect(found).toEqual([]);
  });
});
