// The glue: the Node child's whole program, beside the SDK (bundled into one file at build time).
// It holds no rule of the folder format or of a tool's answer: each of its seven jobs is one of
// the SDK's own calls (spec §2f). It speaks to the service over its standard input and output,
// one JSON line per message: a request {id, op, ...} and an answer {id, ok, ...}. Requests are
// handled as they arrive, side by side, on the one thread: a call is answered from the tools it
// finds at its arrival while a snapshot is being made.
import { OwV2Client } from '@onlyworlds/sdk';
import { folderFetch, countsPath, foldName } from '@onlyworlds/sdk/folder';
import { folderMcpTools, OwMcpError } from '@onlyworlds/sdk/mcp';
import * as fsp from 'node:fs/promises';
import { appendFileSync, realpath } from 'node:fs';
import { join } from 'node:path';

/** Entry sets by the service's own number: each a Promise of a Map path -> bytes. */
const sets = new Map();
/** Clients by the service's own number. */
const clients = new Map();
/** The tools over the ready worlds' clients (none held: an empty list, spec §2e). */
let tools = folderMcpTools([]);
let slowSnapshotMs = 0;

const codePoint = (a, b) => {
  // Order by code point, as the SDK's reader returns its entries.
  const ia = a[Symbol.iterator](), ib = b[Symbol.iterator]();
  for (;;) {
    const x = ia.next(), y = ib.next();
    if (x.done || y.done) return x.done === y.done ? 0 : x.done ? -1 : 1;
    const d = x.value.codePointAt(0) - y.value.codePointAt(0);
    if (d) return d;
  }
};
const asEntries = (map) => [...map.entries()].sort((a, b) => codePoint(a[0], b[0])).map(([path, data]) => ({ path, data }));

/** Test build only (spec §7.14, §8.3): keep each file open a moment after reading it, and log when. */
let holdOpenMs = 0, holdOpenLog = null;
const stamp = () => new Date().toISOString();
function holdOpen(ms, log) {
  holdOpenMs = ms;
  holdOpenLog = log;
}

/** The start of a files read's error when the set it starts from failed or is not there. */
const BASE_FAILED = 'base failed: ';

/** The world is not as it was when the read began: it is read again. */
class Changed extends Error {}
/** A link where a folder or file of the world should be: the reader follows none (tool-layer.md).
 *  `ids`: nothing but the file's number said so, and its drive numbers it so each time it is opened. */
class Linked extends Changed {
  constructor(path, ids = false) {
    super('a link, or something put in its place meanwhile, where the world has a folder or file: ' + path);
    this.ids = ids;
  }
}
/** Not there (any more). */
const isGone = (e) => !!e && (e.code === 'ENOENT' || e.code === 'ENOTDIR');

const idOf = (st) => `${st.dev}:${st.ino}`;
const realpathNative = (p) => new Promise((ok, no) => realpath.native(p, (e, r) => (e ? no(e) : ok(r))));
/** One path as Windows also spells it: `\\?\C:\x` is `C:\x`, `\\?\UNC\s\x` is `\\s\x`. Letters' case aside. */
const spelled = (p) => join(p).replace(/^\\\\\?\\UNC\\/i, '\\\\').replace(/^\\\\\?\\/, '').toLowerCase();
const samePath = (a, b) => spelled(a) === spelled(b);

/** Every part of a file's path in the world, from the top down to the file (the world's own folder is the
 *  part `''`), looked at without following it and through it: a link anywhere is Linked, and so is a
 *  part whose lstat and stat ids differ (gate 2, G2-M1: libuv's lstat does not report a junction to a `\\?\Volume{...}` path as a link, and
 *  follows it, so the two agree there; the realpath test below catches that one). */
async function partsUnlinked(folder, parts) {
  const ids = [];
  let p = folder;
  for (const part of parts) {
    p = join(p, part);
    const l = await fsp.lstat(p, { bigint: true });
    if (l.isSymbolicLink()) throw new Linked(p);
    const s = await fsp.stat(p, { bigint: true });
    if (idOf(l) !== idOf(s)) throw new Linked(p);
    ids.push(idOf(l));
  }
  return ids;
}

