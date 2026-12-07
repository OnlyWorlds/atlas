// P9 (3), round B's allowed list (contract B §2a): outside desktop/, only round A's six
// files, src/core/app-words.ts, and the files listed under W and D in
// desktop/measurements/round-b-files.json, each of whose changed lines sits inside a
// VITE_ATLAS_SHELL test, bar one top-level import per file of a module read only
// inside such tests (app-words; dev-api-base, whose switch the doors read). The web
// build's bytes are the judge of the rest (check-web.mjs, steps 1 and 2).
//
//   node desktop/scripts/check-seams.mjs [--pin 5387d729]
//
// A changed line passes when all its code is a flag test or the shell's branch of one (an
// `if (import.meta.env.VITE_ATLAS_SHELL) …`, a ternary's app arm, the right of `FLAG && …`). A line in
// the web's branch (of a negated test or one compared equal to nothing, a ternary's web arm, the right
// of `FLAG || …`), or beside a flag test, is the pin's text as the web reads it. No changed line sits in
// the else of a flag test, and a line with no flag test in it is BAD. Every removed line must come back,
// whole, in the hunk's added lines with the shell's branches cut out (the web's text kept), and every
// unchanged line reads as it did at the pin.
// Code is read by TypeScript's own parser (`read`): the flag counts only where it is code, never in a
// comment, a string, a template's text or a regex literal (gate 4's ruling). Each test's structure (an
// `if` and its `else`, a ternary's arms, `!`, `=== undefined`, `&&`, `||`, `??`) is read from the tree,
// not from brackets counted by hand (gate 5's ruling). A test the tree does not settle (the flag compared
// to a value, or held in a variable) is not a flag test, so its branches are outside one.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { DESKTOP, REPO } from './build.mjs';

// TypeScript as the repository has it (its node_modules), the reader of every file below
const ts = createRequire(join(REPO, 'package.json'))('typescript');

const pin = process.argv.includes('--pin') ? process.argv[process.argv.indexOf('--pin') + 1] : '5387d729';
const ROUND_A = new Set(['src/store/handle-vault.ts', 'vite.config.ts', 'src/core/offline.ts', 'src/main.ts', 'src/core/leave-flush.ts', 'src/middle/writing-workspace.ts']);
const listed = JSON.parse(readFileSync(join(DESKTOP, 'measurements', 'round-b-files.json'), 'utf8'));
const ROUND_B = new Set([...listed.W, ...listed.D].map(x => x.file ?? x));
const FLAG = 'import.meta.env.VITE_ATLAS_SHELL';
// one import, of app-words only (§2a); a static import of dev-api-base moves the web bundle (4c827435), so it is no exception
const IMPORT_OK = /^import \{ appWords \} from '(\.\.?\/)+(core\/)?app-words';$/;

const git = (args) => spawnSync('git', args, { cwd: REPO, encoding: 'utf8', maxBuffer: 1 << 28 }).stdout;
const changed = git(['diff', '--name-only', pin]).split(/\r?\n/).filter(Boolean).filter(f => !f.startsWith('desktop/'));
let bad = 0;
const say = (s) => { console.log(s); };

/**
 * A file read by TypeScript's own parser (gate 4's ruling: three gate rounds each found a hole the last
 * fix to a hand-written lexer had opened). Two texts per line, each as long as the line:
 * - `code`: the line with its comments blanked (a comment that names the flag is not a test), strings,
 *   templates and regex literals kept as written;
 * - `mask`: `code` with the inside of every string, template text and regex literal blanked to `_`, so a
 *   flag, a bracket, a `?` or a `:` is read only where it is code.
 * The parser knows a regex from a division (`x! / 2`) and a comment from a string; a file it cannot
 * parse is not read at all (BAD).
 */
