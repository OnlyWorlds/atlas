/**
 * What holds for one text of a page whoever writes in it, with dice, through the real editor (DESIGN_SHARING.md #74):
 * who types alone changes only what they typed in, no word is lost, no code and no comment is left open, what stands
 * twice is said, and undo and redo take back only one's own.
 *
 * `PAGE_DICE` runs of each instead of the few of every day, `PAGE_SEED` another beginning, `PAGE_FROM` the first run: one
 * that failed is made again alone.
 */
import { afterEach, it, expect } from 'vitest';
import { writeFileSync } from 'node:fs';
import { marked } from 'marked';
import { OpenPage } from '../fixtures/open-page';
import { unitsOf } from '../../src/core/page-units';

const RUNS = Number(process.env.PAGE_DICE ?? 150);
const SEED = Number(process.env.PAGE_SEED ?? 1);
const FROM = Number(process.env.PAGE_FROM ?? 0);
let page: OpenPage | null = null;
afterEach(() => { page?.close(); page = null; });
const open = (text: string): OpenPage => { page?.close(); return (page = new OpenPage(text)); };

/** Seeded dice (mulberry32), and texts made with them, each word of which is there once. */
class Dice {
  private made = 0;
  constructor(private a: number) {}
  roll(n: number): number {
    this.a = (this.a + 0x6d2b79f5) | 0;
    let t = Math.imul(this.a ^ (this.a >>> 15), 1 | this.a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * n);
  }
  pick<T>(of: readonly T[]): T { return of[this.roll(of.length)]; }
  word(): string { return `q${this.made++}z`; }
  private under(text: string, by: number): string { return text.replace(/^(?=.)/gm, ' '.repeat(by)); }
  private code(): string { return this.pick([() => `\`\`\`\n${this.word()}\n\n${this.word()}\n\`\`\``, () => `\`\`\`js\n${this.word()}\n\n- ${this.word()}\n# ${this.word()}\n\`\`\``, () => `~~~\n${this.word()}\n\`\`\`\n\n${this.word()}\n~~~`])(); }
  private quote(): string { return this.pick([() => `> ${this.word()}\n> ${this.word()}`, () => `> ${this.word()}\n>\n> \`\`\`\n> ${this.word()}\n>\n> ${this.word()}\n> \`\`\``])(); }
  private list(depth: number, mark: (i: number) => string, gap: string): string {
    return Array.from({ length: 1 + this.roll(4) }, (_, i) => {
      const own = mark(i);
      const far = own.length + 1;
      const what = this.roll(11);
      let more = '';
      if (what < 3 && depth > 0) more = `\n${this.under(this.list(depth - 1, this.pick([() => '-', () => '*', (n: number) => `${n + 1}.`, (n: number) => `${n + 1})`]), '\n'), far)}`;
      else if (what === 4) more = `\n\n${this.under(this.word(), far)}`;
      else if (what === 5) more = `${this.pick(['\n', '\n\n'])}${this.under(this.code(), far)}`;
      else if (what === 6) more = `${this.pick(['\n', '\n\n'])}${this.under(this.quote(), far)}`;
      return `${own} ${this.word()} ${this.word()}${more}`;
    }).join(gap);
  }
  private years(): string { let year = 900; return Array.from({ length: 2 + this.roll(3) }, () => `${year += 1 + this.roll(150)}. ${this.word()} ${this.word()}`).join('\n'); }
  private row(): string { return `| ${this.word()} | ${this.word()} |`; }
  block(): string {
    const gap = this.pick(['\n', '\n', '\n\n']);
    return this.pick([
      () => `${this.word()} ${this.word()}`, () => `${this.word()} ${this.word()} ${this.word()}`, () => `__${this.word()}__ *${this.word()}*`, () => `## ${this.word()}`, () => `${this.word()} ${this.word()}\n---`, () => '***',
      () => this.list(2, () => '-', gap), () => this.list(2, () => '*', gap), () => this.list(2, i => `${i + 1}.`, gap), () => this.list(1, i => `${i + 1})`, gap), () => this.list(1, i => `${i + 3}.`, gap), () => this.list(0, () => '1.', '\n'),
      () => this.years(), () => this.years(), () => this.code(), () => this.code(), () => this.quote(), () => `<!-- ${this.word()}\n\n${this.word()} -->`, () => `<script>\n${this.word()}\n\n${this.word()}\n</script>`, () => `<!-- ${this.word()}\n\n\`\`\`\n${this.word()} -->`,
      () => `${this.row()}\n|---|:-:|\n${this.row()}\n${this.row()}`, () => `[${this.word()}]: https://a.test/x "${this.word()}"`, () => `${this.word()}\n- ${this.word()}\n- ${this.word()}`, () => `${this.word()}\n${this.code()}\n${this.word()}`,
      // Right under a list's last point, with no empty line between.
      () => `${this.list(2, () => '-', '\n')}\n${this.word()} ${this.word()}`, () => `${this.list(1, i => `${i + 1}.`, '\n')}\n${this.word()}`,
    ])();
  }
  text(): string {
    const text = Array.from({ length: 2 + this.roll(4) }, () => this.block()).join('\n\n');
    // Now and then what is under a point is moved in with tabs.
    return this.roll(8) === 0 ? text.replace(/^ {4}/gm, '\t') : text;
  }
}