/** Folders on a drive that numbers an open file otherwise than the same file by its path (some network
 *  and cloud drives): there the two are not compared. Learned by a whole read (`wholeUnlinked`). */
const otherIds = new Set();
/** Whether that is so of one file: opened again, its number by its path (`byPath`) is the same before and
 *  after, and the open file's is another. A file made anew by a save, removed and written, is not so. */
async function numbersOpenOtherwise(path, byPath) {
  const fh = await fsp.open(path, 'r');
  try {
    return idOf(await fh.stat({ bigint: true })) !== byPath && idOf(await fsp.stat(path, { bigint: true })) === byPath;
  } finally {
    await fh.close();
  }
}

/** Folders the system has given a final path for. */
const finalOnce = new Set();
/** Whether the system says the world's folder is where it is asked for: false on a drive that gives no
 *  final path, Linked when the folder, or one above it, is now a link (the service names the folder by
 *  its final path). One that had a final path before and has none now is no such drive: the read fails. */
async function givesFinalPath(folder) {
  let real;
  try { real = await realpathNative(folder); } catch (e) {
    if (finalOnce.has(folder)) throw e;
    await fsp.lstat(folder); // not there at all is another thing: this throws
    return false;
  }
  if (!samePath(real, folder)) throw new Linked(folder);
  finalOnce.add(folder);
  return true;
}

/** One file of a world, read as the reader would: through no link on its path (gate 1, D-M1; gate 2,
 *  G2-M1). The file that was opened must be the one at its own place in the world: the system's own
 *  final path of it (`realpath.native`) is the path as spelled, letters' case aside (a junction or
 *  mount point anywhere makes it another), no part of the path is a link, and the file there has the
 *  opened one's id. So a link that is there is seen, and so is one that was there when the file was
 *  opened and is gone again. Where the drive gives no final path (`final` false) the parts, the world's
 *  own folder with them, are looked at before the file is opened too, and must be the same after. What is
 *  left is a link put in, taken out and put in again between single steps of one file's reading; Node
 *  offers nothing to close that. */
async function readUnlinked(folder, rel, final) {
  const parts = rel.split('/');
  const path = join(folder, ...parts);
  const looked = final ? parts : ['', ...parts];
  const before = final ? null : await partsUnlinked(folder, looked);
  const fh = await fsp.open(path, 'r');
  try {
    if (holdOpenLog) appendFileSync(holdOpenLog, `open ${path} ${stamp()}\n`);
    const st = await fh.stat({ bigint: true });
    if (final && !samePath(await realpathNative(path), path)) throw new Linked(path);
    const after = await partsUnlinked(folder, looked);
    if (before && after.join('|') !== before.join('|')) throw new Linked(path);
    const byPath = after[after.length - 1];
    if (idOf(st) !== byPath && !otherIds.has(folder)) throw new Linked(path, await numbersOpenOtherwise(path, byPath));
    const data = await fh.readFile();
    if (holdOpenMs) await new Promise((r) => setTimeout(r, holdOpenMs));
    return new Uint8Array(data);
  } finally {
    await fh.close();
    if (holdOpenLog) appendFileSync(holdOpenLog, `closed ${path} ${stamp()}\n`);
  }
}

/** Of files that were gone when their turn came, those that are there again. Throws when the world's own folder
 *  is not there. A folder renamed away takes its files with it, and once it is back nothing says so: a watch on
 *  a folder does not tell of its own name. So the folder is looked at on both sides of its files. */
async function thereAgain(folder, paths) {
  await fsp.lstat(folder);
  const there = await Promise.all(paths.map((rel) => fsp.lstat(join(folder, ...rel.split('/'))).then(() => true, (e) => {
    if (isGone(e)) return false;
    throw e;
  })));
  await fsp.lstat(folder);
  return paths.filter((_, i) => there[i]);
}

