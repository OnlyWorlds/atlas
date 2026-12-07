// The page suite's planted faults (§6: each check shown red on its planted fault, then green with the
// plant removed). `node window/test/plant.mjs [<id> ...]` (in desktop/): each plant is applied to the
// source, the page built, its check run and expected red; the plant is taken out, the page built
// again, the check run and expected green. Each outcome is a line of desktop/measurements/window-planted.jsonl.
import { readFileSync, writeFileSync, appendFileSync, mkdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const WINDOW = resolve(here, '..');
const LOG = resolve(WINDOW, '../measurements/window-planted.jsonl');

export const PLANTS = [
  { id: 'W5-stale-reading', check: 'W5', file: 'src/store.ts', find: 'if (i >= 0) d.attachments[i] = a;', put: 'if (i >= 0) d.attachments[i] = { ...a, worlds: d.attachments[i].worlds };', spec: 'states', grep: 'Reading now until its answer', says: 'a row that keeps Reading now after the answer' },
  { id: 'W5-other-world-question', check: 'W5', file: 'src/view.ts', find: "const qs = store.door && store.door.state === 'on' ? store.door.questions : [];", put: "const qs = store.door && store.door.state === 'on' ? store.door.questions.filter((x) => x.world === store.openWorldId()) : [];", spec: 'states', grep: 'for this world and another', says: 'a question for another world not shown' },
  { id: 'W5-count-filter', check: 'W5', file: 'src/view.ts', find: "read: num(grouped.filter((g) => g.line.kind === 'read').length) + plus,", put: 'read: num(grouped.length) + plus,', spec: 'states', grep: 'answered forms', says: 'a count that does not follow its filter' },
  { id: 'W12-reworded', check: 'W12', file: 'src/words.ts', find: "once: 'Allowed this time; asked again next time',", put: "once: 'Allowed this time; asked next time',", spec: 'states', grep: 'long and strange', says: 'one sentence reworded' },
  { id: 'W8-rebuilt', check: 'W8', file: 'src/main.ts', find: '  patchKids(elScroll, p.body);', put: '  elScroll.replaceChildren();\n  patchKids(elScroll, p.body);', spec: 'keepup', grep: '100 presses', says: 'a list built again from nothing on every line, with a press held across one' },
  { id: 'W9-no-name', check: 'W9', file: 'src/view.ts', find: "btn(SAY.reset, 'reset', n, { cls: 'quiet sm', label: SAY.reset + ' for ' + shown(shownOf(n)),", put: "btn('', 'reset', n, { cls: 'quiet sm', label: null,", spec: 'reach', grep: 'every press has a name', says: 'a press with no name and no role' },
  { id: 'W9-no-wrap', check: 'W9', file: 'src/style.css', find: '.at b { color: var(--hi); font-size: 13px; font-weight: 700; overflow-wrap: anywhere }', put: '.at b { color: var(--hi); font-size: 13px; font-weight: 700; white-space: nowrap }', spec: 'reach', grep: 'panel width of 360', says: 'a row that does not wrap' },
  { id: 'W9-contrast', check: 'W9', file: 'src/style.css', find: '--grey: #8592a8;', put: '--grey: #4a5160;', spec: 'reach', grep: 'contrast', says: 'quiet text below 4.5 to 1' },
  { id: 'G3-S2-floor-newest', check: 'B2-M1 (G3-S2)', file: 'src/store.ts', find: '    return open === null ? top : Math.min(top, open);', put: '    return top;', spec: 'gate2', grep: 'B2-M1', says: 'a gap read down to the newest line held alone, leaving an older read not yet (guess 21)' },
  { id: 'G3-N1-always-replace', check: 'G3-N1', file: 'src/store.ts', find: "    if ((held.kind === 'read' && !held.answered && l.answered) || (held.kind === 'problem' && !held.cleared_at && l.cleared_at)) this.addLine(l);", put: '    this.addLine(l);', spec: 'gate3', grep: 'G3-N1', says: 'a record answer always replacing the line held, an event folded since undone (guess 22)' },
  { id: 'OR1-N6-box-unnamed', check: 'OR1-N6', file: 'src/view.ts', find: "role: 'group', 'aria-label': boxName },", put: "role: 'group' },", spec: 'owner1', grep: 'N6', says: 'a question box with no name' },
  { id: 'OR1-N6-no-spaces', check: 'OR1-N6', file: 'src/view.ts', find: "return h('span', { class: 'srsp', key }, ' ');", put: "return h('span', { class: 'srsp', key }, '');", spec: 'owner1', grep: 'N6', says: 'a problem line whose parts are read with nothing between them' },
  { id: 'OR1-N6-press-unnamed', check: 'OR1-N6', file: 'src/view.ts', find: "label: SAY.showFileNamed.replace('<file>', () => what),", put: '', spec: 'owner1', grep: 'N6', says: 'Show the file named by its words alone, with two problems standing' },
  { id: 'G8-M1-sp-collapsed', check: 'G8-M1', file: 'src/style.css', find: '.srsp { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: pre }', put: '.srsp { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: pre }\n.sp { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: pre }', spec: 'layout', grep: 'M-1', says: 'the leg-8 rule of the screen reader\'s space back on .sp, the page\'s flex spacer' },
  { id: 'G8-N2-string-replace', check: 'G8-N2', file: 'src/view.ts', find: "label: SAY.readNamedAgain.replace('<file>', () => what),", put: "label: SAY.readNamedAgain.replace('<file>', what),", spec: 'owner1', grep: 'N2', says: 'a name put in a press name by a string replacement, its dollar patterns expanded' },
  { id: 'OR1-N5-bar-selects', check: 'OR1-N5', file: 'src/style.css', find: 'min-width: 0; user-select: none }', put: 'min-width: 0 }', spec: 'owner1', grep: 'N5', says: 'the bar of the app whose words a drag selects' },
  { id: 'W13-markup', check: 'W13', file: 'src/vdom.ts', find: "  if (typeof v === 'string') return document.createTextNode(v);", put: "  if (typeof v === 'string') { if (v.includes('<')) { const t = document.createElement('span'); t.innerHTML = v; return t; } return document.createTextNode(v); }", spec: 'text', grep: 'markup', says: 'one value set as markup' },
];

function run(spec, grep) {
  const r = spawnSync(process.execPath, [join(here, 'run.mjs'), spec, '-g', grep], { cwd: WINDOW, encoding: 'utf8', env: process.env });
  return { ok: r.status === 0, tail: (r.stdout + r.stderr).split(/\r?\n/).filter((l) => /✓|✘|passed|failed/.test(l)).slice(-6).join('\n') };
}

const want = process.argv.slice(2);
mkdirSync(dirname(LOG), { recursive: true });
let bad = 0;
for (const p of PLANTS.filter((x) => !want.length || want.includes(x.id))) {
  const f = join(WINDOW, p.file);
  const orig = readFileSync(f, 'utf8');
  if (!orig.includes(p.find)) throw new Error(`${p.id}: its line is not in ${p.file}`);
  let red;
  try {
    writeFileSync(f, orig.replace(p.find, p.put));
    red = run(p.spec, p.grep);
  } finally {
    writeFileSync(f, orig);
  }
  const green = run(p.spec, p.grep);
  const line = { at: new Date().toISOString(), plant: p.id, check: p.check, fault: p.says, planted: red.ok ? 'green (the check missed it)' : 'red', removed: green.ok ? 'green' : 'red' };
  if (red.ok || !green.ok) bad++;
  appendFileSync(LOG, JSON.stringify(line) + '\n');
  console.log(`${p.id}: planted ${line.planted}, removed ${line.removed}`);
}
process.exit(bad ? 1 : 0);
