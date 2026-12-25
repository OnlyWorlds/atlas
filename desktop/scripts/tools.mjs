// The tools the app carries in tabs (../tools.json): each one's built page, one .tar.gz that the
// tool's own repository releases from a tag, fetched as node.exe is fetched (service/scripts/
// fetch-node.mjs): used only when its SHA-256 is the one tools.json keeps, the cached copy checked the
// same way each time, and unpacked into out/tools/<id>/, which the shell's build carries in the program.
// An archive that cannot be had, in three tries, or is another one, at once, stops the build: no app is built
// with an empty tab.
//
//   node scripts/tools.mjs                      fetch, check and unpack every tool of tools.json
//   OW_TOOL_ARCHIVE_<ID>=<path>                 a local copy of that tool's archive in place of the
//                                               fetch (OW_TOOL_ARCHIVE_LITTLE_LENS), its hash still checked
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { removeFolder } from '../service/test/lib/links.mjs';

const DESKTOP = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const TOOLS = JSON.parse(readFileSync(join(DESKTOP, 'tools.json'), 'utf8'));
export const variableOf = (id) => `OW_TOOL_ARCHIVE_${id.toUpperCase().replace(/-/g, '_')}`;
const sha256 = (b) => createHash('sha256').update(b).digest('hex');

/** The web host's own rules, not the page's: never carried, so never served. */
const HOST_FILES = new Set(['_headers', '_redirects']);

/**
 * The files of a .tar.gz, by path. A link, a path that leaves the folder or any other kind of entry is
 * refused, and so is an archive that is not whole: a size that is no number, or runs past the archive's
 * end, and two files whose names Windows takes for one.
 */
export function filesOf(archive) {
  const tar = gunzipSync(archive);
  const text = (at, len) => { const s = tar.subarray(at, at + len); const end = s.indexOf(0); return s.subarray(0, end < 0 ? len : end).toString('utf8'); };
  const files = new Map();
  const taken = new Set();
  for (let at = 0; at + 512 <= tar.length && tar[at] !== 0;) {
    const prefix = text(at + 257, 5) === 'ustar' ? text(at + 345, 155) : '';
    const name = ((prefix ? prefix + '/' : '') + text(at, 100)).replace(/^\.\//, '');
    const said = text(at + 124, 12).trim();
    if (!/^[0-7]+$/.test(said)) throw new Error(`the size of its entry "${name}" is no number`);
    const size = parseInt(said, 8);
    if (at + 512 + size > tar.length) throw new Error(`its entry "${name}" runs past the archive's end`);
    const kind = String.fromCharCode(tar[at + 156] || 48);
    if (kind === '0') {
      if (!/^[\w.-]+(\/[\w.-]+)*$/.test(name) || name.split('/').some((n) => n === '.' || n === '..')) throw new Error(`its file "${name}" has a name the app does not carry`);
      if (taken.has(name.toLowerCase())) throw new Error(`two of its files are named "${name}" on Windows`);
      taken.add(name.toLowerCase());
      if (!HOST_FILES.has(name)) files.set(name, tar.subarray(at + 512, at + 512 + size));
    } else if (kind !== '5') throw new Error(`its entry "${name}" is neither a file nor a folder`);
    at += 512 + Math.ceil(size / 512) * 512;
  }
  if (!files.has('index.html')) throw new Error('it holds no index.html');
  return files;
}

/**
 * What an address answers: its bytes, or its status when that is a no. A connection that fails, on the way
 * too, and a server's own fault (5xx) are tried again after each of `waits`, in ms.
 */
export async function fetched(address, waits) {
  for (let i = 0; ; i++) {
    let r, failed;
    try {
      r = await fetch(address);
      if (r.ok) return { bytes: Buffer.from(await r.arrayBuffer()) };
      await r.body?.cancel();
      if (r.status < 500) return { status: r.status };
    } catch (e) { failed = e; }
    if (i >= waits.length) { if (failed) throw failed; return { status: r.status }; }
    console.error(`${address}: ${failed ? failed.cause?.code ?? failed.message : `HTTP ${r.status}`}; asked again in ${waits[i]} ms`);
    await new Promise((done) => setTimeout(done, waits[i]));
  }
}

/** The tool's archive, its hash checked: the local copy the variable names, the cached one, or fetched. */
export async function archiveOf(tool, { env = process.env, cache = join(DESKTOP, 'out', 'tools-cache'), waits = [2000, 10000] } = {}) {
  const local = env[variableOf(tool.id)];
  const kept = join(cache, `${tool.id}-${tool.sha256}.tar.gz`);
  const stop = (why) => new Error(`${tool.title} is carried in a tab of the app, and ${why} The build stops here, so no app is built with an empty tab.`);
  const trust = (bytes, what) => {
    const got = sha256(bytes);
    if (got !== tool.sha256) throw stop(`${what} is not the one desktop/tools.json names: its SHA-256 is ${got}, not ${tool.sha256}.`);
    return bytes;
  };
  if (local) {
    if (!existsSync(local)) throw stop(`${variableOf(tool.id)} names ${local}, which is not there.`);
    return trust(readFileSync(local), `the archive ${variableOf(tool.id)} names (${local})`);
  }
  if (existsSync(kept)) return trust(readFileSync(kept), `the cached archive (${kept})`);
  let r;
  try { r = await fetched(tool.archive, waits); } catch (e) { throw stop(`its archive could not be fetched from ${tool.archive} (${e.cause?.code ?? e.message}).`); }
  if (!r.bytes) throw stop(`its archive is not at ${tool.archive} (HTTP ${r.status}). It is a release of the tool's own repository; to build before that release is out, name a local copy: ${variableOf(tool.id)}=<path>.`);
  const bytes = trust(r.bytes, `the archive at ${tool.archive}`);
  mkdirSync(cache, { recursive: true });
  writeFileSync(kept + '.part', bytes);
  renameSync(kept + '.part', kept);
  return bytes;
}

/** Every tool's archive had and checked first, then the folder written anew: only what they hold is in it. */
export async function placeTools({ tools = TOOLS, out = join(DESKTOP, 'out', 'tools'), ...from } = {}) {
  const had = [];
  for (const tool of tools) {
    const archive = await archiveOf(tool, from);
    try { had.push([tool, filesOf(archive)]); } catch (e) { throw new Error(`${tool.title}'s archive cannot be unpacked: ${e.message}.`); }
  }
  removeFolder(out);
  for (const [tool, files] of had) {
    for (const [name, bytes] of files) {
      const to = join(out, tool.id, name);
      mkdirSync(dirname(to), { recursive: true });
      writeFileSync(to, bytes);
    }
    console.log(`tool ${tool.id}: ${files.size} files, sha256 ${tool.sha256}`);
  }
  return out;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { await placeTools(); } catch (e) { console.error(e.message); process.exit(1); }
}
