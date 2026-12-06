// The glue and the SDK made into one file (spec §2f).
import { build } from 'esbuild';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
export const GLUE_NAME = 'onlyworlds-service.mjs';

export async function bundleGlue(outFile) {
  await build({
    entryPoints: [join(here, '..', 'src', 'glue', 'glue.js')],
    outfile: outFile,
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    legalComments: 'none',
    logLevel: 'warning',
  });
  return outFile;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  console.log(await bundleGlue(process.argv[2] ?? join(here, '..', 'out', 'glue', GLUE_NAME)));
}
