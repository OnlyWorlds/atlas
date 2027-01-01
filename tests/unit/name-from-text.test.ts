/** The name a story takes from its first line (`src/core/name-from-text.ts`): the cases by hand, the sixty characters as a person counts them, and a megabyte. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NAME_MOST, nameFromText } from '../../src/core/name-from-text';

const ID = '0192a000-0000-7000-8000-000000000d01';
/** Sixty characters and more, with no sentence in it. */
const LONG = 'On the night the ferry did not come back the whole of the quay stood waiting in the snow';

const CASES: Array<[what: string, text: string, name: string]> = [
  ['one line', 'The winter the ferry did not come', 'The winter the ferry did not come'],
  ['the first of several', 'The thaw\nIt came late.', 'The thaw'],
  ['lines ended the Windows way', 'The thaw\r\nIt came late.', 'The thaw'],
  ['the first line that says something', '\n \n---\n***\nThe thaw', 'The thaw'],
  ['two short sentences on one line', 'It snowed. Nobody came.', 'It snowed. Nobody came'],
  ['runs of white space', '  The \t thaw  ', 'The thaw'],
  ['another script', 'Зима. Паром не пришёл', 'Зима. Паром не пришёл'],
  ['a year at its start', '1912. It rained', '1912. It rained'],
  // Before a line.
  ['a heading', '# The thaw', 'The thaw'],
  ['a heading closed again', '## The thaw ##', 'The thaw'],
  ['a tag is no heading', '#thaw in the north', '#thaw in the north'],
  ['a quoted line', '> The thaw', 'The thaw'],
  ['a dash', '- The thaw', 'The thaw'],
  ['an asterisk', '* The thaw', 'The thaw'],
  ['a number', '1. The thaw', 'The thaw'],
  ['a number alone, then a line', '1.\nThe thaw', 'The thaw'],
  ['a number in brackets', '1) The thaw', 'The thaw'],
  ['a day of a month', '12. March 1912', '12. March 1912'],
  ['the second of a list', '2. The thaw', '2. The thaw'],
  ['a tick', '- [x] The thaw', 'The thaw'],
  ['several of them', '> - [ ] # The thaw', 'The thaw'],
  ['minus five', '-5 degrees', '-5 degrees'],
  // What stands over a story.
  ['front matter', '---\ntitle: The quay\ntags: [a, b]\n---\n\n# The thaw\nIt came late.', 'The thaw'],
  ['front matter ended with dots, the Windows way', '---\r\ntitle: The quay\r\n...\r\nThe thaw', 'The thaw'],
  ['front matter that never ends', '---\ntitle: The quay\nThe thaw', 'title: The quay'],
  ['front matter and nothing under it', '---\ntitle: The quay\n---\n', 'title: The quay'],
  ['a line between two rules is no front matter', '---\nThe thaw\n---\nIt came late.', 'The thaw'],
  ['a rule further down', 'The thaw\n---\ntitle: x\n---', 'The thaw'],
  ['a code fence', '```markdown\nThe thaw\n```', 'The thaw'],
  ['a fence of waves', '~~~\nThe thaw\n~~~', 'The thaw'],
  ['a fence and nothing in it', '```markdown', '```markdown'],
  ['code on one line', '```The thaw``` was late', '```The thaw``` was late'],
  // Round a line.
  ['bold', '**The thaw**', 'The thaw'],
  ['slanted', '_The thaw_', 'The thaw'],
  ['both', '***The thaw***', 'The thaw'],
  ['a bold heading', '# **The thaw**', 'The thaw'],
  ['quotation marks', '"The thaw"', 'The thaw'],
  ['curled ones', '“The thaw.”', 'The thaw'],
  ['a full stop after them', '"The thaw".', 'The thaw'],
  ['other people\'s', '«The thaw»', 'The thaw'],
  ['single ones over an apostrophe', "'The ferry's late'", "The ferry's late"],
  ['two things said are not one', '"Run," she said, "now"', '"Run," she said, "now"'],
  ['two bold words are not one', '**Snow** and **ice**', '**Snow** and **ice**'],
  ['a mark that opens alone', '"Run," she said', '"Run," she said'],
  // Its end.
  ['one full stop', 'It snowed.', 'It snowed'],
  ['a question', 'Who rang the bell?', 'Who rang the bell?'],
  ['a cry', 'Run!', 'Run!'],
  ['trailing off', 'And then…', 'And then…'],
  ['trailing off in three dots', 'And then...', 'And then...'],
  ['a full stop of another script', '雪が降った。', '雪が降った'],
  // Links.
  ['a link to an element', `[Mara](ow://character/${ID}) kept the light`, 'Mara kept the light'],
  ['a label with a bracket', `[Mara \\[the elder\\]](ow://character/${ID})`, 'Mara [the elder]'],
  ['a link that shows nothing', `[](ow://character/${ID})\nThe thaw`, 'The thaw'],
  ['any other link', '[the map](https://example.org/map) was wrong', 'the map was wrong'],
  // Longer than sixty.
  ['its first sentence', `It snowed. ${LONG}`, 'It snowed'],
  ['a first sentence that asks', `Who rang the bell? ${LONG}`, 'Who rang the bell?'],
  ['a first sentence said aloud', `"Run!" Mara had gone before the second bell, and nobody on the quay saw her`, 'Run!'],
  ['a cry inside a sentence', '"Run!" she said, and nobody on the quay that night knew who she was', '"Run!" she said, and nobody on the quay that night knew who…'],
  ['a first bold sentence', `**Chapter one.** ${LONG}`, 'Chapter one'],
  ['somebody\'s title', `Dr. Voss came. ${LONG}`, 'Dr. Voss came'],
  ['initials', `J. R. Voss came. ${LONG}`, 'J. R. Voss came'],
  ['a number after a full stop', `She lived at No. 5 Quay Street. ${LONG}`, 'She lived at No. 5 Quay Street'],
  ['a day inside a long line', 'Am 12. März 1912 lag die Fähre noch am Kai. Danach hat sie niemand mehr gesehen', 'Am 12. März 1912 lag die Fähre noch am Kai'],
  ['a day of a month in a long line', '12. March 1912 was the day the ferry left the quay and did not come back', '12. March 1912 was the day the ferry left the quay and did…'],
  ['a year in a long line', `1912. It rained. ${LONG}`, '1912. It rained'],
  ['three dots inside a sentence', `It was cold... so cold that the sea stopped. ${LONG}`, 'It was cold... so cold that the sea stopped'],
  ['dots before anything is said', `... And then it snowed. ${LONG}`, '... And then it snowed'],
  ['no space after the sentence', `雪が降った。${'船は来なかった'.repeat(12)}`, '雪が降った'],
  ['its last whole word', LONG, 'On the night the ferry did not come back the whole of the…'],
  ['no comma before the cut', 'On the night the ferry did not come back to the quay, nobody, not one, slept', 'On the night the ferry did not come back to the quay, nobody…'],
  ['a sentence that ends too late', `${LONG}. It snowed.`, 'On the night the ferry did not come back the whole of the…'],
  ['no space at all', 'x'.repeat(75), `${'x'.repeat(60)}…`],
  // Nothing to read, and still somebody's story.
  ['no letter anywhere', '\n🔥🔥\n!!', '🔥🔥'],
  ['many of them', '🔥'.repeat(61), `${'🔥'.repeat(60)}…`],
  ['dots alone', '...', '...'],
  ['nothing', '', ''],
  ['white space', ' \n\t\n ', ''],
  ['a character nobody sees', '\u200b\n\u2060', ''],
];

