/**
 * What an Event has gained since a story was made of it (1.174.0): what counts as more, what the story has already, and
 * the words as they are shown.
 */
import { describe, expect, it } from 'vitest';
import { storyOfTold, takenOver } from '../../src/core/told';
import { gainedSince, SINCE_SHOWN, toldNoteOf, toldSince } from '../../src/core/told-since';
import type { Element } from '../../src/core/types';

const id = (n: number) => `0192a000-0000-7000-8000-0000000000${String(n).padStart(2, '0')}`;
const [E, E2, S, JOREN, MOVED] = [1, 2, 3, 4, 5].map(id);
const mk = (type: string, eid: string, extra: Record<string, unknown> = {}): Element => ({ id: eid, type, name: 'x', ...extra }) as unknown as Element;
const TOLD = 'Joren left in the night.\n\nNobody heard the door.';
const CAME = 'Joren came back in the morning. He had the lamp with him.';
const gained = (was: string, now: string) => gainedSince(now, takenOver(was));
/** What is offered of an Event that told `was` and tells `now`, over a story that says `story`. */
const since = (was: string, now: string, story = was, more: Record<string, unknown> = {}, kept: (id: string) => boolean = () => false) =>
  toldSince({ event: E, ...takenOver(was) }, mk('event', E, { description: now, ...more }), story, kept);
const added = (...args: Parameters<typeof since>) => since(...args)?.added ?? null;

describe('what counts as more', () => {
  it('what stands after the text taken over, from a line of its own on', () => {
    expect(gained(TOLD, `${TOLD}\n\n${CAME}`)).toBe(CAME);
    expect(gained(TOLD, `${TOLD}\n${CAME}`)).toBe(CAME);
    expect(gained(TOLD, `${TOLD}\n\n${CAME}\n\nAnd the dog.`)).toBe(`${CAME}\n\nAnd the dog.`);
    // Taken over with the end of its last line.
    expect(gained(`${TOLD}\n`, `${TOLD}\n${CAME}`)).toBe(CAME);
    expect(gained(`${TOLD}\n`, `${TOLD}\n\n${CAME}`)).toBe(CAME);
  });

  it("where the ids in a link's address moved, its lens's too", () => {
    const at = (who: string, lens: string) => `[Joren](ow://character/${who}?lens=${lens}) left in the night.`;
    expect(gained(at(JOREN, E2), `${at(MOVED, S)}\n\n${CAME}`)).toBe(CAME);
  });

  it('nothing where nothing came, or only blank lines', () => {
    for (const now of [TOLD, `${TOLD}\n`, `${TOLD}\n\n  \n\t\n`, `${TOLD}   `]) expect(gained(TOLD, now), JSON.stringify(now)).toBeNull();
    expect(gained(TOLD, `${TOLD}\n\n \n\n${CAME}\n\n`)).toBe(CAME);
  });

  it('nothing where the text was changed further up, shortened, or only its last line went on', () => {
    expect(gained(TOLD, `j${TOLD.slice(1)}\n\n${CAME}`)).toBeNull();
    expect(gained(TOLD, TOLD.slice(0, -4))).toBeNull();
    expect(gained(TOLD, `${TOLD.slice(0, 20)}\n\n${CAME}\n\n${CAME}`)).toBeNull();
    expect(gained(TOLD, `${TOLD} Nor the dog.`)).toBeNull();
    // What was put to that line can't be told, what stands under it can.
    expect(gained(TOLD, `${TOLD} Nor the dog.\n\n${CAME}`)).toBe(CAME);
  });

  it('with the line ends of Windows, and of an old Mac', () => {
    for (const end of ['\r\n', '\r']) {
      const was = TOLD.replace(/\n/g, end);
      expect(gained(was, `${was}${end}${end}${CAME}${end}And the dog.`), JSON.stringify(end)).toBe(`${CAME}\nAnd the dog.`);
      expect(gained(`${was}${end}`, `${was}${end}${CAME}`), JSON.stringify(end)).toBe(CAME);
      expect(gained(was, `${was} Nor the dog.`), JSON.stringify(end)).toBeNull();
    }
  });

  it('with links whose addresses changed as the world went online, each new one as the Event has it', () => {
    const link = (to: string) => `[Joren](ow://character/${to})`;
    expect(gained(`${link(JOREN)} left.`, `${link(MOVED)} left.\n\n${link(MOVED)} came back.`)).toBe(`${link(MOVED)} came back.`);
  });
});

