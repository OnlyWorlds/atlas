// The Linux run file's GStreamer plugins (build.mjs): the measured list is taken from the allowlist
// only, each name found once; the folder linuxdeploy copies from must be a folder of its own,
// holding those plugin files and nothing else (a stray file, a subfolder or a missing plugin is
// refused, never removed). Plain functions, so they are read on every system.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DESKTOP, TEMP } from '../lib.mjs';
import { removeFolder } from '../../service/test/lib/links.mjs';

const { GSTREAMER_PLUGINS, chosenPlugins, checkPluginFolder } = await import(pathToFileURL(join(DESKTOP, 'scripts', 'build.mjs')).href);

const lib = '/usr/lib/x86_64-linux-gnu/gstreamer-1.0';
const allowed = [...GSTREAMER_PLUGINS, 'libav-is-not-here', 'goom', 'flac'].map(n => `${lib}/libgst${n}.so`);

test('B12: the carried plugins are the named ones, from the allowlist', () => {
  const got = chosenPlugins(allowed);
  assert.equal(got.length, GSTREAMER_PLUGINS.length);
  assert.ok(got.every(p => p.startsWith(`${lib}/libgst`)));
  assert.ok(!got.some(p => /goom|flac/.test(p)));
  assert.ok(GSTREAMER_PLUGINS.includes('autodetect') && GSTREAMER_PLUGINS.includes('coreelements') && GSTREAMER_PLUGINS.includes('playback'));
  assert.ok(!GSTREAMER_PLUGINS.includes('libav'));
});

test('B12: a named plugin the allowlist lacks, or lists twice, fails the build', () => {
  assert.throws(() => chosenPlugins(allowed, ['autodetect', 'libav']), /libav: not on the allowlist/);
  assert.throws(() => chosenPlugins([...allowed, `/elsewhere/libgstautodetect.so`], ['autodetect']), /autodetect: listed twice/);
});

test('B12: the plugin folder holds the named plugin files and nothing else', () => {
  const dir = join(TEMP, 'ow-bundle', `gst-plugins-${process.pid}`);
  removeFolder(dir);
  mkdirSync(dir, { recursive: true });
  try {
    checkPluginFolder(dir);
    writeFileSync(join(dir, 'libgstvpx.so'), 'x');
    checkPluginFolder(dir);
    checkPluginFolder(dir, new Set(['libgstvpx.so']));
    assert.throws(() => checkPluginFolder(dir, new Set(['libgstvpx.so', 'libgstapp.so'])), /lacks allowlisted plugins: libgstapp\.so/);
    assert.throws(() => checkPluginFolder(dir, new Set(['libgstapp.so'])), /must not carry: libgstvpx\.so/);
    writeFileSync(join(dir, 'notes.txt'), 'x');
    assert.throws(() => checkPluginFolder(dir), /must not carry: notes\.txt/);
    removeFolder(join(dir, 'notes.txt'));
    mkdirSync(join(dir, 'libgstsub.so'));
    assert.throws(() => checkPluginFolder(dir), /must not carry: libgstsub\.so/);
  } finally {
    removeFolder(dir);
  }
  assert.throws(() => checkPluginFolder(join(dir, 'missing')), /ENOENT/);
});

test('B12: a link to a folder of plugins is refused, never followed', () => {
  const base = join(TEMP, 'ow-bundle', `gst-link-${process.pid}`);
  removeFolder(base);
  const real = join(base, 'real');
  const link = join(base, 'gst-plugins');
  mkdirSync(real, { recursive: true });
  try {
    writeFileSync(join(real, 'libgstvpx.so'), 'x');
    // a junction on Windows (no rights needed), a symbolic link elsewhere: lstat sees the link
    symlinkSync(real, link, 'junction');
    checkPluginFolder(real, new Set(['libgstvpx.so']));
    assert.throws(() => checkPluginFolder(link, new Set(['libgstvpx.so'])), /must be a folder of its own \(it is a link\)/);
  } finally {
    removeFolder(base);
  }
});
