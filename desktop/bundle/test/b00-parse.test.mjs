// Every script the runner runs parses (the runner's first run, R1). A runner-only script is code no
// local run reads, so its parse is the least the local suite owes it:
// - each .mjs under desktop/scripts/, desktop/bundle/ (the install rows and their libs among them) and
//   desktop/service/scripts/, and the service's test libs: `node --check`;
// - the port's specs the runner loads (suite/shipped/*.spec.ts, and their libs): TypeScript's own parser;
// - the PowerShell the rows run as another user (bundle/runner/as-user.ps1): PowerShell's own parser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, relative } from 'node:path';
import { DESKTOP, REPO } from '../lib.mjs';

function walk(dir, ext, out = []) {
  for (const n of readdirSync(dir)) {
    if (n === 'node_modules' || n === 'out') continue;
    const p = join(dir, n);
    if (statSync(p).isDirectory()) walk(p, ext, out);
    else if (n.endsWith(ext)) out.push(p);
  }
  return out;
}
const rel = (p) => relative(DESKTOP, p).replace(/\\/g, '/');

test('R1: every .mjs the runner runs parses (node --check)', () => {
  const files = [
    ...walk(join(DESKTOP, 'scripts'), '.mjs'),
    // the guard is CommonJS, the one module the specs and the scripts share (R4)
    ...walk(join(DESKTOP, 'scripts'), '.cjs'),
    ...walk(join(DESKTOP, 'bundle'), '.mjs'),
    ...walk(join(DESKTOP, 'service', 'scripts'), '.mjs'),
    ...walk(join(DESKTOP, 'service', 'test', 'lib'), '.mjs'),
  ];
  assert.ok(files.some((f) => f.endsWith('build-update-pair.mjs')) && files.some((f) => f.endsWith('r03-upgrade.test.mjs')));
  const bad = [];
  for (const f of files) {
    const r = spawnSync(process.execPath, ['--check', f], { encoding: 'utf8' });
    if (r.status !== 0) bad.push(`${rel(f)}: ${(r.stderr.split(/\r?\n/).find((l) => /Error/.test(l)) ?? r.stderr).trim()}`);
  }
  assert.deepEqual(bad, [], 'scripts that do not parse');
});

test('R1: the port\'s specs the runner loads parse (TypeScript\'s parser)', () => {
  const ts = createRequire(join(REPO, 'package.json'))('typescript');
  const files = [...walk(join(DESKTOP, 'suite', 'shipped'), '.ts'), ...walk(join(DESKTOP, 'suite', 'lib'), '.ts')];
  const bad = [];
  for (const f of files) {
    const sf = ts.createSourceFile(f, readFileSync(f, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    for (const d of sf.parseDiagnostics ?? []) bad.push(`${rel(f)}: ${ts.flattenDiagnosticMessageText(d.messageText, ' ')}`);
  }
  assert.deepEqual(bad, []);
});

test('R1: the pair\'s own template is made from the shipped one: no shortcut call, the box ticked by /OWDELETEDATA in un.onInit', async () => {
  const { pairTemplateOf, NO_SHORTCUT } = await import('../../scripts/pair-template.mjs');
  const t = pairTemplateOf(readFileSync(join(DESKTOP, 'src-tauri', 'nsis', 'installer.nsi'), 'utf8'));
  assert.equal(/Call CreateOrUpdate(StartMenu|Desktop)Shortcut\s*$/m.test(t.split('\n').filter((l) => /^\s+Call /.test(l)).join('\n')), false, 'no shortcut call');
  assert.equal(t.split(NO_SHORTCUT).length, 3, 'both calls taken out');
  const unInit = t.slice(t.indexOf('Function un.onInit'), t.indexOf('FunctionEnd', t.indexOf('Function un.onInit')));
  assert.match(unInit, /\$\{GetOptions\} \$CMDLINE "\/OWDELETEDATA" \$R0\n  \$\{IfNot\} \$\{Errors\}\n    StrCpy \$DeleteAppDataCheckboxState 1\n  \$\{EndIf\}\n$/, 'the box line in un.onInit, just before its end');
});

test('R1: the PowerShell the rows run parses (PowerShell\'s parser)', () => {
  const files = walk(join(DESKTOP, 'bundle'), '.ps1');
  assert.ok(files.length > 0);
  for (const f of files) {
    const ps = `$e = $null; [void][System.Management.Automation.Language.Parser]::ParseFile('${f}', [ref]$null, [ref]$e); $e | ForEach-Object { $_.Message }`;
    const r = spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', ps], { encoding: 'utf8' });
    assert.equal(r.stdout.trim(), '', `${rel(f)} does not parse`);
  }
});