/** How many times a read of a world that changed meanwhile starts again before it fails (the service tries
 *  later), and how many times a file that is there again is read again. */
const WHOLE_TRIES = 5;
/** Files read side by side in a whole read (one at a time when the test build holds files open). */
const WHOLE_WIDTH = 32;

/** The files of a world folder that the SDK's reader collects, by name and unread: `world.json`, and the
 *  `.json` files two folders deep under `elements` and `spatial`, a top-level name in another case with them
 *  (the source then calls it misnamed). What a name means is asked of the SDK (`foldName`, `countsPath`).
 *  Listed here and not by `entriesFromDirectory`, since that reads every file as well (from 4.289.0 by open
 *  file), and the files are read by `readUnlinked`. test/anywhere/whole-read.test.mjs holds the two lists
 *  against each other. A link is neither a folder nor a file here, so none is followed. */
async function listFiles(folder) {
  const out = [];
  const walk = async (dir, prefix, depth) => {
    for (const d of await fsp.readdir(dir, { withFileTypes: true })) {
      if (d.name.startsWith('.')) continue;
      const rel = prefix ? `${prefix}/${d.name}` : d.name;
      const top = depth === 0 ? foldName(d.name) : '';
      if (d.isDirectory() && depth < 2 && (depth > 0 || top === 'elements' || top === 'spatial')) await walk(join(dir, d.name), rel, depth + 1);
      else if (d.isFile() && (top === 'world.json' || (depth === 2 && countsPath('elements/character/' + d.name)))) out.push(rel);
    }
  };
  await walk(folder, '', 0);
  return out.sort(codePoint);
}

const dirOf = (rel) => rel.slice(0, Math.max(0, rel.lastIndexOf('/')));
const fileOf = (rel) => rel.slice(rel.lastIndexOf('/') + 1);

/** A file was gone when its turn came: deleted, or renamed, and then its element stands under a name nobody has
 *  listed yet. So the folder is listed again. What is read and not there any more goes (a renamed file read
 *  under its old name would be there twice); what to read next comes back: the ones that are there again, and
 *  the new names. That a file is gone is asked of the file, never read from the list, which a folder renamed
 *  away for a moment leaves short; and what was read stays while its folder is away itself, for the same reason,
 *  unless the file is listed in another folder now. A new name that differs from an old one in its letters'
 *  case alone is the same file, on a drive that knows no case. */
async function listedSince(folder, map, gone) {
  const names = new Set(await listFiles(folder).catch((e) => {
    throw isGone(e) ? new Changed('a folder went while the world was listed again: ' + String(e.path ?? folder)) : e;
  }));
  const fresh = [...names].filter((rel) => !map.has(rel));
  const freshAnyCase = new Set(fresh.map((rel) => rel.toLowerCase())), freshFiles = new Set(fresh.map(fileOf));
  // a file found by an earlier list and gone at its own turn is in `gone` alone
  const asked = [...new Set([...map.keys(), ...gone])].filter((rel) => gone.has(rel) || !names.has(rel));
  const there = new Set(await thereAgain(folder, asked));
  const dirs = new Set(await thereAgain(folder, [...new Set(asked.filter((rel) => !there.has(rel)).map(dirOf))].filter(Boolean)));
  const away = (rel) => dirOf(rel) !== '' && !dirs.has(dirOf(rel)) && !freshFiles.has(fileOf(rel));
  for (const rel of asked) {
    const renamed = !names.has(rel) && freshAnyCase.has(rel.toLowerCase());
    if (there.has(rel) ? !renamed : !gone.has(rel) && away(rel)) continue;
    map.delete(rel);
    gone.delete(rel);
  }
  return [...gone, ...[...names].filter((rel) => !map.has(rel))];
}

/** A world's folder read whole: path -> bytes, in the reader's order, a name that came meanwhile last. A file
 *  deleted since it was listed is not in it, as if the folder had been listed a moment later. One that is
 *  there again by the end was not deleted, and is read again; one that was renamed is read under its new name. */
