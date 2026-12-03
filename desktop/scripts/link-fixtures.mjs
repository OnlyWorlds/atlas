// The copied specs read `join(__dirname, '..', 'fixtures', ...)`, a top-level
// line they keep word for word. From desktop/suite/copied/ that is
// desktop/suite/fixtures, made here as a junction to tests/fixtures, so the
// fixtures and expected.json are read where they are (P8c), never copied.
import { existsSync, lstatSync, symlinkSync, rmSync, realpathSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const link = join(here, '..', 'suite', 'fixtures');
const target = resolve(here, '..', '..', 'tests', 'fixtures');
if (existsSync(link) || (() => { try { lstatSync(link); return true; } catch { return false; } })()) {
  if (realpathSync(link) === realpathSync(target)) process.exit(0);
  rmSync(link, { recursive: false, force: true });
}
symlinkSync(target, link, 'junction');
console.log(`linked ${link} -> ${target}`);