function read(text, name) {
  const kind = /\.tsx$/.test(name) ? ts.ScriptKind.TSX : /\.ts$/.test(name) ? ts.ScriptKind.TS : /\.jsx$/.test(name) ? ts.ScriptKind.JSX : ts.ScriptKind.JS;
  const sf = ts.createSourceFile(name, text, { languageVersion: ts.ScriptTarget.Latest, jsDocParsingMode: ts.JSDocParsingMode.ParseNone }, true, kind);
  const errors = (sf.parseDiagnostics ?? []).map(d => ts.flattenDiagnosticMessageText(d.messageText, ' '));
  const code = text.split('');
  const mask = text.split('');
  const blank = (arr, from, to, ch) => { for (let i = from; i < to; i++) if (arr[i] !== '\n' && arr[i] !== '\r') arr[i] = ch; };
  const K = ts.SyntaxKind;
  const visit = (node) => {
    if (node.kind >= K.FirstJSDocNode && node.kind <= K.LastJSDocNode) return;
    const kids = node.getChildren(sf);
    if (kids.length) { kids.forEach(visit); return; }
    // a leaf: the comments in the trivia before it (those on the line of the token before, which the
    // parser calls that token's trailing comments, and those after a line break), then the leaf itself
    for (const r of [...ts.getTrailingCommentRanges(text, node.pos) ?? [], ...ts.getLeadingCommentRanges(text, node.pos) ?? []]) { blank(code, r.pos, r.end, ' '); blank(mask, r.pos, r.end, ' '); }
    const start = node.getStart(sf), end = node.end;
    switch (node.kind) {
      case K.StringLiteral: case K.NoSubstitutionTemplateLiteral: case K.TemplateTail: blank(mask, start + 1, end - 1, '_'); break;
      case K.TemplateHead: case K.TemplateMiddle: blank(mask, start + 1, end - 2, '_'); break;
      case K.RegularExpressionLiteral: blank(mask, start + 1, text.lastIndexOf('/', end - 1), '_'); break;
      case K.JsxText: blank(mask, start, end, '_'); break;
    }
  };
  visit(sf);
  // each line's start and end in the text (its `\r` left out), so a line's characters can be found in `cls`
  const at = [];
  for (let s = 0; s <= text.length;) { const n = text.indexOf('\n', s); const e = n < 0 ? text.length : n; at.push([s, e > s && text[e - 1] === '\r' ? e - 1 : e]); if (n < 0) break; s = n + 1; }
  return { errors, code: code.join('').split(/\r?\n/), mask: mask.join('').split(/\r?\n/), codeChars: code, maskChars: mask, at, cls: errors.length ? null : classes(sf, text.length) };
}

/**
 * The rules' structure, read from the parse tree (gate 5's ruling: SHOULD-10, NOTE-AF). Each character of
 * the file gets a class from the innermost flag test around it:
 * - T: the test itself (the flag, an `if` with its brackets, test and `else`, a branch block's own braces,
 *   a ternary's `?` and `:`, an `&&` / `||` / `??` and its flag side);
 * - S: the shell's branch (taken only when the flag is set);
 * - W: the web's branch of a negated or compared test, a ternary's web arm, the web's side of `||` or `??`;
 * - E: the `else` of a flag test (the web's branch, where no changed line may sit);
 * - O: outside any flag test.
 */
const O = 0, S = 1, W = 2, T = 3, E = 4;
const K = ts.SyntaxKind;
function isFlag(n) {
  return ts.isPropertyAccessExpression(n) && n.name.text === 'VITE_ATLAS_SHELL'
    && ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === 'env'
    && ts.isMetaProperty(n.expression.expression) && n.expression.expression.keywordToken === K.ImportKeyword && n.expression.expression.name.text === 'meta';
}
const bare = (n) => (ts.isParenthesizedExpression(n) ? bare(n.expression) : n);
const nothing = (n) => { n = bare(n); return n.kind === K.NullKeyword || (ts.isIdentifier(n) && n.text === 'undefined') || ts.isVoidExpression(n); };
const flip = (p) => (p === 'shell' ? 'web' : p === 'web' ? 'shell' : null);
/**
 * Which way a test reads the flag: 'shell' (true only where the flag is set), 'web' (true only where it is
 * not: negated, or compared equal to nothing), or null (not a flag test, or one the tree does not settle).
 */
