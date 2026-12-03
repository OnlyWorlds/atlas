// `npm run start:test` (§2c): starts the test build's exe, the file LAUNCH.md's
// `test exe` names, with this process's environment (OW_DESKTOP_TEST_GRANT,
// OW_DESKTOP_DEBUG_PORT, OW_DESKTOP_DATA_DIR, ...), and waits for it.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const exe = join(dirname(fileURLToPath(import.meta.url)), '..', 'out', 'test', 'OnlyWorlds-test.exe');
if (!existsSync(exe)) {
  console.error(`not built: ${exe} (npm run build:test)`);
  process.exit(1);
}
const child = spawn(exe, process.argv.slice(2), { stdio: 'inherit', env: process.env });
child.on('exit', (code) => process.exit(code ?? 1));
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => child.kill());
