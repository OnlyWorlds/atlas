// Fetches the official Windows x64 node.exe of the pinned LTS release from nodejs.org and
// refuses it unless its SHA-256 matches the one that release's SHASUMS256.txt gives (spec §7.12).
// The file is kept byte for byte as published, in out/node-cache/<version>/node.exe.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const NODE_VERSION = 'v26.14.0'; // Lithium, the LTS line current at 2026-12-04
const here = dirname(fileURLToPath(import.meta.url));
const cacheDir = join(here, '..', 'out', 'node-cache', NODE_VERSION);

async function get(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return Buffer.from(await r.arrayBuffer());
}

function sha256(buf) { return createHash('sha256').update(buf).digest('hex'); }

export async function nodeExe() {
  const exe = join(cacheDir, 'node.exe');
  const sums = (await get(`https://nodejs.org/dist/${NODE_VERSION}/SHASUMS256.txt`)).toString('utf8');
  const line = sums.split('\n').find((l) => l.trim().endsWith(' win-x64/node.exe'));
  if (!line) throw new Error('SHASUMS256.txt has no line for win-x64/node.exe');
  const want = line.trim().split(/\s+/)[0].toLowerCase();
  if (existsSync(exe) && sha256(readFileSync(exe)) === want) return { exe, sha256: want, version: NODE_VERSION };
  const bytes = await get(`https://nodejs.org/dist/${NODE_VERSION}/win-x64/node.exe`);
  const got = sha256(bytes);
  if (got !== want) throw new Error(`node.exe ${NODE_VERSION}: SHA-256 ${got} is not the published ${want}; refused`);
  mkdirSync(cacheDir, { recursive: true });
  writeFileSync(exe + '.part', bytes);
  renameSync(exe + '.part', exe);
  return { exe, sha256: want, version: NODE_VERSION };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const r = await nodeExe();
  console.log(JSON.stringify(r));
}
