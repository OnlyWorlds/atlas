// Fetches the official Windows x64 node.exe of the pinned LTS release from nodejs.org (spec §7.12)
// and trusts it twice (bundle job §2c, §8.5): a file is used only when its SHA-256 equals the value
// kept here, NODE_SHA256, and the one the release's SHASUMS256.txt gives. Either mismatch fails the
// build, with both values in its message. The cached copy is checked the same way each time it is
// used; a cached copy that fails is never fetched over, it fails the build.
// The file is kept byte for byte as published, in out/node-cache/<version>/node.exe.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const NODE_VERSION = 'v26.14.0'; // Lithium, the LTS line current at 2026-12-04
// win-x64/node.exe of NODE_VERSION, as https://nodejs.org/dist/v26.14.0/SHASUMS256.txt gives it
// (read 2026-12-07); the bundle job's report names where it was read.
export const NODE_SHA256 = '14c768f33959dd5678c37be4d8c31784f6821dedd3b7fe49831858d6d1345623';
// LICENSE of the same tag in https://github.com/nodejs/node (read 2026-12-25), which the app's list of
// licences carries whole (desktop/scripts/licenses.mjs); a new NODE_VERSION needs its own
export const NODE_LICENSE_SHA256 = '8e603aa87c70d36e497004f0dec63111511cb61b7d65ace12e10ea791599286c';
const here = dirname(fileURLToPath(import.meta.url));
export const CACHE_DIR = join(here, '..', 'out', 'node-cache', NODE_VERSION);

async function get(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return Buffer.from(await r.arrayBuffer());
}

export function sha256(buf) { return createHash('sha256').update(buf).digest('hex'); }

/** The release's own value for win-x64/node.exe, read from its SHASUMS256.txt (fetched each time). */
export async function publishedSha256(version = NODE_VERSION) {
  const sums = (await get(`https://nodejs.org/dist/${version}/SHASUMS256.txt`)).toString('utf8');
  const line = sums.split('\n').find((l) => l.trim().endsWith(' win-x64/node.exe'));
  if (!line) throw new Error('SHASUMS256.txt has no line for win-x64/node.exe');
  return line.trim().split(/\s+/)[0].toLowerCase();
}

/** Throws unless `got` equals both the kept value and the published one; names both values. */
export function trust(got, { kept, published, what }) {
  if (got !== kept) throw new Error(`${what}: SHA-256 ${got} is not the kept NODE_SHA256 ${kept}; refused`);
  if (got !== published) throw new Error(`${what}: SHA-256 ${got} is not the published ${published} (SHASUMS256.txt); refused`);
}

/**
 * node.exe, from the cache or fetched, trusted twice. `kept` and `cacheDir` are for the bundle's
 * checks (a planted wrong value, a changed cached copy); the build never passes them.
 */
export async function nodeExe({ kept = NODE_SHA256, cacheDir = CACHE_DIR } = {}) {
  const exe = join(cacheDir, 'node.exe');
  const published = await publishedSha256();
  if (existsSync(exe)) {
    const got = sha256(readFileSync(exe));
    trust(got, { kept, published, what: `the cached node.exe ${NODE_VERSION} (${exe})` });
    return { exe, sha256: got, version: NODE_VERSION };
  }
  const bytes = await get(`https://nodejs.org/dist/${NODE_VERSION}/win-x64/node.exe`);
  const got = sha256(bytes);
  trust(got, { kept, published, what: `node.exe ${NODE_VERSION} as fetched` });
  mkdirSync(cacheDir, { recursive: true });
  writeFileSync(exe + '.part', bytes);
  renameSync(exe + '.part', exe);
  return { exe, sha256: got, version: NODE_VERSION };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const r = await nodeExe();
  console.log(JSON.stringify(r));
}