describe('what the story has already', () => {
  it('nothing is offered where all of it stands there word for word, as paragraphs or as lines', () => {
    const now = `${TOLD}\n\n${CAME}\n\nAnd the dog.`;
    expect(added(TOLD, now, `${TOLD}\n\nAnd the dog.\n\n${CAME}`)).toBeNull();
    expect(added(TOLD, now, `${TOLD}  \n${CAME}  \nAnd the dog.  \nI wrote this.`)).toBeNull();
    // A part of a longer line is another sentence.
    expect(added(TOLD, now, `${TOLD}\n\n${CAME} So he said.\n\nAnd the dog.`)).toBe(`${CAME}\n\nAnd the dog.`);
  });

  it('where a part stands there it is offered whole: no line is cut out of the middle', () => {
    const talk = 'No.\n\nHe asked her again.\n\nNo.', code = '```\nknock\n\nopen\n\nshut\n```';
    expect(added(TOLD, `${TOLD}\n\n${talk}`, `${TOLD}\n\nNo.`)).toBe(talk);
    expect(added(TOLD, `${TOLD}\n\n${code}`, `${TOLD}\n\nopen`)).toBe(code);
  });

  it('whatever the address of its links is, and as the editor writes it', () => {
    const line = (to: string) => `[Joren](ow://character/${to}) came back.`;
    expect(added(TOLD, `${TOLD}\n\n${line(JOREN)}`, `${TOLD}\n\n${line(MOVED)}`)).toBeNull();
    expect(added(TOLD, `${TOLD}\n\n1912. It rained on snake_case.`, `${TOLD}\n\n1912\\. It rained on snake\\_case.`)).toBeNull();
  });

  it('where it has none of it, what came stands as the Event has it, its blank lines too', () => {
    const code = '```\nknock\n\n\nknock\n```';
    expect(added(TOLD, `${TOLD}\n\n${code}`)).toBe(code);
  });
});

describe('the words shown', () => {
  it('links by their label, marks and addresses left out, at most so many with an ellipsis', () => {
    expect(since(TOLD, `${TOLD}\n\n[Joren](ow://character/${JOREN}) came **back**.\n\nAnd the dog.`)?.words).toBe('Joren came back. And the dog.');
    const long = since(TOLD, `${TOLD}\n\n${'He walked on. '.repeat(60)}`)!;
    expect(long.words.length).toBeLessThanOrEqual(SINCE_SHOWN);
    expect(long.words).toMatch(/…$/);
    expect(long.added.length).toBeGreaterThan(SINCE_SHOWN);
  });
  it('a rule alone is nothing told', () => expect(since(TOLD, `${TOLD}\n\n---`)).toBeNull());
  it('the note is made of the whole text', () => expect(since(TOLD, `${TOLD} Nor the dog.\n\n${CAME}`)?.took).toEqual(takenOver(`${TOLD} Nor the dog.\n\n${CAME}`)));
});

describe('the Event and the note', () => {
  const now = `${TOLD}\n\n${CAME}`;
  it('an Event whose text may not be passed on says nothing', () => {
    expect(added(TOLD, now)).toBe(CAME);
    expect(since(TOLD, now, TOLD, { hidden: true })).toBeNull();
    expect(since(TOLD, now, TOLD, { known_of: true })).toBeNull();
    expect(since(TOLD, now, TOLD, {}, x => x === E)).toBeNull();
    const note = { event: E, ...takenOver(TOLD) };
    expect(toldSince(note, undefined, TOLD, () => false)).toBeNull();
    expect(toldSince(note, mk('event', E2, { description: now }), TOLD, () => false)).toBeNull();
    expect(toldSince(note, mk('location', E, { description: now }), TOLD, () => false)).toBeNull();
  });

  it('a note in an odd shape is none', () => {
    const good = { event: E, ...takenOver(TOLD) };
    expect(toldNoteOf(mk('narrative', S, { atlas_told: good }))).toEqual(good);
    expect(toldNoteOf({ id: S, type: 'narrative', ...storyOfTold(mk('event', E, { description: TOLD }), 'Book', 0) } as Element)).toEqual(good);
    for (const odd of [undefined, null, 'x', 3, [E], {}, { event: E }, { ...good, event: 3 }, { ...good, print: 7 }, { ...good, length: '48' }, { ...good, length: 0 }, { ...good, length: -1 }, { ...good, length: 1.5 }]) {
      expect(toldNoteOf(mk('narrative', S, { atlas_told: odd })), JSON.stringify(odd)).toBeNull();
    }
    expect(toldSince(null, mk('event', E, { description: now }), TOLD, () => false)).toBeNull();
  });
});
