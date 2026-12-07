// The hooks, read (the bundle job, §2b, §8.9; B4, B4b, B7's read parts). What can be told from the
// text of desktop/src-tauri/nsis/hooks.nsh without running an installer: the order of each hook's
// steps, the verbs it runs and how, and what it may remove. The hooks run on the runner only
// (bundle/runner/), where B3 to B8 read what they do.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { DESKTOP, read, json } from '../lib.mjs';

const text = read(join(DESKTOP, 'src-tauri', 'nsis', 'hooks.nsh'));
const code = text.split(/\r?\n/).map((l) => l.replace(/^\s*;.*$/, '')).join('\n');

/** The body of one macro, by name. */
function macro(name) {
  const m = new RegExp(`!macro ${name}\\b[^\\n]*\\n([\\s\\S]*?)!macroend`).exec(code);
  assert.ok(m, `no macro ${name}`);
  return m[1];
}
/** Each macro a body inserts, expanded (so a step inside a helper counts where the helper is inserted). */
function expand(body, depth = 0) {
  if (depth > 6) return body;
  return body.replace(/!insertmacro (OW_\w+)[^\n]*/g, (_, n) => expand(macro(n), depth + 1));
}

test('the template names the hooks file and stays as it is', () => {
  const conf = json(join(DESKTOP, 'src-tauri', 'tauri.conf.json'));
  assert.equal(conf.bundle.windows.nsis.installerHooks, 'nsis/hooks.nsh');
  assert.equal(conf.bundle.windows.nsis.template, 'nsis/installer.nsi');
});

test('B4b: in each of PREINSTALL and PREUNINSTALL the app check comes before any verb, rename or release', () => {
  for (const hook of ['NSIS_HOOK_PREINSTALL', 'NSIS_HOOK_PREUNINSTALL']) {
    const body = expand(macro(hook));
    const check = body.indexOf('!insertmacro CheckIfAppIsRunning "$INSTDIR\\${MAINBINARYNAME}.exe" "${PRODUCTNAME}"');
    assert.ok(check >= 0, `${hook}: the template's own app check`);
    for (const step of ['nsExec::', 'Rename ', 'Delete ', 'RMDir']) {
      const at = body.indexOf(step);
      if (at >= 0) assert.ok(check < at, `${hook}: ${step} before the app check`);
    }
  }
});

test('§8.9: every verb a hook runs is the installed service\'s own file, by nsExec::ExecToStack; no other way to run a program, no plugin of our own', () => {
  assert.equal(/\bExec(Wait|Shell|ShellWait)?\b/.test(code.replace(/nsExec::ExecToStack/g, '')), false, 'Exec, ExecWait or ExecShell');
  for (const m of code.matchAll(/nsExec::(\w+)\s+'([^']*)'/g)) {
    assert.equal(m[1], 'ExecToStack');
    assert.match(m[2], /^"\$INSTDIR\\\$\{OW_SERVICE\}" /);
  }
  // a plugin's call stands outside quotes (the DLL names inside a System::Call string are not plugins)
  const unquoted = code.replace(/'[^'\n]*'|"[^"\n]*"|`[^`\n]*`/g, '""');
  const plugins = new Set([...unquoted.matchAll(/\b(\w+)::\w+/g)].map((m) => m[1]));
  assert.deepEqual([...plugins].sort(), ['System', 'nsExec'], 'plugins: System (the template\'s) and nsExec only');
  assert.equal(/RunAsUser|MessageBox|SetRebootFlag|\/REBOOTOK|ReadEnvStr|ExpandEnvStrings/.test(code), false, 'no dialog, no restart, no environment read, no RunAsUser');
});

test('B4: the hooks start the service only by `launch`, never `start`; nothing is ended by name or force', () => {
  const verbs = [...code.matchAll(/OW_Verb "([^"]+)"/g), ...code.matchAll(/\$\{OW_SERVICE\}" ([a-z -]+)'/g)].map((m) => m[1].trim());
  assert.ok(verbs.includes('launch'));
  assert.equal(verbs.some((v) => /^start\b/.test(v)), false, `a start among ${verbs}`);
  for (const v of verbs) assert.ok(['status', 'quit', 'launch', 'connect release', 'connect release --service-running', 'connect restore'].includes(v), `an unknown verb ${v}`);
  assert.equal(/taskkill|TerminateProcess|KillProc|RmShutdown/i.test(code), false);
});

test('B4: launch only after a service was found running, or when restore said launch; never when elevated', () => {
  const post = macro('NSIS_HOOK_POSTINSTALL');
  assert.ok(post.indexOf('OW_Verb "connect restore"') < post.indexOf('OW_Verb "launch"'));
  assert.match(post, /OW_Holds \$2 \$1 '"launch":true'/);
  assert.match(post, /\$\{If\} \$OwFoundRunning = 1/);
  assert.match(post, /!insertmacro OW_Elevated \$3\s+\$\{If\} \$3 = 1\s+DetailPrint[^\n]+\s+\$\{Else\}\s+!insertmacro OW_Verb "launch"/);
});

test('B7: connect release only outside update mode; the release before the quit', () => {
  const pre = macro('NSIS_HOOK_PREUNINSTALL');
  const rel = pre.indexOf('connect release');
  const guard = pre.lastIndexOf('${If} $UpdateMode <> 1', rel);
  assert.ok(guard >= 0 && guard < rel, 'release under ${If} $UpdateMode <> 1');
  assert.equal(pre.slice(guard, rel).includes('${EndIf}'), false, 'still inside that If when release runs');
  assert.ok(rel < pre.indexOf('OW_FreeTheFiles'), 'release before quit, wait and rename');
  assert.equal(/connect release/.test(macro('NSIS_HOOK_PREINSTALL') + macro('NSIS_HOOK_POSTINSTALL')), false);
});

test('B7: the data folder goes only with the box, outside update mode, by its own path; nothing above or beside it', () => {
  const removes = [...code.matchAll(/^\s*(RMDir|Delete)\b[^\n]*/gm)].map((m) => m[0].trim());
  assert.deepEqual(removes, ['RMDir /r "$LOCALAPPDATA\\OnlyWorlds\\service"']);
  const post = macro('NSIS_HOOK_POSTUNINSTALL');
  assert.match(post, /\$\{If\} \$DeleteAppDataCheckboxState = 1\s+\$\{AndIf\} \$UpdateMode <> 1\s+SetShellVarContext current\s+RMDir \/r "\$LOCALAPPDATA\\OnlyWorlds\\service"/);
});

test('B4c: a rename that fails is undone, then stops the install or the uninstall with a line in the details', () => {
  const ren = macro('OW_RenameAside');
  assert.match(ren, /OW_Aside \$\{OW_SERVICE\}[\s\S]*OW_Aside \$\{OW_NODE\}/, 'the service first, node.exe second');
  assert.match(ren, /Rename "\$INSTDIR\\\$R5" "\$INSTDIR\\\$\{OW_SERVICE\}"/, 'the first renamed back');
  const pre = macro('NSIS_HOOK_PREINSTALL');
  assert.match(pre, /\$\{If\} \$R4 = 0\s+DetailPrint[^\n]+\s+Abort/);
  const un = macro('NSIS_HOOK_PREUNINSTALL');
  assert.match(un, /\$\{If\} \$R4 = 0[\s\S]*OW_Verb "connect restore"[\s\S]*DetailPrint[^\n]+\s+Abort/);
});