const wordsOf = (text: string): string[] => text.match(/q\d+z/g) ?? [];
const said = (text: string): Map<string, number> => { const times = new Map<string, number>(); for (const w of wordsOf(text)) times.set(w, (times.get(w) ?? 0) + 1); return times; };
/** Words somebody took away; of one that stood twice, one of the two, and the other hand may take the other. */
const fewer = (was: Map<string, number>, is: Map<string, number>): string[] => [...was].filter(([w, n]) => (is.get(w) ?? 0) < n).map(([w]) => w);
/** Code or a comment that nothing closes, as a Markdown reader has it: all that comes after is read as part of it. */
const leftOpen = (text: string): string[] => codeIn(text).open;
function codeIn(text: string): { open: string[]; count: number } {
  const out: string[] = [];
  let count = 0;
  const walk = (tokens: readonly { type: string; raw: string; tokens?: never[]; items?: never[] }[]): void => {
    for (const t of tokens) {
      const fence = t.type === 'code' ? /^ {0,3}(`{3,}|~{3,})/.exec(t.raw)?.[1] : undefined;
      if (fence) count++;
      if (fence && !new RegExp(`\\n {0,3}${fence[0]}{${fence.length},}\\s*$`).test(t.raw)) out.push(t.raw);
      if (t.type === 'html' && t.raw.trimStart().startsWith('<!--') && !t.raw.includes('-->')) out.push(t.raw);
      if (t.tokens) walk(t.tokens);
      if (t.items) walk(t.items);
    }
  };
  walk(marked.lexer(text) as never);
  return { open: out, count };
}

/** A letter somewhere, a new line, two joined, words deleted. Gives back what was deleted. */
function typeSomething(dice: Dice, p: OpenPage, mine: Set<string>, how = dice.roll(8)): string[] {
  const words = wordsOf(p.says()).filter(w => p.find(w) >= 0);
  if (words.length === 0) return [];
  const at = dice.pick(words);
  const w = dice.word();
  const was = said(p.says());
  if (how < 4) { p.typeAfter(at, ` ${w}`); mine.add(w); } else if (how < 6) { p.caretAfter(at).enter().type(w); mine.add(w); } else if (how === 6) {
    p.editor.commands.setTextSelection(p.find(at));
    p.editor.commands.joinBackward();
  } else p.replace(at, '');
  return fewer(was, said(p.says()));
}
/** What somebody else makes of a page, in any editor; and which words they took out of it. */
function theyChange(dice: Dice, story: string, theirs: Set<string>): { story: string; gone: string[] } {
  let their = story;
  for (let n = 1 + dice.roll(3); n > 0; n--) {
    const lines = their.split('\n');
    const at = dice.pick(lines.map((l, i) => (/q\d+z/.test(l) ? i : -1)).filter(i => i >= 0));
    if (at === undefined) break;
    const w = dice.word();
    const line = lines[at];
    const how = dice.roll(10);
    if (how === 9) {
      // An empty line taken out, no code or comment parted by it: what stood under it may go on in what stands before.
      const close = unitsOf(their).map(u => their.slice(u.from, u.to));
      if (close.length > 1) { const k = 1 + dice.roll(close.length - 1); their = their.replace(`${close[k - 1]}\n\n${close[k]}`, () => `${close[k - 1]}\n${close[k]}`); }
      continue;
    }
    const mark = /^( *(?:[-*]|\d+[.)]) )/.exec(line)?.[1];
    if (how === 0 && /^\d{3,}\. /.test(line)) lines[at] = line.replace(/^\d+/, year => String(+year + 1));
    else if (how === 1) { lines.push('', w); theirs.add(w); } else if (how === 2) { lines.unshift(w, ''); theirs.add(w); } else if (how < 5 && mark) { lines.splice(at, 0, mark + w); theirs.add(w); } else if (how === 5) {
      const units = unitsOf(their);
      const u = dice.pick(units);
      if (units.length < 2) continue;
      const rest = [their.slice(0, u.from).trimEnd(), their.slice(u.to).replace(/^\n+/, '')].filter(Boolean);
      their = rest.join(u.list && units[units.indexOf(u) - 1]?.list === u.list && units[units.indexOf(u) + 1]?.list === u.list ? '\n' : '\n\n');
      continue;
    } else { lines[at] = line.replace(/(q\d+z)(?!.*q\d+z)/, `$1 ${w}`); theirs.add(w); }
    their = lines.join('\n');
  }
  const is = said(their);
  // One they wrote and took away again was never there.
  for (const w of [...theirs]) if (!is.has(w) && !story.includes(w)) theirs.delete(w);
  return { story: their, gone: fewer(said(story), is) };
}
/** Each point whose number says something itself, by that and each of its words. */
const datesOf = (text: string): string[][] => (text.match(/^\d{3,}\. .*/gm) ?? []).map(line => wordsOf(line).map(w => `${line.split('.')[0]}. ${w}`));
const missing = (words: Iterable<string>, text: string, gone: ReadonlySet<string>): string[] => { const is = said(text); return [...new Set(words)].filter(w => !gone.has(w) && !is.has(w)); };

it('who types alone changes the one they typed in, and all the rest stays byte for byte', () => {
  for (let run = FROM; run < FROM + RUNS; run++) {
    const dice = new Dice(SEED * 1_000_003 + run);
    const text = dice.text();
    const p = open(text);
    const spots = wordsOf(p.editor.state.doc.textContent);
    if (spots.length === 0) continue;
    const spot = dice.pick(spots);
    const year = dice.pick(datesOf(text))?.[0].split('. ')[0];
    // Years that run on are a list to the editor, and their numbers nobody's to type over.
    if (year && p.find(`${year}.`) >= 0 && dice.roll(2)) {
      // The same number may stand in two lists: the first is typed over.
      p.replace(`${year}.`, '777.').save();
      expect(p.story, `run ${run}\n${text}`).toBe(text.replace(new RegExp(`^${year}\\.`, 'm'), '777.'));
      continue;
    }
    p.typeAfter(spot, 'Q').save();
    const unit = unitsOf(text).find(u => text.slice(u.from, u.to).includes(spot))!;
    const wrong = `run ${run}, ${spot}\n${text}\n=====\n${p.story}`;
    expect(p.story.startsWith(text.slice(0, unit.from)), wrong).toBe(true);
    expect(p.story.endsWith(text.slice(unit.to)), wrong).toBe(true);
    expect(p.story, wrong).toContain(`${spot}Q`);
    expect(missing(wordsOf(text), p.story, new Set()), wrong).toEqual([]);
    expect(leftOpen(p.story), wrong).toEqual([]);
    const once = p.story;
    p.save();
    expect(p.story, wrong).toBe(once);
  }
}, 200_000);

it('of two, no word is lost, nothing is left open, what stands twice is said, and undo and redo take back only one\'s own', () => {
  const counts = { met: 0, both: 0, refused: 0, undone: 0, redrawn: 0 };
  for (let run = FROM; run < FROM + RUNS; run++) {
    const dice = new Dice(SEED * 2_000_003 + run);
    const text = dice.text();
    const p = open(text);
    const log: string[] = [text];
    const [mine, theirs, gone] = [new Set<string>(), new Set<string>(), new Set<string>()];
    const all = wordsOf(text);
    /** Words of theirs that stood in the open text when it last met the page; others stand beside it. */
    const came = new Set<string>();
    let both = false;
    /** What was typed opened code or a comment, or made it words: a line with no indent in code under a point. */
    let opened = false;
    let drawn = 0;
    /** Words of mine that were undone. */
    let undone = false;
    for (let step = 0; step < 10; step++) {
      const act = dice.roll(10);
      const before = p.says();
      if (act < 4) { for (const w of typeSomething(dice, p, mine)) gone.add(w); const is = codeIn(p.says()); opened ||= is.open.length > 0 || is.count < codeIn(before).count; log.push(`-- I typed\n${p.says()}`); } else if (act < 6) {
        const their = theyChange(dice, p.story, theirs);
        for (const w of their.gone) gone.add(w);
        opened ||= leftOpen(their.story).length > 0;
        log.push(`-- they wrote\n${their.story}`);
        // Each point with a number they gave it: one of its words has it still, whatever I did to the others.
        const dated = datesOf(p.story).flat();
        const dates = datesOf(their.story).filter(point => point.length > 0 && !point.some(d => dated.includes(d)));
        // Now and then the page is left first, and the write refused; the file had theirs by then, or not yet.
        const leaves = dice.roll(4) === 0;
        if (leaves) log.push('-- left, refused, and back');
        const twice = leaves ? p.leaveAndComeBack(dice.roll(2) ? their.story : p.story, their.story) : p.theyWrite(their.story).save();
        both ||= twice;
        const once = p.story;
        p.save();
        expect(p.story, `run ${run}\n${log.join('\n')}\n-- met\n${once}\n-- saved again, with nothing typed`).toBe(opened ? p.story : once);
        came.clear();
        for (const w of wordsOf(p.says())) if (theirs.has(w)) came.add(w);
        expect(missing([...all, ...theirs], p.story, gone), `run ${run}\n${log.join('\n')}\n-- met\n${p.story}`).toEqual([]);
        counts.met++;
        if (twice) counts.both++;
        if (p.redrawn > drawn) counts.redrawn++;
        if (p.redrawn > drawn) {
          // Among the same letters, where their line is still there.
          const [was, is] = p.caret!;
          const [line, now] = [was.lines[was.line], is.lines[is.line]];
          if (line && is.lines.includes(line)) expect([now, is.before], `run ${run}\n${log.join('\n')}\n-- the caret\n${p.says()}`).toEqual([line, was.before]);
        }
        drawn = p.redrawn;
        expect(dates.filter(point => !point.some(d => datesOf(p.story).flat().includes(d) || gone.has(d.split(' ').pop()!))), `run ${run}\n${log.join('\n')}\n-- met\n${p.story}`).toEqual([]);
        log.push(`-- met${twice ? ', both' : ''}\n${p.story}\n-- editor\n${p.says()}`);
      } else if (act < 9) {
        const what = dice.roll(3) === 0 ? 'redo' as const : 'undo' as const;
        p.editor.commands[what]();
        undone = true;
        // My own words that this brought back, where they had changed them meanwhile: that is what was asked for.
        both ||= [...said(p.says()).values()].some(n => n > 1);
        counts[p.says() === before ? 'refused' : 'undone']++;
        log.push(`-- ${what}\n${p.says()}`);
        const wrong = `run ${run}\n${log.join('\n')}`;
        expect(missing(wordsOf(before).filter(w => theirs.has(w)), p.says(), gone), wrong).toEqual([]);
      } else { p.save(); log.push(`-- saved\n${p.story}`); }
      const wrong = `run ${run}\n${log.join('\n')}`;
      expect(missing(came, p.says(), gone), wrong).toEqual([]);
    }
    p.save();
    log.push(`-- saved\n${p.story}`);
    const wrong = `run ${run}\n${log.join('\n')}`;
    expect(missing([...all, ...theirs, ...(undone ? [] : mine)], p.story, gone), wrong).toEqual([]);
    if (!opened) expect(leftOpen(p.story), wrong).toEqual([]);
    if (!both) expect([...said(p.story)].filter(([, n]) => n > 1), wrong).toEqual([]);
  }
  if (process.env.PAGE_DICE) writeFileSync(`${process.env.PAGE_OUT ?? '.'}/dice-${SEED}.json`, JSON.stringify(counts));
}, 200_000);
