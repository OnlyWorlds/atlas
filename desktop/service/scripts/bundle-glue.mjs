// The glue and the SDK made into one file (spec §2f).
import { build } from 'esbuild';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
export const GLUE_NAME = 'onlyworlds-service.mjs';

const OPTIONS = {
  entryPoints: [join(here, '..', 'src', 'glue', 'glue.js')],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  legalComments: 'none',
  logLevel: 'warning',
};

export async function bundleGlue(outFile) {
  await build({ ...OPTIONS, outfile: outFile });
  return outFile;
}

/** The files that really are in it, for the list of licences (desktop/scripts/licenses.mjs): paths from the service's folder. */
export async function bundledModules() {
  const { metafile } = await build({ ...OPTIONS, absWorkingDir: join(here, '..'), outfile: GLUE_NAME, write: false, metafile: true });
  return Object.values(metafile.outputs).flatMap((o) => Object.entries(o.inputs).filter(([, i]) => i.bytesInOutput > 0).map(([path]) => path));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  console.log(await bundleGlue(process.argv[2] ?? join(here, '..', 'out', 'glue', GLUE_NAME)));
}
