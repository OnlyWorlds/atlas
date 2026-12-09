// Makes S1's answer key again (spec §6, S1; §2e): every call of an input key answered by the SDK's
// tool layer on the practice world, the way the service's own glue answers it, written as a new key.
// It lives in desktop/service/scripts/ beside gen-lists.mjs and resolves `@onlyworlds/sdk` from
// the service's own node_modules, so the key it writes is the one of the SDK installed there.
//
//   node scripts/make-s1-key.mjs --out <new key> [--in <key>] [--world <folder>]
//
// --in defaults to test/fixtures/s1-calls.json, --world to test/fixtures/practice-world/. The input
// is only read: --out may not name it. From the input it takes each call's label, method and params,
// and the file's `world` and `planted` as they are; each call's `answer` or `error` is made anew.
//
// What it mirrors, and nothing more (no path of its own):
// - tools/list, resources/list, resources/templates/list: the lists the bridge carries, made by
//   gen-lists.mjs from `folderMcpTools([])` at build time (bridge/mod.rs answers each from them).
// - the world: glue.js's `whole` (entriesFromDirectory), then its `client` (the entries sorted by
//   code point, folderFetch with onRead, getWorld, list_worlds on a tool layer of that client alone),
//   then its `tools` (folderMcpTools over that one client).
// - tools/call: glue.js's `call`, `callTool(name, arguments ?? undefined)`; the bridge passes a
//   missing `arguments` as null.
// - resources/read: glue.js's `read`, `readResource(uri)`; an OwMcpError it throws is the call's
//   `error`, `{code, message}`, with a code that is not a number written as 0, as calls.rs reads
//   it (S1 meets a 0 with -32603).
// Every result goes through JSON as the glue's answer line does (JSON.stringify, then parsed), so a
// key keeps the SDK's own key order and drops what JSON drops.
import { OwV2Client } from '@onlyworlds/sdk';
import { folderFetch, entriesFromDirectory } from '@onlyworlds/sdk/folder';
import { folderMcpTools, OwMcpError } from '@onlyworlds/sdk/mcp';
import { readFileSync, writeFileSync, realpathSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const service = join(here, '..');

function args(argv) {
  const o = { in: join(service, 'test', 'fixtures', 's1-calls.json'), world: join(service, 'test', 'fixtures', 'practice-world'), out: null };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--in' || k === '--world' || k === '--out') o[k.slice(2)] = argv[++i];
    else throw new Error(`unknown argument ${k}`);
  }
  if (!o.out) throw new Error('--out <new key> is required');
  return o;
}

// glue.js's order of entries: by code point, as entriesFromDirectory returns them.
const codePoint = (a, b) => {
  const ia = a[Symbol.iterator](), ib = b[Symbol.iterator]();
  for (;;) {
    const x = ia.next(), y = ib.next();
    if (x.done || y.done) return x.done === y.done ? 0 : x.done ? -1 : 1;
    const d = x.value.codePointAt(0) - y.value.codePointAt(0);
    if (d) return d;
  }
};
const asEntries = (map) => [...map.entries()].sort((a, b) => codePoint(a[0], b[0])).map(([path, data]) => ({ path, data }));

const throughJson = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

export async function makeKey({ input, world }) {
  // glue.js `whole`
  const map = new Map((await entriesFromDirectory(world)).map((e) => [e.path, e.data]));
  // glue.js `client`
  let report = null;
  const client = new OwV2Client({ fetch: folderFetch(asEntries(map), { onRead: (r) => { report = r; } }) });
  try { await client.getWorld(); } catch { /* the report says why */ }
  if (!report || !report.world) throw new Error(`the world did not read: ${JSON.stringify(report)}`);
  const lw = await folderMcpTools([{ client }]).callTool('list_worlds', {});
  const row = lw && lw.structuredContent && Array.isArray(lw.structuredContent.data) ? lw.structuredContent.data[0] : null;
  const worldId = row ? row.id ?? null : null;
  // glue.js `tools`, and gen-lists.mjs's lists
  const tools = folderMcpTools([{ client }]);
  const lists = throughJson((({ tools: t, resources, resourceTemplates }) => ({ tools: t, resources, resourceTemplates }))(folderMcpTools([])));

  const calls = [];
  for (const c of input.calls) {
    const p = c.params ?? {};
    let answer, error;
    switch (c.method) {
      case 'tools/list': answer = { tools: lists.tools }; break;
      case 'resources/list': answer = { resources: lists.resources }; break;
      case 'resources/templates/list': answer = { resourceTemplates: lists.resourceTemplates }; break;
      case 'tools/call': {
        const name = p.name;
        const a = p.arguments === undefined ? null : throughJson(p.arguments);
        answer = throughJson(await tools.callTool(name, a ?? undefined));
        break;
      }
      case 'resources/read':
        try {
          answer = throughJson(await tools.readResource(p.uri));
        } catch (e) {
          if (!(e instanceof OwMcpError)) throw new Error(`${c.label}: the tool layer threw what the glue does not pass back: ${e && e.stack || e}`);
          error = { code: typeof e.code === 'number' ? e.code : 0, message: e.message };
        }
        break;
      default:
        throw new Error(`${c.label}: method ${c.method} is not one S1 sends through the tool layer`);
    }
    // the call as the input has it, its answer or error in the place the input gave it
    const out = {};
    let placed = false;
    for (const k of Object.keys(c)) {
      if (k === 'answer' || k === 'error') {
        if (!placed) { if (error) out.error = error; else out.answer = answer; placed = true; }
      } else out[k] = c[k];
    }
    if (!placed) { if (error) out.error = error; else out.answer = answer; }
    calls.push(out);
  }
  const outFile = {};
  for (const k of Object.keys(input)) outFile[k] = k === 'calls' ? calls : input[k];
  return { key: outFile, worldId, report };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === realpathSync(process.argv[1])) {
  const o = args(process.argv.slice(2));
  const inPath = resolve(o.in), outPath = resolve(o.out);
  if (existsSync(outPath) && realpathSync(outPath).toLowerCase() === realpathSync(inPath).toLowerCase()) throw new Error('--out names the input key: it is never written');
  const input = JSON.parse(readFileSync(inPath, 'utf8'));
  const { key, worldId } = await makeKey({ input, world: resolve(o.world) });
  const sdk = JSON.parse(readFileSync(join(dirname(createRequire(join(service, 'package.json')).resolve('@onlyworlds/sdk/package.json')), 'package.json'), 'utf8')).version;
  if (worldId !== input.world) console.error(`note: the world reads as ${worldId}, the key names ${input.world}`);
  writeFileSync(outPath, JSON.stringify(key, null, 2) + '\n');
  console.log(`${key.calls.length} calls answered at @onlyworlds/sdk ${sdk}: ${outPath}`);
}
