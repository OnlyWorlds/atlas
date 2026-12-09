// B10's planted hashes (the bundle job, §3, §2c, §8.5): node.exe is trusted twice. A wrong kept
// value fails the build with both values named; a cached node.exe changed by one byte fails it too,
// both values named, and is never fetched over. The kept value equals the release's own today.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { SERVICE, TEMP } from '../lib.mjs';
import { removeFolder } from '../../service/test/lib/links.mjs';

const fetchNode = await import(pathToFileURL(join(SERVICE, 'scripts', 'fetch-node.mjs')).href);
const { NODE_SHA256, NODE_VERSION, CACHE_DIR, nodeExe, publishedSha256, sha256 } = fetchNode;

test('B10: the kept NODE_SHA256 is lower-case hex and equals the release\'s SHASUMS256.txt', async () => {
  assert.match(NODE_SHA256, /^[0-9a-f]{64}$/);
  assert.equal(NODE_SHA256, await publishedSha256(NODE_VERSION));
});

test('B10: a planted wrong kept hash fails, naming both values', async () => {
  const wrong = NODE_SHA256.replace(/^./, (c) => (c === '0' ? '1' : '0'));
  await assert.rejects(nodeExe({ kept: wrong }), (e) => {
    assert.ok(e.message.includes(wrong) && e.message.includes(NODE_SHA256), e.message);
    return true;
  });
});

test('B10: a cached node.exe changed by one byte fails, naming both values, and stays as it was', async () => {
  const dir = join(TEMP, 'ow-bundle', `node-cache-${process.pid}`);
  removeFolder(dir);
  mkdirSync(dir, { recursive: true });
  cpSync(join(CACHE_DIR, 'node.exe'), join(dir, 'node.exe'));
  const bytes = readFileSync(join(dir, 'node.exe'));
  bytes[bytes.length - 100] ^= 0x01;
  writeFileSync(join(dir, 'node.exe'), bytes);
  const changed = sha256(bytes);
  await assert.rejects(nodeExe({ cacheDir: dir }), (e) => {
    assert.ok(e.message.includes(changed) && e.message.includes(NODE_SHA256), e.message);
    return true;
  });
  assert.equal(sha256(readFileSync(join(dir, 'node.exe'))), changed, 'not fetched over');
  removeFolder(dir);
});