async function readWhole(folder) {
  const final = await givesFinalPath(folder);
  const map = new Map((await listFiles(folder)).map((rel) => [rel, null]));
  const gone = new Set();
  for (let n = 1, rest = [...map.keys()]; rest.length; n++) {
    let next = 0, stop = false;
    const reader = async () => {
      while (!stop && next < rest.length) {
        const rel = rest[next++];
        try {
          map.set(rel, await readUnlinked(folder, rel, final));
          gone.delete(rel);
        } catch (e) {
          if (isGone(e)) { gone.add(rel); continue; }
          stop = true;
          throw e;
        }
      }
    };
    // every reader has ended, its file closed, before the read fails or starts again
    const ends = await Promise.allSettled(Array.from({ length: holdOpenMs ? 1 : WHOLE_WIDTH }, reader));
    const failed = ends.filter((r) => r.status === 'rejected').map((r) => r.reason);
    if (failed.length) throw failed.find((e) => e instanceof Linked && !e.ids) ?? failed.find((e) => e instanceof Linked) ?? failed[0];
    rest = gone.size ? await listedSince(folder, map, gone) : [];
    if (rest.length && n >= WHOLE_TRIES) throw new Changed('gone and there again each time it was read: ' + join(folder, rest[0]));
  }
  return map;
}

/** The same, through no link: when one was met it starts again, and the reader's list leaves it out. When
 *  every try failed by the file's number alone, the drive numbers its files otherwise: read once more
 *  without comparing it, so a world that could be read goes on being read. */
async function wholeUnlinked(folder) {
  let ids = 0;
  for (let n = 1; ; n++) {
    try {
      return await readWhole(folder);
    } catch (e) {
      if (!(e instanceof Changed)) throw e;
      if (e.ids) ids++;
      if (n < WHOLE_TRIES) continue;
      if (ids < n || otherIds.has(folder)) throw e;
      otherIds.add(folder);
    }
  }
}

