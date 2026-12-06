// The list the bridge answers (tools/list, resources, templates), taken from the tool layer at
// build time and carried in the program (spec §2e).
import { folderMcpTools } from '@onlyworlds/sdk/mcp';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
export function genLists(out = join(here, '..', 'out', 'gen', 'lists.json')) {
  const t = folderMcpTools([]);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify({ tools: t.tools, resources: t.resources, resourceTemplates: t.resourceTemplates, schemaVersion: t.schemaVersion }));
  return out;
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) console.log(genLists());
