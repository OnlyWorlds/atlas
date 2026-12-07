// The one shared refusal (the bundle job, §8.1): no harness runs `connect release` or `connect
// restore` unless OW_SERVICE_CLIENT_HOME and OW_SERVICE_CLIENT_PATH are both set to folders of the
// test's own, so neither verb can reach a person's real AI apps' files; and OW_SERVICE_DATA_DIR too
// (gate 1, B-S1), so neither reads or writes the person's own reconnect.json. Every harness that runs either
// verb calls `refuseClientVerb` first: the service's own (test/lib/harness.mjs, its `verb`) and the
// bundle's (desktop/bundle/test).
import { existsSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';
import { tmpdir } from 'node:os';

/** Whether `args` is one of the two verbs that write every AI app's settings at once. */
export function isClientWideVerb(args) {
  return args[0] === 'connect' && (args[1] === 'release' || args[1] === 'restore');
}

function inside(child, parent) {
  const r = relative(parent, child);
  return r !== '' && !r.startsWith('..') && !isAbsolute(r);
}

/**
 * Why `env` does not hold the test's own folders, or null when it does: each of the three
 * switches (the two client folders and the data folder) set, absolute, an existing folder, and inside the temporary folder (TEMP), never TEMP itself.
 */
export function clientSandboxProblem(env) {
  const temp = env.TEMP || process.env.TEMP || tmpdir();
  let tempReal;
  try { tempReal = realpathSync(resolve(temp)); } catch { return `TEMP (${temp}) is not a folder`; }
  for (const name of ['OW_SERVICE_CLIENT_HOME', 'OW_SERVICE_CLIENT_PATH', 'OW_SERVICE_DATA_DIR']) {
    const v = env[name];
    if (!v) return `${name} is not set`;
    if (!isAbsolute(v)) return `${name} (${v}) is not an absolute path`;
    if (!existsSync(v) || !statSync(v).isDirectory()) return `${name} (${v}) is not a folder`;
    if (!inside(realpathSync(v), tempReal)) return `${name} (${v}) is not a folder of the test's own under ${tempReal}`;
  }
  return null;
}

/** Throws, naming why, before `connect release` or `connect restore` would run outside the test's own folders. */
export function refuseClientVerb(args, env) {
  if (!isClientWideVerb(args)) return;
  const why = clientSandboxProblem(env);
  if (why) throw new Error(`refused: \`${args.join(' ')}\` runs only with OW_SERVICE_CLIENT_HOME, OW_SERVICE_CLIENT_PATH and OW_SERVICE_DATA_DIR set to folders of the test's own (${why})`);
}