const ops = {
  init(m) {
    if (m.holdOpenMs > 0 && m.readsLog) holdOpen(m.holdOpenMs, m.readsLog);
    slowSnapshotMs = m.slowSnapshotMs > 0 ? m.slowSnapshotMs : 0;
    return {};
  },
  // 1. The reader's own test, asked of new paths.
  counts(m) {
    return {
      counts: m.paths.map((p) => {
        try { return countsPath(p); } catch { return null; }
      }),
    };
  },
  // 2. A folder read whole into entries, through no link.
  async whole(m) {
    const p = wholeUnlinked(m.folder);
    sets.set(m.set, p);
    try {
      const map = await p;
      return { paths: [...map.keys()] };
    } catch (e) {
      sets.delete(m.set);
      throw e;
    }
  },
  // 3. Files already among a world's entries (or settled new ones), read again by Node's own reading,
  //    through no link (the reader's own rule: it follows none);
  //    the ones that are not there are taken out, a read that fails otherwise keeps the old entry.
  //    With the world's own folder away nothing is taken out: it fails, and the service reads whole later.
  async files(m) {
    const results = {};
    const p = (async () => {
      // a files read that fails only because the set it starts from failed says so (gate 3, G3-S1:
      // the service counts that set's failure, not this one)
      let base;
      try {
        base = await sets.get(m.base);
      } catch (e) {
        throw new Error(BASE_FAILED + m.base + ': ' + String((e && e.message) || e));
      }
      if (!base) throw new Error(BASE_FAILED + 'no base set ' + m.base);
      const map = new Map(base);
      let final = true, linked = false;
      try { final = await givesFinalPath(m.folder); } catch (e) {
        if (!(e instanceof Linked)) throw e;
        linked = true;
      }
      for (let n = 1, rest = m.paths; rest.length; n++) {
        const gone = [];
        await Promise.all(rest.map(async (rel) => {
          try {
            if (linked) throw new Linked(m.folder);
            map.set(rel, await readUnlinked(m.folder, rel, final));
            results[rel] = 'read';
          } catch (e) {
            // a link on the path is served as a whole read serves it: not there
            if (e instanceof Linked || isGone(e)) { map.delete(rel); results[rel] = 'gone'; }
            else results[rel] = 'failed';
            if (isGone(e)) gone.push(rel);
          }
        }));
        rest = gone.length && n < WHOLE_TRIES ? await thereAgain(m.folder, gone) : [];
      }
      return map;
    })();
    sets.set(m.set, p);
    try {
      const map = await p;
      return { results, paths: [...map.keys()] };
    } catch (e) {
      sets.delete(m.set);
      throw e;
    }
  },
  // A set made from another with some paths' entries taken from a third (an old entry put back).
  async derive(m) {
    const p = (async () => {
      const base = await sets.get(m.base), from = await sets.get(m.from);
      if (!base || !from) throw new Error('no such set');
      const map = new Map(base);
      for (const rel of m.paths) {
        if (from.has(rel)) map.set(rel, from.get(rel)); else map.delete(rel);
      }
      return map;
    })();
    sets.set(m.set, p);
    const map = await p;
    return { paths: [...map.keys()] };
  },
  // 4 and 5. A client over a set's entries, its read report whole, and its world's id and name by list_worlds.
  async client(m) {
    const map = await sets.get(m.set);
    if (!map) throw new Error('no set ' + m.set);
    let report = null;
    const client = new OwV2Client({ fetch: folderFetch(asEntries(map), { onRead: (r) => { report = r; } }) });
    try { await client.getWorld(); } catch { /* the report says why */ }
    let id = null, name = null;
    if (report && report.world) {
      const r = await folderMcpTools([{ client }]).callTool('list_worlds', {});
      const row = r && r.structuredContent && Array.isArray(r.structuredContent.data) ? r.structuredContent.data[0] : null;
      if (row) { id = row.id ?? null; name = row.name ?? null; }
    }
    clients.set(m.client, client);
    if (slowSnapshotMs) await new Promise((r) => setTimeout(r, slowSnapshotMs));
    return { report, id, name };
  },
  // 6. The tools over the ready worlds' clients.
  tools(m) {
    tools = folderMcpTools(m.clients.map((c) => {
      const client = clients.get(c);
      if (!client) throw new Error('no client ' + c);
      return { client };
    }));
    return {};
  },
  // 7. One tool call or one resource read, and its result back.
  async call(m) {
    const t = tools;
    return { result: await t.callTool(m.tool, m.arguments ?? undefined) };
  },
  async read(m) {
    const t = tools;
    try {
      return { result: await t.readResource(m.uri) };
    } catch (e) {
      if (e instanceof OwMcpError) return { threw: { code: e.code, message: e.message } };
      throw e;
    }
  },
  // What the program carries (spec §2e): read at build time.
  lists() {
    return { tools: tools.tools, resources: tools.resources, resourceTemplates: tools.resourceTemplates };
  },
  free(m) {
    for (const s of m.sets ?? []) sets.delete(s);
    for (const c of m.clients ?? []) clients.delete(c);
    return {};
  },
};

function send(obj) {
  process.stdout.write(JSON.stringify(obj) + '\n');
}

async function handle(line) {
  let m;
  try { m = JSON.parse(line); } catch { return; }
  const op = ops[m.op];
  if (!op) return send({ id: m.id, ok: false, error: { message: 'unknown op ' + m.op } });
  try {
    send({ id: m.id, ok: true, r: await op(m) });
  } catch (e) {
    send({ id: m.id, ok: false, error: { message: String(e && e.message || e), code: e && e.code } });
  }
}

let buf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buf += chunk;
  let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i);
    buf = buf.slice(i + 1);
    if (line.trim()) handle(line);
  }
});
// The service is gone: so is the child.
process.stdin.on('end', () => process.exit(0));
