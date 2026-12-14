// The logo's still (build.mjs, LOGO_STILL; public/) is a frame of the logo video Atlas carries: the
// build checks the video's sha256 against the one the still was made from, and stops, naming the
// still, when the video has changed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DESKTOP, REPO, TEMP } from '../lib.mjs';
import { removeFolder } from '../../service/test/lib/links.mjs';

const { LOGO_STILL, checkLogoStill } = await import(pathToFileURL(join(DESKTOP, 'scripts', 'build.mjs')).href);

test('B13: the still is there, and made from the logo video Atlas carries now', () => {
  // one copy, in Atlas's public/, which every web build serves (the app's builds included)
  assert.ok(existsSync(join(REPO, 'public', LOGO_STILL)));
  assert.ok(!existsSync(join(DESKTOP, 'media', LOGO_STILL)), 'no second copy under desktop/media');
  checkLogoStill(join(REPO, 'public', 'ow-logo.mp4'));
});

test('B13: a changed logo video stops the build, saying the still needs a new frame', () => {
  const dir = join(TEMP, 'ow-bundle', `logo-${process.pid}`);
  removeFolder(dir);
  mkdirSync(dir, { recursive: true });
  try {
    const other = join(dir, 'ow-logo.mp4');
    writeFileSync(other, 'a new logo');
    assert.throws(() => checkLogoStill(other), /logo video changed.*ow-logo-still\.webp needs a new frame/);
  } finally {
    removeFolder(dir);
  }
});
