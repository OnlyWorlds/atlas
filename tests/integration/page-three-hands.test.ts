/**
 * Three people on one page (`page-two-saves.test.ts` has two): edits, a paragraph put back after it was taken out, answers
 * that are lost, saves between a read and a send. Nobody's words are gone, no paragraph stands more often than it was
 * written, and it settles. `PAGE_DICE` sets the runs.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { aPage, dice, edited, wordsOf } from '../fixtures/page-dice';
import { anew, everybody, online, page, type Policy, type Side } from '../fixtures/page-sides';

afterEach(anew);
const RUNS = Number(process.env.PAGE_DICE ?? 40);
const count = (text: string, part: string): number => text.split(part).length - 1;
const paragraphs = (text: string): string[] => text.split('\n\n').filter(Boolean);
const timesIn = (list: string[], one: string): number => list.filter(p => p === one).length;

async function thrown(seed: number, policy: Policy): Promise<{ rows: number; said: number; lost: number }> {
  anew();
  const d = dice(seed * 31 + 5);
  const sides = await everybody(aPage('b', d, 5), policy, ['ada', 'bram', 'cid']);
  /** What each did to a word last, and how often a paragraph was written, by anybody. */
  const last = new Map<string, Map<string, 'put' | 'out'>>();
  const written = new Map<string, number>();
  for (const p of paragraphs(sides[0].story)) written.set(p, timesIn(paragraphs(sides[0].story), p));
  const words = wordsOf(sides[0].story);
  const before = new Map<string, string>();
  let [said, lost] = [0, 0];

  const write = async (side: Side, story: string): Promise<void> => {
    const was = side.story;
    before.set(side.who, was);
    await side.write(story);
    const [had, has] = [paragraphs(was), paragraphs(story)];
    for (const p of new Set(has)) written.set(p, (written.get(p) ?? 0) + Math.max(0, timesIn(has, p) - timesIn(had, p)));
    for (const w of new Set([...wordsOf(was), ...wordsOf(story)])) {
      words.add(w);
      const by = count(story, w) - count(was, w);
      if (by === 0) continue;
      if (!last.has(w)) last.set(w, new Map());
      last.get(w)!.set(side.who, by > 0 ? 'put' : 'out');
    }
  };
  const change = async (side: Side): Promise<void> => {
    const now = paragraphs(side.story);
    // What this person's last change took out, and no other text has the words of, comes back in its place.
    const then = paragraphs(before.get(side.who) ?? '');
    const at = then.findIndex(p => !now.includes(p) && ![...wordsOf(p)].some(w => count(side.story, w) > 0));
    if (at >= 0 && d.chance(0.4)) await write(side, page(...now.slice(0, at), then[at], ...now.slice(at)));
    else await write(side, edited(side.story, side.who[0], d));
  };
  const round = async (side: Side, kind: number): Promise<void> => {
    const r = await (kind === 0 ? side.engine.pushOnce() : kind === 1 ? side.engine.pullNow() : side.engine.syncNow());
    said += r.both_texts_ids?.length ?? 0;
  };

  for (let step = 0; step < 16; step++) {
    const i = d.int(3);
    const [side, other] = [sides[i], sides[(i + 1 + d.int(2)) % 3]];
    if (d.chance(0.5)) { await change(side); continue; }
    const losing = side.lose = d.chance(0.25);
    if (d.chance(0.35)) side.between = async () => {
      if (d.chance(0.5)) await change(other);
      if (d.chance(0.6)) await round(other, 0); else await change(side);
    };
    await round(side, d.int(3));
    if (losing && !side.lose) lost++;
    side.between = null;
    side.lose = false;
  }
  for (const side of sides) await side.start();
  let rounds = 0;
  for (; rounds < 8; rounds++) {
    for (const side of sides) side.updates = 0;
    for (const side of sides) await round(side, 2);
    if (sides.every(side => side.updates === 0 && side.story === online())) break;
  }
  let rows = 0;
  for (const side of sides) rows += (await side.rows()).length;
  const all = page(online(), ...sides.map(side => side.story));
  expect([...words].filter(w => count(all, w) === 0 && ![...(last.get(w)?.values() ?? [])].includes('out')), `seed ${seed}: lost`).toEqual([]);
  if (rows === 0) {
    expect(rounds, `seed ${seed}: settled`).toBeLessThan(8);
    const there = paragraphs(online());
    expect(there.filter(p => timesIn(there, p) > Math.max(1, written.get(p) ?? 1)), `seed ${seed}: more often than it was written`).toEqual([]);
  }
  return { rows, said, lost };
}

describe('dice: three folders, one OnlyWorlds', () => {
  for (const policy of ['pause-and-review', 'local-wins'] as const) it(policy, async () => {
    let [asked, said, lost] = [0, 0, 0];
    for (let seed = 1; seed <= RUNS; seed++) {
      const r = await thrown(seed, policy);
      if (r.rows > 0) asked++;
      said += r.said;
      lost += r.lost;
    }
    if (process.env.PAGE_DICE) process.stderr.write(`three hands, ${policy}: ${RUNS} runs, ${lost} answers lost, ${asked} ended asking, ${said} pages said\n`);
    expect(said).toBeGreaterThan(0);
    // One lost answer in four rounds is far more than there is: about three in ten of them end in a question.
    expect(asked).toBeLessThan(RUNS / 3);
  }, 290_000);
});
