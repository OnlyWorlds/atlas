// No removal of a folder in this job walks a link (the owner's rulings after the runner's first run, 2;
// code gate 3, S2; MACHINE.md rule 8). A census of every file the bundle's runs execute: every form of
// recursive removal it finds goes through service/test/lib/links.mjs (removeFolder: the folder given
// normalised, its links listed without being walked and removed alone, then the folder), or is one of
// the places allowed below, each with its reason. An allowed place no longer found is red too.
//
// The forms (code gate 3, S2), matched by the call's or command's name, not its spelling:
// - shell, in any file (however spawned: a command line, an args array, a run step): rmdir or rd with
//   /s, del or erase with /s, rm with -r, -R or --recursive, Remove-Item or ri with -Recurse or -r,
//   [IO.Directory]::Delete(…, $true), rimraf;
// - JavaScript and TypeScript: rmSync, rmdirSync, rm and rmdir called with options that may recurse:
//   an object naming `recursive` (but `recursive: false`), a spread, or anything not an object
//   literal (a variable), across lines; fs.promises.rm and `rm` from fs/promises are `rm(`;
// - Rust: remove_dir_all, allowed only inside tests_anywhere's temp() (and the check of it, rr2_);
// - NSIS: RMDir /r.
// An options object that names no `recursive` (as `{ force: true }` on a file) is not a form: Node's
// rmSync, rmdirSync and rm refuse a folder without it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { DESKTOP, REPO, read } from '../lib.mjs';

/** The trees the bundle's runs execute (code gate 3, S2; service/scripts, code gate 4, S2), each with the files read in it. */
const TREES = [
  ['bundle', () => true],
  ['scripts', () => true],
  ['service/test', () => true],
  ['service/scripts', () => true],
  ['service/src', (n) => n.endsWith('.rs')],
  ['suite', (n) => n.endsWith('.ts')],
  ['src-tauri/nsis', () => true],
];
const WORKFLOW = join(REPO, '.github', 'workflows', 'desktop.yml');
/** Read by no census: this file, whose samples below are the forms themselves, as data. */
const NOT_READ = ['bundle/test/b00-removals.test.mjs'];

