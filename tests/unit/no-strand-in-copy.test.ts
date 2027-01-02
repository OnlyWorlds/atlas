/**
 * "Strand" is a word of the code, the address and the standard's key. What a person reads says "How it began"
 * (1.190.0): two newcomers of three took a tab called "Strand" for a beach.
 */
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import ts from 'typescript';

const SRC = join(__dirname, '..', '..', 'src');

/** A text with its `${…}` taken out: whether somebody reads the word in it. A key or a class name is no sentence. */
function saysStrand(text: string): boolean {
  if (text === 'Strand') return true;
  return /\s/.test(text.trim()) && /(?:^|[\s“"'(>])strands?(?=$|[\s.,:;!?’”"')<])/i.test(text);
}

function texts(file: string, code: string): Array<{ at: string; text: string }> {
  const out: Array<{ at: string; text: string }> = [];
  const source = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true);
  const add = (n: ts.Node, text: string): void => { out.push({ at: `${file}:${source.getLineAndCharacterOfPosition(n.getStart(source)).line + 1}`, text }); };
  const visit = (n: ts.Node): void => {
    if (ts.isStringLiteralLike(n)) add(n, n.text);
    else if (ts.isTemplateExpression(n)) add(n, n.head.text + n.templateSpans.map(s => `…${s.literal.text}`).join(''));
    ts.forEachChild(n, visit);
  };
  visit(source);
  return out;
}

const files = (d: string): string[] => readdirSync(d).flatMap(n => {
  const p = join(d, n);
  return statSync(p).isDirectory() ? files(p) : /\.ts$/.test(n) ? [p] : [];
});

describe('no text a person reads says strand', () => {
  it('in any file of the app; what the changelog said before stays as it was', () => {
    const found = files(SRC).flatMap(f => {
      const rel = relative(SRC, f).split(sep).join('/');
      const code = rel === 'changelog/changelog.data.ts' ? '' : readFileSync(f, 'utf8');
      return /strand/i.test(code) ? texts(rel, code).filter(t => saysStrand(t.text)) : [];
    });
    expect(found.map(t => `${t.at} ${t.text.slice(0, 120)}`)).toEqual([]);
  });

  it('the instrument sees the old words and lets keys and classes be', () => {
    const at = (code: string): string[] => texts('x.ts', code).filter(t => saysStrand(t.text)).map(t => t.text);
    expect(at("b.textContent = t ? 'Picture' : 'Strand';")).toEqual(['Strand']);
    expect(at("const a = 'Skip to the strand';")).toHaveLength(1);
    expect(at('const a = `The strand keeps ${n}.`;')).toHaveLength(1);
    expect(at('const a = `${n} will be the strand\'s ${t}`;')).toHaveLength(1);
    expect(at("pick('strand'); q('[data-role=\"strand-say\"]'); b.className = 'atlas-btn-ghost atlas-writing-workspace-strand';")).toEqual([]);
  });
});