function side(n) {
  n = bare(n);
  if (isFlag(n)) return 'shell';
  if (ts.isPrefixUnaryExpression(n) && n.operator === K.ExclamationToken) return flip(side(n.operand));
  if (!ts.isBinaryExpression(n)) return null;
  const op = n.operatorToken.kind;
  if (op === K.EqualsEqualsEqualsToken || op === K.EqualsEqualsToken || op === K.ExclamationEqualsEqualsToken || op === K.ExclamationEqualsToken) {
    const e = nothing(n.right) ? n.left : nothing(n.left) ? n.right : null;
    if (!e) return null;
    return op === K.EqualsEqualsEqualsToken || op === K.EqualsEqualsToken ? flip(side(e)) : side(e);
  }
  const a = side(n.left), b = side(n.right);
  if (op === K.AmpersandAmpersandToken) return a === 'shell' || b === 'shell' ? 'shell' : a === 'web' || b === 'web' ? 'web' : null;
  if (op === K.BarBarToken) return a && a === b ? a : null;
  return null;
}
/** A ternary or an `&&` / `||` / `??` that tests the flag: the side its condition or left reads, else null. */
function flagTest(n) {
  if (ts.isConditionalExpression(n)) return side(n.condition);
  if (!ts.isBinaryExpression(n)) return null;
  const op = n.operatorToken.kind;
  return op === K.AmpersandAmpersandToken || op === K.BarBarToken ? side(n.left) : op === K.QuestionQuestionToken && isFlag(bare(n.left)) ? 'shell' : null;
}
function classes(sf, length) {
  const cls = new Uint8Array(length);
  const mark = (n, c) => cls.fill(c, n.getStart(sf), n.end);
  const braces = (b) => { if (ts.isBlock(b)) { const s = b.getStart(sf); cls[s] = T; cls[b.end - 1] = T; } };
  const visit = (n) => {
    if (isFlag(n)) { mark(n, T); return; }
    // a statement that is a flag test and nothing more (`FLAG && shell();`): its `;` is the test's
    if (ts.isExpressionStatement(n) && flagTest(bare(n.expression))) mark(n, T);
    if (ts.isIfStatement(n)) {
      const p = side(n.expression);
      if (p) {
        mark(n, T);
        mark(n.thenStatement, p === 'shell' ? S : W); braces(n.thenStatement);
        if (n.elseStatement) { mark(n.elseStatement, E); braces(n.elseStatement); }
      }
    } else if (ts.isConditionalExpression(n)) {
      const p = flagTest(n);
      if (p) {
        mark(n.condition, T); mark(n.questionToken, T); mark(n.colonToken, T);
        mark(n.whenTrue, p === 'shell' ? S : W); mark(n.whenFalse, p === 'shell' ? W : S);
      }
    } else if (ts.isBinaryExpression(n)) {
      const p = flagTest(n);
      if (p) {
        mark(n.left, T); mark(n.operatorToken, T);
        // `&&` runs its right side where the left is true; `||` and `??` where it is not
        mark(n.right, (n.operatorToken.kind === K.AmpersandAmpersandToken) === (p === 'shell') ? S : W);
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return cls;
}
/**
 * One line as the tree reads it: the classes of its code (whitespace, comments and blank lines left out),
 * and its web reading: the line with the shell's branches and the tests cut out, code and mask.
 */
function lineOf(file, i) {
  const [s, e] = file.at[i];
  const kinds = new Set();
  let c = '', m = '';
  for (let j = s; j < e; j++) {
    const mc = file.maskChars[j];
    if (/\s/.test(mc)) { c += file.codeChars[j]; m += mc; continue; }
    const k = file.cls[j];
    kinds.add(k);
    if (k !== S && k !== T) { c += file.codeChars[j]; m += mc; }
  }
  return { kinds, c, m };
}
/** Text compared as the web reads it: whitespace, parentheses, and a `${'…'}` slot holding a plain string (found on the mask), all unwrapped. */
function flat(c, m) {
  let out = '';
  let k = 0;
  const slot = /\$\{\s*(['"])_*\1\s*\}/g;
  for (let x; (x = slot.exec(m));) {
    const open = x.index + x[0].indexOf(x[1]), close = x.index + x[0].lastIndexOf(x[1]);
    out += c.slice(k, x.index) + c.slice(open + 1, close);
    k = x.index + x[0].length;
  }
  return (out + c.slice(k)).replace(/[()\s]/g, '');
}
for (const f of changed) {
  if (f === 'src/core/app-words.ts') { say(`ok   ${f}: the words file (new)`); continue; }
  // the bundle job (§2, over the window): the runner's workflow is the one file outside desktop/ it changes
  if (f === '.github/workflows/desktop.yml') { say(`ok   ${f}: the runner's workflow (the bundle job, §2g)`); continue; }
  // the owner's ruling (Ask 2c): the folder-words census's baseline, by its own command, its counts only
  if (f === 'tests/unit/folder-words-baseline.json') {
    const lines = git(['diff', '-U0', pin, '--', f]).split(/\r?\n/).filter(l => /^[-+] /.test(l));
    // the three counts ruling 2c names, and no other line
    const THREE = ['src/core/app-words.ts', 'src/middle/settings-world.ts', 'src/ui/open-world-file.ts'];
    const counts = lines.every(l => { const m = /^[-+] {2}"(src\/[\w/.-]+\.ts)": \d+,?$/.exec(l); return m && THREE.includes(m[1]); });
    if (counts) say(`ok   ${f}: the census's baseline, counts only (Ask 2c)`); else { bad++; say(`BAD  ${f}: a line that is not a count`); }
    continue;
  }
  if (!ROUND_A.has(f) && !ROUND_B.has(f)) { say(`BAD  ${f}: not on the allowed list`); bad++; continue; }
  // round A's six, as round A's owner ruled them (its check-web.mjs); round B's lines in them are read too
  if (ROUND_A.has(f) && !ROUND_B.has(f)) { say(`ok   ${f} (round A's seam)`); continue; }
  if (!/\.[cm]?[jt]sx?$/.test(f)) { say(`BAD  ${f}: not a script the parser reads`); bad++; continue; }
  const diff = git(['diff', '-U0', pin, '--', f]);
  // both sides read whole by the parser: the branch's file and the pin's (a file new since the pin has no pin side)
  const now = read(readFileSync(join(REPO, f), 'utf8'), f);
  const pinText = spawnSync('git', ['show', `${pin}:${f}`], { cwd: REPO, encoding: 'utf8', maxBuffer: 1 << 28 });
  const was = read(pinText.status === 0 ? pinText.stdout : '', f);
  const unread = [...now.errors.map(e => `the branch's file does not parse: ${e}`), ...was.errors.map(e => `the pin's file does not parse: ${e}`)];
  if (unread.length) { bad++; say(`BAD  ${f}`); for (const p of unread.slice(0, 4)) say(`       ${p}`); continue; }
  const problems = [];
  let imports = 0;
  const hunks = diff.split(/^@@ /m).slice(1).map((hunk) => {
    const head = /^-(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))?/.exec(hunk);
    const oldCount = head[2] === undefined ? 1 : Number(head[2]), count = head[4] === undefined ? 1 : Number(head[4]);
    // a hunk with no lines on one side names the line before it
    return { oldStart: Number(head[1]) - (oldCount ? 1 : 0), oldCount, start: Number(head[3]) - (count ? 1 : 0), count };
  });
  for (const { oldStart, oldCount, start, count } of hunks) {
    // the removed lines as the parser read them in the pin's file, blank ones left out
    const rc = was.code.slice(oldStart, oldStart + oldCount), rm = was.mask.slice(oldStart, oldStart + oldCount);
    const removed = rc.map((c, j) => ({ c: c.trim(), m: rm[j].trim() })).filter(r => r.c);
    const removedFlat = flat(removed.map(r => r.c).join('\n'), removed.map(r => r.m).join('\n'));
    const lines = Array.from({ length: count }, (_, j) => lineOf(now, start + j));
    // the web's text kept (the gate's SHOULD-4): with every shell branch and test taken out of the added text,
    // each removed line comes back whole. Words added to a web sentence, or a sentence cut into pieces, are red.
    const webAdded = flat(lines.map(l => l.c).join('\n'), lines.map(l => l.m).join('\n'));
    for (const r of removed) if (!webAdded.includes(flat(r.c, r.m))) problems.push(`a web line changed: ${JSON.stringify(r.c.slice(0, 100))}`);
    for (let j = 0; j < count; j++) {
      const t = now.code[start + j].trim();
      // a line that is blank once its comments are out is skipped; a line with code beside a comment is read
      if (!t) continue;
      if (IMPORT_OK.test(t)) { imports++; continue; }
      const { kinds, c, m } = lines[j];
      const n = start + j + 1;
      // the else of a flag test is the web's branch: no changed line sits there (the gate's SHOULD-4; gate 5's SHOULD-10)
      if (kinds.has(E)) { problems.push(`line ${n} in the else of a ${FLAG} test: ${JSON.stringify(t.slice(0, 100))}`); continue; }
      // all of it the shell's branch or the test itself: the shell's code
      if (!kinds.has(O) && !kinds.has(W)) continue;
      if (!kinds.has(T) && !kinds.has(S) && !kinds.has(W)) { problems.push(`line ${n} outside a ${FLAG} test: ${JSON.stringify(t.slice(0, 100))}`); continue; }
      // the rest of the line, as the web reads it (the shell's branches and the tests cut out), is the pin's text:
      // a web branch or arm (gate 2's NOTE-S), a line beside a flag test (gate 3's NOTE-AA), code after a flag
      // block's own `}` (gate 5's SHOULD-10). A web reading that is one plain string is also compared by its
      // words: the pin may have had them bare in a template.
      const m1 = m.trim(), c1 = c.trim();
      const read = [flat(c, m), ...(/^(['"`])_*\1$/.test(m1) ? [flat(c1.slice(1, -1), m1.slice(1, -1))] : [])];
      if (!read.some(x => removedFlat.includes(x))) problems.push(`line ${n} ${kinds.has(W) ? "in the web's branch" : `beside a ${FLAG} test`}, not the pin's text as the web reads it: ${JSON.stringify(c1.slice(0, 100))}`);
    }
  }
  // the unchanged lines (gate 5's NOTE-AF): an added test or comment can change what a line the diff leaves alone
  // means. Each reads as it did at the pin: the same code, the same strings, and in no shell branch the pin's line
  // was not in already. The web's text kept, for the lines the diff does not show. An unchanged line in the else
  // of a flag test, or in a web branch, is still the web's (`… } else` above a web line, worlds-sidebar.ts:320).
  const added = new Set(hunks.flatMap(h => Array.from({ length: h.count }, (_, j) => h.start + j)));
  let shift = 0, h = 0;
  for (let i = 0; i < now.code.length; i++) {
    while (h < hunks.length && hunks[h].start + hunks[h].count <= i) { shift += hunks[h].count - hunks[h].oldCount; h++; }
    if (added.has(i)) continue;
    const p = i - shift;
    if (p < 0 || p >= was.code.length) continue;
    const a = lineOf(now, i), b = lineOf(was, p);
    if (now.code[i].trim() !== was.code[p].trim() || now.mask[i].trim() !== was.mask[p].trim()) problems.push(`line ${i + 1}, unchanged, no longer reads as at the pin (a comment or a string around it changed): ${JSON.stringify(was.code[p].trim().slice(0, 100) || now.mask[i].trim().slice(0, 100))}`);
    else if (a.kinds.has(S) && !b.kinds.has(S)) problems.push(`line ${i + 1}, unchanged, is now in the shell's branch (the web build loses it): ${JSON.stringify(now.code[i].trim().slice(0, 100))}`);
  }
  if (imports > 1) problems.push(`${imports} added imports`);
  if (problems.length) { bad++; say(`BAD  ${f}`); for (const p of problems.slice(0, 12)) say(`       ${p}`); }
  else say(`ok   ${f}${ROUND_A.has(f) ? ' (round A)' : ''}`);
}
const unlisted = [...ROUND_B].filter(f => !changed.includes(f));
if (unlisted.length) say(`listed but unchanged: ${unlisted.join(', ')}`);
say(`${changed.length} files outside desktop/; ${bad} not as §2a allows`);
process.exit(bad ? 1 : 0);
