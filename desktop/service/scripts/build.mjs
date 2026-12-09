// The service's two builds (spec §8.1):
//   node scripts/build.mjs shipped  -> out/shipped/{onlyworlds-service.exe, node.exe, onlyworlds-service.mjs}
//   node scripts/build.mjs test     -> out/test/   (the same, built with the switches of §8.3)
// Cargo's build folder is outside the repository: CARGO_TARGET_DIR, set as desktop/scripts/build.mjs sets it.
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { nodeExe } from './fetch-node.mjs';
import { bundleGlue, GLUE_NAME } from './bundle-glue.mjs';
import { genLists } from './gen-lists.mjs';
// every folder removal goes through links.mjs, which takes a link as a link (code gate 4, S2)
import { removeFolder } from '../test/lib/links.mjs';

const here = dirname(fileURLToPath(import.meta.url));
export const SERVICE = resolve(here, '..');
export const TARGET = process.env.CARGO_TARGET_DIR || join(process.env.LOCALAPPDATA || tmpdir(), 'onlyworlds-desktop-build', 'target');

export async function build(kind) {
  if (kind !== 'shipped' && kind !== 'test') throw new Error('build shipped|test');
  const node = await nodeExe();
  console.log(`node ${node.version} sha256 ${node.sha256}`);
  const lists = genLists();
  const profile = kind === 'shipped' ? 'release' : 'release-test';
  const args = ['build', '--profile', profile];
  if (kind === 'test') args.push('--features', 'test-build');
  console.log(`> cargo ${args.join(' ')}`);
  const r = spawnSync('cargo', args, { cwd: SERVICE, stdio: 'inherit', env: { ...process.env, CARGO_TARGET_DIR: TARGET, OW_LISTS_JSON: lists } });
  if (r.status !== 0) throw new Error('cargo build failed');
  const built = join(TARGET, profile, 'onlyworlds-service.exe');
  if (!existsSync(built)) throw new Error('no exe at ' + built);
  const out = join(SERVICE, 'out', kind);
  removeFolder(out);
  mkdirSync(out, { recursive: true });
  copyFileSync(built, join(out, 'onlyworlds-service.exe'));
  copyFileSync(node.exe, join(out, 'node.exe'));
  await bundleGlue(join(out, GLUE_NAME));
  if (kind === 'test') {
    // the suite's own tools (S7; the owner's runs, O-S2 and O-N1), kept out of the build's folder
    const tools = join(SERVICE, 'out', 'test-tools');
    mkdirSync(tools, { recursive: true });
    copyFileSync(join(TARGET, profile, 'ow-jobrun.exe'), join(tools, 'ow-jobrun.exe'));
    copyFileSync(join(TARGET, profile, 'ow-console.exe'), join(tools, 'ow-console.exe'));
  }
  console.log(`built ${out}`);
  return out;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  await build(process.argv[2]);
}