describe('the name a text gives itself', () => {
  for (const [what, text, name] of CASES) it(what, () => expect(nameFromText(text)).toBe(name));

  it('a line longer than is read of it says so, and white space after it is no line', () => {
    expect(nameFromText(`The thaw${' '.repeat(5000)}came`)).toBe('The thaw…');
    expect(nameFromText(`The thaw.${' '.repeat(5000)}\nIt came.`)).toBe('The thaw');
  });

  it('exactly sixty is whole, sixty-one is cut', () => {
    const sixty = `${'a'.repeat(29)} ${'b'.repeat(30)}`;
    expect(nameFromText(sixty)).toBe(sixty);
    expect(nameFromText(`${sixty} c`)).toBe(`${sixty}…`);
    expect(nameFromText(`${sixty}c`)).toBe(`${'a'.repeat(29)}…`);
  });
});

describe('characters as a person counts them', () => {
  afterEach(() => vi.unstubAllGlobals());
  const family = '👩‍👩‍👧‍👦';
  const accented = 'e\u0301';
  it('no emoji and no accent is cut in two, and each is one of the sixty', () => {
    expect(nameFromText(`a${family.repeat(70)}`)).toBe(`a${family.repeat(NAME_MOST - 1)}…`);
    expect(nameFromText(accented.repeat(70))).toBe(`${accented.repeat(NAME_MOST)}…`);
  });
  it('where the browser cannot count them, no character is halved', () => {
    vi.stubGlobal('Intl', {});
    expect(nameFromText(`a${'🔥'.repeat(70)}`)).toBe(`a${'🔥'.repeat(NAME_MOST - 1)}…`);
  });
});

it('a megabyte, in every shape that could be walked twice, is read at once', () => {
  const MB = 1 << 20;
  const shapes: Record<string, string> = {
    'one line of words': 'word '.repeat(MB / 5),
    'one word': 'x'.repeat(MB),
    'nothing but dots': '.'.repeat(MB),
    'lines of dashes': '---\n'.repeat(MB / 4),
    'empty lines': '\n'.repeat(MB),
    'spaces': ' '.repeat(MB),
    'quotes': '> '.repeat(MB / 2),
    'numbers': '1. '.repeat(MB / 3),
    'asterisks': '*'.repeat(MB),
    'apostrophes': "'a".repeat(MB / 2),
    'brackets': '['.repeat(MB),
    'half links': '[a]('.repeat(MB / 4),
    'hashes': `# a ${'#'.repeat(MB)}b`,
    'accents on one letter': `a${'\u0301'.repeat(MB)}`,
    'stops and letters': 'a.'.repeat(MB / 2),
    'front matter that never ends': `---\na: b\n${'c: d\n'.repeat(MB / 5)}`,
    'rules that nearly close': `---\na: b\n${'---  x\n'.repeat(MB / 7)}`,
    'spaces after a rule': `---\na: b\n---${' '.repeat(MB)}x`,
    'backticks': '`'.repeat(MB),
  };
  for (const [what, text] of Object.entries(shapes)) {
    const from = performance.now();
    nameFromText(text);
    // Some milliseconds each; a walk of the square of it would take minutes.
    expect(performance.now() - from, what).toBeLessThan(1500);
  }
});