/** Every file the census reads, as [path, its name from the repository's root]. */
export function censusFiles() {
  const out = [];
  const walk = (d, keep) => {
    for (const n of readdirSync(d)) {
      if (n === 'node_modules' || n === 'out' || n === 'target') continue;
      const p = join(d, n);
      if (statSync(p).isDirectory()) walk(p, keep);
      else if (keep(n)) out.push(p);
    }
  };
  for (const [t, keep] of TREES) walk(join(DESKTOP, t), keep);
  out.push(WORKFLOW);
  return out
    .map((p) => [p, relative(REPO, p).replace(/\\/g, '/')])
    .filter(([, rel]) => !NOT_READ.includes(rel.replace(/^desktop\//, '')));
}

/** A line that is a comment, or a plant's text (plant.mjs's find, put and more: data, not a removal). */
function blank(line, rel) {
  if (/^\s*(\/\/|\/\*|\*|#|;|REM\b|::)/i.test(line)) return true;
  if (/^\s*(find|put|more):/.test(line)) return true;
  // a plant's own line (its id and row) in the plant runners
  if (/(^|\/)plant[^/]*\.mjs$/.test(rel) && /^\s*\{ id: '/.test(line)) return true;
  return false;
}

/** From `(` at `open` in `text`, the arguments of the call (top-level, trimmed), across lines. */
function argsOf(text, open) {
  const args = [];
  let depth = 0;
  let cur = '';
  let quote = null;
  for (let i = open; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      cur += c;
      if (c === '\\') { cur += text[++i] ?? ''; continue; }
      if (c === quote) quote = null;
      continue;
    }
    if (c === '\'' || c === '"' || c === '`') { quote = c; cur += c; continue; }
    if ('([{'.includes(c)) { depth += 1; if (depth === 1 && c === '(') continue; }
    if (')]}'.includes(c)) { depth -= 1; if (depth === 0) { if (cur.trim()) args.push(cur.trim()); return args; } }
    if (c === ',' && depth === 1) { args.push(cur.trim()); cur = ''; continue; }
    cur += c;
  }
  return args;
}

/** Whether a call's options may recurse: not an object literal, a spread, or `recursive` but false. */
function mayRecurse(opts) {
  if (!opts) return false;
  if (!opts.startsWith('{')) return true;
  if (/\.\.\./.test(opts)) return true;
  return /\brecursive\b(?!\s*:\s*false\b)/.test(opts);
}

/**
 * From `start` (just after a command's name), the rest of that command (code gate 4, S1): through any
 * call or bracket opened after the name (an argument built by `join(…)`, a template's `${…}`), to the
 * end of the call or array the name is in, followed through a Rust `.arg(…)` / `.args([…])` chain; it
 * ends at `;`, `&` or `|`, or at a line's end, unless the line ends in `,` (an args array across lines),
 * a PowerShell backtick or cmd's caret; at most four lines.
 */
function commandAfter(code, start) {
  let depth = 0;
  let lines = 0;
  let i = start;
  for (; i < code.length; i++) {
    const c = code[i];
    if (c === '\n') {
      if ((depth > 0 || /[,`^]$/.test(code.slice(start, i).trimEnd())) && ++lines < 4) continue;
      break;
    }
    if ('([{'.includes(c)) { depth += 1; continue; }
    if (')]}'.includes(c)) {
      if (depth > 0) { depth -= 1; continue; }
      const chain = /^[\])]*\s*\.args?\s*\(\s*\[?/.exec(code.slice(i));
      // inside the chained call (and its array): `&d` there is an argument, not cmd's `&`
      if (chain) { i += chain[0].length - 1; depth = chain[0].endsWith('[') ? 2 : 1; continue; }
      break;
    }
    if (depth === 0 && ';&|'.includes(c)) break;
  }
  return code.slice(start, i);
}

/** Shell forms whose flag may come anywhere in the command: the name, then a test on the rest. */
const SHELL_COMMANDS = [
  // rmdir or rd, then /s before the command ends (`rd/s/q` with no space included)
  ['rmdir /s', /\b(rmdir|rd)\b(?=['"\s,/])/gi, /(^|['"\s,/])\/s\b/i],
  ['del /s', /\b(del|erase)\b(?=['"\s,/])/gi, /(^|['"\s,/])\/s\b/i],
  ['Remove-Item -Recurse', /\b(Remove-Item|ri)\b(?!-)(?=['"\s,`])/gi, /(^|['"\s,])-r[a-z]*\b/i],
];
const SHELL = [
  // rm, then any flags, one of them recursive (`rm -f -r`, `rm --force --recursive` included)
  ['rm -r', /\brm\b(?:['"\s,[]+--?[a-zA-Z][\w-]*)*?['"\s,[]+(-[a-zA-Z]*[rR][a-zA-Z]*\b|--recursive\b)/g],
  ['Directory::Delete', /Directory\]::Delete\s*\([^)]*,\s*\$true/gi],
  ['rimraf', /\brimraf\b/g],
];

/** The removal forms in one file's text: [{ line, form, text }]. */
export function removalsIn(text, rel) {
  const lines = text.split(/\r?\n/).map((l) => (blank(l, rel) ? '' : l));
  const code = lines.join('\n');
  const lineOf = (i) => code.slice(0, i).split('\n').length;
  const found = [];
  const add = (i, form) => found.push({ line: lineOf(i), form, text: lines[lineOf(i) - 1].trim().slice(0, 120) });
  for (const [form, re] of SHELL) for (const m of code.matchAll(re)) add(m.index, form);
  for (const [form, name, flag] of SHELL_COMMANDS) {
    for (const m of code.matchAll(name)) if (flag.test(commandAfter(code, m.index + m[0].length))) add(m.index, form);
  }
  if (/\.(m?js|cjs|ts)$/.test(rel)) {
    for (const m of code.matchAll(/\b(rmSync|rmdirSync|rm|rmdir)\s*\(/g)) {
      const args = argsOf(code, m.index + m[0].length - 1);
      const opts = args[1] && !/^(\(|function\b|async\b)|=>/.test(args[1]) ? args[1] : args[2];
      if (args.some((a) => a.startsWith('...')) || mayRecurse(opts)) add(m.index, `${m[1]} with options that may recurse`);
    }
  }
  if (rel.endsWith('.rs')) for (const m of code.matchAll(/\bremove_dir_all\b/g)) add(m.index, 'remove_dir_all');
  if (/\.(nsh|nsi)$/.test(rel)) for (const m of code.matchAll(/\bRMDir\b(\s+\/REBOOTOK)?\s+\/r\b/gi)) add(m.index, 'RMDir /r');
  return found;
}

/** The name of the Rust function a line is in (the nearest `fn` above it). */
function rustFnAt(text, line) {
  const lines = text.split(/\r?\n/).slice(0, line);
  for (let i = lines.length - 1; i >= 0; i--) {
    const m = /\bfn\s+(\w+)/.exec(lines[i]);
    if (m) return m[1];
  }
  return null;
}

/** The places allowed, each with its reason. `has` is a part of the line found; `fn`, the Rust function it is in. */
const ALLOWED = [
  { file: 'desktop/service/test/lib/links.mjs', has: 'rmSync(dir, { recursive: true, force: true })',
    reason: 'removeFolder itself: reached only after the links found under the folder are each removed alone and none is left' },
  { file: 'desktop/service/src/tests_anywhere.rs', has: 'remove_dir_all', fn: 'temp',
    reason: "every cargo test's sandbox (temp()); remove_dir_all takes a link as a link, checked by rr2_" },
  { file: 'desktop/service/src/tests_bundle.rs', has: 'remove_dir_all(&gone)', fn: 'rr2_remove_dir_all_takes_a_volume_junction_as_a_link',
    reason: "the check of remove_dir_all itself (rr2_), on a junction of its own to a scratch folder of its own; it asserts the target's file kept" },
  { file: 'desktop/src-tauri/nsis/hooks.nsh', has: 'RMDir /r "${dir}"',
    reason: "OW_RemoveDataFolder (gate 1, A-S2): after the folder's own attributes and each entry's are read and every link is removed alone; read by b00-hooks-read" },
  { file: 'desktop/src-tauri/nsis/installer.nsi', has: 'RmDir /r "$APPDATA\\${BUNDLEID}"',
    reason: "the port's template's Delete app data as Tauri ships it (the bundle id's folder, which this job never makes a link in); this job changed only the template's manufacturer key lines (R7)" },
  { file: 'desktop/src-tauri/nsis/installer.nsi', has: 'RmDir /r "$LOCALAPPDATA\\${BUNDLEID}"',
    reason: "the port's template's Delete app data as Tauri ships it (the bundle id's folder, which this job never makes a link in); this job changed only the template's manufacturer key lines (R7)" },
];

/** Every removal place the census finds, each with the allowed entry it matches, or none. */
export function census() {
  const places = [];
  for (const [p, rel] of censusFiles()) {
    const text = read(p);
    for (const f of removalsIn(text, rel)) {
      const ok = ALLOWED.find((a) => a.file === rel && f.text.includes(a.has) && (!a.fn || rustFnAt(text, f.line) === a.fn));
      places.push({ ...f, file: rel, allowed: ok ?? null });
    }
  }
  return places;
}

test('no folder removal of the bundle job walks a link: each goes through links.mjs or is an allowed place', () => {
  const places = census();
  const bad = places.filter((p) => !p.allowed).map((p) => `${p.file}:${p.line}: ${p.form}: ${p.text}`);
  assert.deepEqual(bad, [], 'a removal that could walk a link');
  const stale = ALLOWED.filter((a) => !places.some((p) => p.allowed === a)).map((a) => `${a.file}: ${a.has}`);
  assert.deepEqual(stale, [], 'an allowed place the census no longer finds');
});

test('the census reads every tree the bundle\'s runs execute', () => {
  const rels = censusFiles().map(([, r]) => r);
  for (const want of [
    'desktop/bundle/lib.mjs', 'desktop/bundle/runner/lib.mjs', 'desktop/bundle/runner/as-user.ps1',
    'desktop/scripts/run-update-pair.mjs', 'desktop/scripts/build.mjs', 'desktop/scripts/runner-guard.cjs',
    'desktop/service/test/lib/links.mjs', 'desktop/service/test/lib/harness.mjs', 'desktop/service/scripts/build.mjs',
    'desktop/service/src/tests_anywhere.rs', 'desktop/service/src/sweep.rs',
    'desktop/suite/shipped/update.spec.ts', 'desktop/suite/shipped/absence.spec.ts',
    'desktop/src-tauri/nsis/hooks.nsh', '.github/workflows/desktop.yml',
  ]) assert.ok(rels.includes(want), `${want} read`);
});

// each form the gate listed, as it may be written, found; and what is no form, not found
const FORMS = [
  ['x.mjs', "spawnSync('cmd', ['/c', 'rmdir', '/s', '/q', d]);"],
  ['x.mjs', "spawnSync('cmd', ['/c', 'rmdir',\n  '/q', '/s', d]);"],
  ['x.mjs', "execSync(`rmdir /q /s \"${d}\"`);"],
  ['x.ps1', 'cmd /c rd /s /q $d'],
  ['x.mjs', "spawnSync('cmd', ['/c', 'rd', '/s', d]);"],
  ['x.mjs', 'rmSync(d, { recursive: true, force: true });'],
  ['x.mjs', 'rmSync(d, {\n  force: true,\n  recursive: true,\n});'],
  ['x.ts', 'fs.rmSync(d, opts);'],
  ['x.mjs', 'rmSync(d, { ...opts });'],
  ['x.mjs', 'rmSync(...args);'],
  ['x.mjs', 'fs.rmdirSync(d, { recursive: true });'],
  ['x.mjs', 'await fs.promises.rm(d, { recursive: true });'],
  ['x.mjs', "import { rm } from 'node:fs/promises';\nawait rm(d, { recursive: true, force: true });"],
  ['x.mjs', 'fs.rm(d, { recursive: true }, () => {});'],
  ['x.mjs', "import { rimraf } from 'rimraf';"],
  ['x.yml', '        run: rm -rf out'],
  ['x.yml', '        run: rm -R out'],
  ['x.mjs', "spawnSync('rm', ['-r', d]);"],
  ['x.yml', '        run: rm --recursive out'],
  ['x.ps1', 'Remove-Item -LiteralPath $d -Recurse -Force'],
  ['x.ps1', 'Remove-Item $d -r'],
  ['x.ps1', 'ri -Recurse $d'],
  ['x.ps1', '[IO.Directory]::Delete($d, $true)'],
  ['x.ps1', '[System.IO.Directory]::Delete($d,$true)'],
  ['x.yml', '        run: del /s /q out'],
  ['x.mjs', "spawnSync('cmd', ['/c', 'del', '/f', '/s', '/q', d]);"],
  ['x.rs', 'let _ = std::fs::remove_dir_all(&d);'],
  ['x.nsh', '  RMDir /r "$INSTDIR\\x"'],
  ['x.nsh', '  RMDir /REBOOTOK /r "$INSTDIR\\x"'],
  // code gate 4, S1: an argument built by a call before /s; no space after the name; rm's flags apart
  ['x.mjs', "spawnSync('cmd', ['/c', 'rmdir', join(base, n), '/s', '/q']);"],
  ['x.mjs', 'execSync(`rmdir "${join(a, b)}" /s /q`);'],
  ['x.mjs', "spawnSync('cmd', ['/c', 'del', join(a, b), '/s', '/q']);"],
  ['x.rs', 'Command::new("cmd").args(["/c", "rd"]).arg(&d).args(["/s", "/q"]).status();'],
  ['x.yml', '        run: cmd /c rd/s/q out'],
  ['x.mjs', "execSync('rmdir/s/q out');"],
  ['x.yml', '        run: rm -f -r out'],
  ['x.yml', '        run: rm --force --recursive out'],
  ['x.mjs', "spawnSync('rm', ['-f', '-r', d]);"],
  ['x.mjs', "spawnSync('powershell', ['-Command', 'Remove-Item', d, '-Recurse']);"],
  ['x.ps1', 'Remove-Item -LiteralPath $d `\n  -Recurse -Force'],
];
const NOT_FORMS = [
  ['x.mjs', "rmSync(join(dir, 'uninstall.exe'), { force: true });"],
  ['x.mjs', 'rmSync(link, { recursive: false, force: true });'],
  ['x.mjs', 'rmSync(file);'],
  ['x.mjs', 'rmdirSync(link);'],
  ['x.mjs', "spawnSync('cmd', ['/c', 'rmdir', probe], { windowsHide: true });"],
  ['x.ts', "spawnSync('powershell', ['-Command', `Remove-ItemProperty -Path '${key}' -Name x`]);"],
  ['x.rs', 'let Ok(rd) = std::fs::read_dir(dir) else { return out };'],
  ['x.nsh', '  RMDir /REBOOTOK "$INSTDIR\\x"'],
  ['x.mjs', '// rmSync(d, { recursive: true })'],
  ['x.ps1', "[System.Windows.Forms.SendKeys]::SendWait('^a{DEL}')"],
  // code gate 4, S1: the same calls with no recursive flag
  ['x.mjs', "spawnSync('cmd', ['/c', 'rmdir', join(base, n)], { windowsHide: true });"],
  ['x.mjs', "spawnSync('cmd', ['/c', 'rmdir', join(base, n)]); spawnSync('x', ['/s']);"],
  ['x.rs', 'Command::new("cmd").args(["/c", "rd"]).arg(&d).status();'],
  ['x.yml', '        run: rm -f out'],
  ['x.mjs', "spawnSync('rm', ['-f', d]);"],
  ['x.mjs', "spawnSync('powershell', ['-Command', 'Remove-Item', d, '-Force']);"],
];

test('the census finds each form of recursive removal, however written', () => {
  const missed = FORMS.filter(([f, t]) => removalsIn(t, f).length === 0).map(([, t]) => t);
  assert.deepEqual(missed, [], 'a form the census does not find');
  const wrong = NOT_FORMS.filter(([f, t]) => removalsIn(t, f).length > 0).map(([, t]) => t);
  assert.deepEqual(wrong, [], 'a line that removes no folder, found');
});
