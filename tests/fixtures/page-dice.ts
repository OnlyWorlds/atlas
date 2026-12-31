/** Random pages and random edits of them, every word its own, for the tests of two people on one page. */
export interface Dice { int: (n: number) => number; chance: (p: number) => boolean }

export function dice(seed: number): Dice {
  let s = (seed * 7919 + 13) & 0x7fffffff;
  const next = (): number => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
  return { int: n => Math.floor(next() * n), chance: p => next() < p };
}

let count = 0;
const word = (who: string): string => `${who}${(count++).toString(36).padStart(5, '0')}q`;
export const wordsOf = (text: string): Set<string> => new Set(text.match(/\b[a-z][0-9a-z]{5,}q\b/g) ?? []);

function paragraph(who: string, d: Dice): string {
  const says = [word(who), word(who), word(who)].join(' ');
  switch (d.int(10)) {
    case 0: return `## ${says}`;
    case 1: return `[ ${word(who)} · element card ]`;
    case 2: return `- ${says}\n- ${word(who)} ${word(who)}`;
    case 3: return `1. ${says}\n2. ${word(who)} x\n3. ${word(who)} y`;
    default: return `${says}.`;
  }
}

export const aPage = (who: string, d: Dice, most = 6): string => Array.from({ length: d.int(most + 1) }, () => paragraph(who, d)).join('\n\n');

/** One to three changes: a paragraph added, changed, taken out or moved, or a point added. */
export function edited(text: string, who: string, d: Dice): string {
  const all = text ? text.split('\n\n') : [];
  for (let n = 1 + d.int(3); n > 0; n--) {
    const [what, i] = [d.int(10), d.int(all.length || 1)];
    if (all.length === 0 || what < 3) all.splice(d.int(all.length + 1), 0, paragraph(who, d));
    else if (what < 7) {
      if (all[i].startsWith('[ ')) continue;
      const lines = all[i].split('\n');
      lines[d.int(lines.length)] += ` ${word(who)}`;
      all[i] = lines.join('\n');
    } else if (what === 7) all.splice(i, 1);
    else if (what === 8) { const [one] = all.splice(i, 1); all.splice(d.int(all.length + 1), 0, one); }
    else if (all[i].startsWith('- ')) all[i] += `\n- ${word(who)}`;
  }
  return all.join('\n\n');
}
