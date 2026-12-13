// The hooks, read (the bundle job, §2b, §8.9; B4, B4b, B7's read parts). What can be told from the
// text of desktop/src-tauri/nsis/hooks.nsh without running an installer: the order of each hook's
// steps, the verbs it runs and how, and what it may remove. The hooks run on the runner only
// (bundle/runner/), where B3 to B8 read what they do.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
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
  // every removal of a folder or of what is in it is inside the one macro that removes the data folder
  // (gate 1, A-S2), on its `dir`; the only others are the program's own file and its .ow-old, by
  // name, in the macros that set it aside for its write (the update lock, below)
  const program = ['Delete "${dir}\\${name}.ow-old"', 'Delete "${dir}\\${name}"'];
  const removes = [...code.matchAll(/^\s*(RMDir|Delete)\b[^\n]*/gm)].map((m) => m[0].trim()).filter((r) => !program.includes(r));
  assert.deepEqual(removes, ['RMDir "${dir}"', 'RMDir "${dir}\\$3"', 'Delete "${dir}\\$3"', 'RMDir /r "${dir}"']);
  for (const r of removes) assert.ok(macro('OW_RemoveDataFolder').includes(r), `${r} outside OW_RemoveDataFolder`);
  for (const m of ['OW_RemoveDataFolder', 'OW_ProgramAside', 'OW_ProgramBack', 'OW_ProgramWritten']) void macro(m);
  const outside = code.replace(/!macro (OW_ProgramAside|OW_ProgramBack|OW_ProgramWritten)\b[\s\S]*?!macroend/g, '');
  for (const p of program) assert.equal(outside.includes(p), false, `${p} outside the program's macros`);
  assert.equal(macro('OW_ProgramAside').includes(program[1]) || macro('OW_ProgramWritten').includes(program[1]), false, 'the program itself is removed only by OW_ProgramBack');
  // and that macro is inserted once, by POSTUNINSTALL, on the service's folder, with the box, outside update mode
  assert.equal((code.match(/!insertmacro OW_RemoveDataFolder/g) ?? []).length, 1);
  const post = macro('NSIS_HOOK_POSTUNINSTALL');
  assert.match(post, /\$\{If\} \$DeleteAppDataCheckboxState = 1\s+\$\{AndIf\} \$UpdateMode <> 1\s+SetShellVarContext current\s+!insertmacro OW_RemoveDataFolder "\$LOCALAPPDATA\\OnlyWorlds\\service"/);
});

