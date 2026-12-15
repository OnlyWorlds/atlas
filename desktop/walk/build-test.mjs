// The Linux walk's test build: Atlas built with the shell's flag and its test door
// (`buildWeb('test')`), the shell with `--features test-build`, no bundle and no service (the
// service is Windows-only). Prints the binary's path; with an argument, also writes it to that file.
//   node walk/build-test.mjs [path-file]
import { writeFileSync } from 'node:fs';
import { buildShell, buildWeb } from '../scripts/build.mjs';

if (process.platform !== 'linux') {
  console.error('walk/build-test.mjs builds the Linux walk\'s test build; on Windows use npm run build:test');
  process.exit(1);
}
buildWeb('test');
const { built } = buildShell('test');
console.log(`built ${built}`);
if (process.argv[2]) writeFileSync(process.argv[2], built + '\n');