test('B4c: a rename that fails is undone, then stops the install or the uninstall with a line in the details', () => {
  const ren = macro('OW_RenameAside');
  assert.match(ren, /OW_Aside \$\{OW_SERVICE\}[\s\S]*OW_Aside \$\{OW_NODE\}/, 'the service first, node.exe second');
  assert.match(ren, /Rename "\$INSTDIR\\\$R5" "\$INSTDIR\\\$\{OW_SERVICE\}"/, 'the first renamed back');
  // the failed-rename branch, with A-S1's branch for a rename back that failed cut out: it still
  // ends in a details line and an Abort (gate 1: a check this commit's A-S1 change had weakened)
  const failedBranch = (body) => {
    const from = body.indexOf('${If} $R4 = 0');
    assert.ok(from >= 0);
    let rest = body.slice(from);
    const r3 = rest.indexOf('${If} $R3 = 1');
    if (r3 >= 0) rest = rest.slice(0, r3) + rest.slice(rest.indexOf('${EndIf}', r3) + '${EndIf}'.length);
    return rest;
  };
  assert.match(failedBranch(macro('NSIS_HOOK_PREINSTALL')), /^\$\{If\} \$R4 = 0\s+DetailPrint[^\n]+\s+Abort "/);
  assert.match(failedBranch(macro('NSIS_HOOK_PREUNINSTALL')), /OW_Verb "connect restore"\s+\$\{EndIf\}\s+DetailPrint[^\n]+\s+Abort "/);
});

test('A-S1: a rename back that fails is tried again for up to 5 s, and the stop names the file left aside and its name', () => {
  const ren = macro('OW_RenameAside');
  assert.match(ren, /\$\{OW_BACK_WAIT\}/, 'the rename back has a time of its own');
  assert.match(code, /!define OW_BACK_WAIT 5000/);
  assert.match(ren, /ow_back_loop_[\s\S]*Rename "\$INSTDIR\\\$R5" "\$INSTDIR\\\$\{OW_SERVICE\}"[\s\S]*Goto ow_back_loop_/, 'tried again in a loop');
  assert.match(ren, /StrCpy \$R3 1/, 'a rename back that still fails is told to the hook');
  for (const hook of ['NSIS_HOOK_PREINSTALL', 'NSIS_HOOK_PREUNINSTALL']) {
    const body = macro(hook);
    assert.match(body, /\$\{If\} \$R3 = 1[\s\S]*Abort "[^"]*\$INSTDIR\\\$R5[^"]*\$\{OW_SERVICE\}[^"]*"/, `${hook}: the Abort names the file left aside and its name`);
  }
});

test('A-S1: at an uninstall, connect restore runs after a failed rename only when the service\'s program is in place', () => {
  const un = macro('NSIS_HOOK_PREUNINSTALL');
  const restore = un.indexOf('OW_Verb "connect restore"');
  const guard = un.lastIndexOf('${If} ${FileExists} "$INSTDIR\\${OW_SERVICE}"', restore);
  assert.ok(guard >= 0 && guard > un.indexOf('${If} $R4 = 0'), 'restore under a FileExists of the service\'s program, inside the failed-rename branch');
  assert.equal(un.slice(guard, restore).includes('${EndIf}'), false);
});

test('A-S2: the data folder\'s links go as links: the folder itself a link, the link alone; inside it, each link as a link, before RMDir /r', () => {
  assert.match(macro('NSIS_HOOK_POSTUNINSTALL'), /!insertmacro OW_RemoveDataFolder "\$LOCALAPPDATA\\OnlyWorlds\\service"/);
  const rm = macro('OW_RemoveDataFolder');
  const recursive = rm.indexOf('RMDir /r');
  assert.ok(recursive > 0, 'the folder removed whole at the end');
  const before = rm.slice(0, recursive);
  assert.ok((before.match(/& 0x400/g) ?? []).length >= 2, 'its own attributes and each entry\'s read for a reparse point before RMDir /r');
  assert.match(before, /GetFileAttributesW\(w "\$\{dir\}"\)[\s\S]*& 0x400[\s\S]*RMDir "\$\{dir\}"[\s\S]*Goto ow_data_done_/, 'the folder itself a link: the link alone, nothing inside it');
  assert.match(before, /FindFirst[\s\S]*& 0x400[\s\S]*RMDir "\$\{dir\}\\\$3"[\s\S]*Delete "\$\{dir\}\\\$3"[\s\S]*FindNext/, 'inside it, each link removed as a link');
});

test('A-N2: no details line names a fixed wait', () => {
  for (const m of code.matchAll(/DetailPrint "([^"]*)"/g)) assert.equal(/\b\d+ s\b/.test(m[1]), false, m[1]);
});

test('A-N3: a release that cannot be started at all writes its failure line too', () => {
  const pre = macro('NSIS_HOOK_PREUNINSTALL');
  assert.match(pre, /\$\{If\} \$0 == "error"\s+DetailPrint "[^"]*could not be started/, 'nsExec\'s "error" has a line of its own');
});

/** What PREUNINSTALL does with release's output: from its verb to the quit, wait and rename. */
function afterRelease() {
  const pre = macro('NSIS_HOOK_PREUNINSTALL');
  return pre.slice(pre.indexOf('OW_Verb "connect release"'), pre.indexOf('OW_FreeTheFiles'));
}

test('gate 2, note 2: kept false says the AI apps were unconnected but could not be remembered', () => {
  assert.match(afterRelease(), /OW_Holds \$2 \$1 '"kept":false'\s+\$\{If\} \$2 = 1[\s\S]*?DetailPrint "[^"]*unconnected, but[^"]*could not remember/);
});

test('gate 3, note 3: a release that crashed (an exit other than 0 or 1) keeps a plain line', () => {
  assert.match(afterRelease(), /\$\{ElseIf\} \$0 != "0"\s+\$\{AndIf\} \$0 != "1"\s+DetailPrint "[^"]*release stopped before it finished[^"]*"/);
});

test('gate 3, note 3: kept false with nothing released says it could not remember them, and not that any was unconnected', () => {
  const after = afterRelease();
  const kept = after.slice(after.indexOf('\'"kept":false\''), after.indexOf('StrCpy $3 ""'));
  // (gate 4, N5: the none-connected line also sits under an empty failed, read inside)
  const m = /OW_Holds (\$\w+) \$1 '"released":\[\]'\s+\$\{If\} \1 = 1\s+(?:!insertmacro OW_Holds (\$\w+) \$1 '"failed":\[\]'\s+\$\{If\} \2 = 1\s+)?DetailPrint "([^"]*)"\s+(?:\$\{EndIf\}\s+)?\$\{Else\}\s+DetailPrint "([^"]*)"/.exec(kept);
  assert.ok(m, 'an empty released read under kept false, a line for each case');
  assert.match(m[3], /could not remember them/, 'nothing released: could not remember them');
  assert.doesNotMatch(m[3], /were unconnected/, 'nothing released: no word of any unconnected');
  assert.match(m[4], /were unconnected, but[^"]*could not remember them/, 'something released: as before');
});

test('gate 4, N5: nothing released, a client failed and kept false: no line says no AI app was connected, the client is named', () => {
  // {"released":[],"failed":[{"client":"codex",…}],"kept":false}: one AI app was connected and could
  // not be unconnected, so "No AI app was connected" is said only when failed is empty too
  const after = afterRelease();
  const kept = after.slice(after.indexOf('\'"kept":false\''), after.indexOf('StrCpy $3 ""'));
  const none = kept.indexOf('No AI app was connected');
  assert.ok(none >= 0, 'the line for none connected, under kept false');
  const m = /OW_Holds (\$\w+) \$1 '"released":\[\]'\s+\$\{If\} \1 = 1\s+!insertmacro OW_Holds (\$\w+) \$1 '"failed":\[\]'\s+\$\{If\} \2 = 1\s+DetailPrint "No AI app was connected/.exec(kept);
  assert.ok(m, 'the none-connected line only under an empty released and an empty failed, both read');
  assert.match(after.slice(after.indexOf('StrCpy $3 ""')), /DetailPrint "These AI apps could not be unconnected: \$3/, 'the client named after');
});

test('gate 2, note 2: a client in failed is named, whatever the exit (a partial failure exits 0)', () => {
  const after = afterRelease();
  for (const [client, shown] of [['claude-code', 'Claude Code'], ['codex', 'Codex'], ['claude-desktop', 'Claude Desktop']]) {
    assert.match(after, new RegExp(`OW_Holds \\$2 \\$1 '\\{"client":"${client}"'[\\s\\S]*?${shown}`), `${client} read from failed and named`);
  }
  assert.match(after, /DetailPrint "These AI apps could not be unconnected: \$3/);
  // read from the output alone: no line of note 2 sits under a test of the exit code; the only tests
  // of the exit are nsExec's "error" and (gate 3, note 3) a release that crashed
  const exitTests = [...after.matchAll(/\$\{(If|ElseIf|AndIf)\} \$0 ([^\n]+)/g)].map((m) => `${m[1]} ${m[2].trim()}`);
  assert.deepEqual(exitTests, ['If == "error"', 'ElseIf != "0"', 'AndIf != "1"'], 'the only tests of the exit: a release that could not start, one that crashed');
});

// R7 (the runner's third run): P18 found HKCU\Software\onlyworlds after the uninstall, made by the
// install (writing the product key below it makes it) and never removed. The uninstaller now removes
// it only when it holds no key and no value (Ask 2d's "never the manufacturer key above it" kept for
// every key that holds anything): read in the template, and in the shipped installer's generated
// script when one is built.
test('R7: the uninstaller removes the manufacturer key only when it holds no key and no value, after its own key, outside update mode', () => {
  const scripts = [['the template', join(DESKTOP, 'src-tauri', 'nsis', 'installer.nsi')]];
  const generated = join(DESKTOP, 'out', 'installer', 'installer.nsi');
  if (existsSync(generated)) scripts.push(['the shipped installer\'s generated script', generated]);
  for (const [name, file] of scripts) {
    const lines = read(file).split(/\r?\n/).map((l) => l.replace(/^\s*;.*$/, ''));
    const start = lines.findIndex((l) => /^Section Uninstall\b/.test(l));
    const end = lines.findIndex((l, i) => i > start && /^SectionEnd\b/.test(l));
    assert.ok(start >= 0 && end > start, `${name}: its uninstall section`);
    const un = lines.slice(start, end);
    const at = (re) => un.findIndex((l) => re.test(l));
    // every removal of the manufacturer key is the empty-only one
    const manu = un.map((l, i) => [l.trim(), i]).filter(([l]) => /^DeleteRegKey\b.*"\$\{MANUKEY\}"/.test(l));
    for (const [l] of manu) assert.match(l, /^DeleteRegKey \/ifempty (SHCTX|HKCU) "\$\{MANUKEY\}"$/, `${name}: ${l}`);
    for (const root of ['SHCTX', 'HKCU']) {
      const del = at(new RegExp(`^\\s*DeleteRegKey /ifempty ${root} "\\$\\{MANUKEY\\}"\\s*$`));
      assert.ok(del >= 0, `${name}: the manufacturer key removed from ${root} when empty`);
      const own = at(new RegExp(`^\\s*DeleteRegKey ${root} "\\$\\{MANUPRODUCTKEY\\}"`));
      assert.ok(own >= 0 && own < del, `${name}: ${root}: its own key first`);
      // by hand too: no subkey and no value, read just before
      const between = un.slice(own, del).join('\n');
      const k = new RegExp(`EnumRegKey (\\$\\w+) ${root} "\\$\\{MANUKEY\\}" 0`).exec(between);
      const v = new RegExp(`EnumRegValue (\\$\\w+) ${root} "\\$\\{MANUKEY\\}" 0`).exec(between);
      assert.ok(k && v, `${name}: ${root}: its first subkey and first value read`);
      const cond = between.slice(Math.max(k.index, v.index));
      assert.ok(cond.includes(`\${If} ${k[1]} == ""`) || cond.includes(`\${AndIf} ${k[1]} == ""`), `${name}: ${root}: removed only with no subkey`);
      assert.ok(cond.includes(`\${If} ${v[1]} == ""`) || cond.includes(`\${AndIf} ${v[1]} == ""`), `${name}: ${root}: removed only with no value`);
      // outside update mode: inside the ${If} $UpdateMode <> 1 that holds its own key's removal
      const mode = un.slice(0, own).map((l, i) => [l, i]).filter(([l]) => /\$\{If\} \$UpdateMode <> 1/.test(l)).pop();
      assert.ok(mode, `${name}: ${root}: under a test of update mode`);
      let depth = 0;
      for (let i = mode[1]; i <= del; i++) {
        if (/^\s*\$\{If\}/.test(un[i])) depth += 1;
        if (/^\s*\$\{EndIf\}/.test(un[i])) depth -= 1;
        assert.ok(depth >= 1 || i === mode[1], `${name}: ${root}: still inside the update-mode test at line ${start + i + 1}`);
      }
    }
  }
});

// The update lock (b12-update-lock.test.mjs runs the macros): the program is renamed aside to
// <name>.ow-old right before its write and the old one removed right after, or put back when the
// install fails; in the template and in the shipped installer's generated script when one is built.
test('the update lock: the program set aside before its write, removed after it, put back when the install fails, and removed by the uninstall', () => {
  const scripts = [['the template', join(DESKTOP, 'src-tauri', 'nsis', 'installer.nsi')]];
  const generated = join(DESKTOP, 'out', 'installer', 'installer.nsi');
  if (existsSync(generated)) scripts.push(['the shipped installer\'s generated script', generated]);
  const exe = '"$INSTDIR" "${MAINBINARYNAME}.exe"';
  for (const [name, file] of scripts) {
    const lines = read(file).split(/\r?\n/).map((l) => l.replace(/^\s*;.*$/, '').trim()).filter(Boolean);
    const start = lines.indexOf('Section Install');
    const write = lines.findIndex((l, i) => i > start && /^File "\$\{MAINBINARYSRCPATH\}"$/.test(l));
    assert.ok(start >= 0 && write > start, `${name}: the write of the program`);
    assert.equal(lines[write - 1], `!insertmacro OW_ProgramAside ${exe}`, `${name}: set aside right before the write`);
    assert.equal(lines[write - 2], '!insertmacro CheckIfAppIsRunning "$INSTDIR\\${MAINBINARYNAME}.exe" "${PRODUCTNAME}"', `${name}: after the app check`);
    assert.equal(lines[write + 1], `!insertmacro OW_ProgramWritten ${exe}`, `${name}: removed or put back right after the write`);
    // a write skipped whose put-back failed stops the install with the sentence (never a start of a program not there)
    assert.deepEqual(lines.slice(write + 2, write + 5), ['${If} $OwProgramLeft != ""', 'Abort "$OwProgramLeft"', '${EndIf}'], `${name}: a failed put-back stops the install`);
    const failed = lines.indexOf('Function .onInstFailed');
    assert.ok(failed >= 0, `${name}: .onInstFailed`);
    assert.deepEqual(lines.slice(failed + 1, failed + 6), [`!insertmacro OW_ProgramBack ${exe}`, '${If} $OwProgramLeft != ""', 'MessageBox MB_ICONEXCLAMATION|MB_OK "$OwProgramLeft" /SD IDOK', '${EndIf}', 'FunctionEnd'], `${name}: a failed install puts it back, and says so when it cannot`);
    const un = lines.indexOf('Section Uninstall');
    const del = lines.findIndex((l, i) => i > un && l === 'Delete "$INSTDIR\\${MAINBINARYNAME}.exe"');
    assert.ok(un >= 0 && del > un && lines[del + 1] === 'Delete "$INSTDIR\\${MAINBINARYNAME}.exe.ow-old"', `${name}: the uninstall removes an .ow-old left behind`);
    for (const m of ['OW_ProgramAside', 'OW_ProgramWritten', 'OW_ProgramBack']) assert.equal(lines.filter((l) => l.startsWith(`!insertmacro ${m} `)).length, 1, `${name}: one ${m}`);
  }
  const aside = macro('OW_ProgramAside');
  assert.match(code, /!define OW_PROGRAM_WAIT 30000/, 'bounded at 30 s');
  assert.match(aside, /Rename "\$\{dir\}\\\$\{name\}" "\$\{dir\}\\\$\{name\}\.ow-old"[\s\S]*IntCmp \$2 \$\{OW_PROGRAM_WAIT\}[\s\S]*Sleep 250[\s\S]*Goto ow_pa_loop_/, 'tried every 250 ms up to the bound');
  assert.match(aside, /^\s*IfFileExists "\$\{dir\}\\\$\{name\}" 0 ow_pa_done_/m, 'no program there: nothing to set aside');
  // an earlier .ow-old removed first; if it is still there, no rename (nothing replaced)
  assert.match(aside, /Delete "\$\{dir\}\\\$\{name\}\.ow-old"\s+IfFileExists "\$\{dir\}\\\$\{name\}\.ow-old" 0 ow_pa_go_[^\n]*\s+DetailPrint[^\n]*\s+Goto ow_pa_done_/);
  assert.match(macro('OW_ProgramBack'), /Rename "\$\{dir\}\\\$\{name\}\.ow-old" "\$\{dir\}\\\$\{name\}"[\s\S]*\$\{OW_BACK_WAIT\}[\s\S]*StrCpy \$OwProgramLeft "OnlyWorlds was not installed\. Its program was left as \$\{dir\}\\\$\{name\}\.ow-old: rename it to \$\{name\} to put the installed version back\."/);
  assert.match(macro('OW_ProgramBack'), /^\s*\$\{If\} \$OwProgramAside = 1/m, 'only when this install set it aside');
  assert.match(macro('OW_ProgramBack'), /ow_pb_loop_[^\n]*:\s+Delete "\$\{dir\}\\\$\{name\}"\s+ClearErrors\s+Rename/, 'the partial new program removed before each try');
  assert.match(aside, /IfErrors 0 ow_pa_moved_[^\n]*\s+[^\n]*\s+System::Call 'kernel32::CreateFileW\(w "\$\{dir\}\\\$\{name\}", i 0x40000000, i 1, p 0, i 3,[^\n]*\s+\$\{If\} \$2 P<> -1\s+System::Call 'kernel32::CloseHandle\(p r2\)'\s+DetailPrint[^\n]*\s+Goto ow_pa_done_/, 'a refused rename with the file open for writing: written in place at once');
  assert.match(macro('OW_ProgramWritten'), /\$\{If\} \$\{FileExists\} "\$\{dir\}\\\$\{name\}"\s+StrCpy \$OwProgramAside 0\s+Delete "\$\{dir\}\\\$\{name\}\.ow-old"[\s\S]*\$\{Else\}\s+!insertmacro OW_ProgramBack/);
  for (const m of ['OW_ProgramAside', 'OW_ProgramWritten', 'OW_ProgramBack']) assert.equal(/MessageBox|Abort|FileWrite/.test(macro(m)), false, `${m}: nothing asked, stopped or written`);
});
