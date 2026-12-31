/**
 * What stands as typed in a story, and everything that reads it or acts on it: the editor shows a stranger's text as
 * text, no press makes a name in it a link, its words are counted and its links moved as they are in the story itself,
 * and an Atlas that has never heard of it opens the story all the same.
 */
import { describe, it, expect } from 'vitest';
import { mountWorkspaceEditor, linkSpansInEditor, linkTermInEditor, type WorkspaceEditorHandle } from '../../src/middle/writing-workspace-editor';
import { serializeDocToMarkdown } from '../../src/middle/writing-workspace-markdown';
import { readStory } from '../../src/middle/story-reader';
import { storyOutranksSidecar } from '../../src/middle/story-sidecar';
import { convertAllAutolinks, unlinkAllChips, countChips } from '../../src/middle/writing-workspace-autolink';
import { refusesLink } from '../../src/middle/prose-link-existing';
import { countMarkdownWords } from '../../src/middle/writing-word-count';
import { autolinkRichtext, buildAutolinkIndex, elementSpans, linkSpansRichtext, linkTermRichtext, unlinkRichtext } from '../../src/core/prose-autolink';
import { findUnlinkedMentions } from '../../src/core/unlinked-mentions';
import { AS_TYPED, isPicture, keptSpans, pictureAlt } from '../../src/core/kept-as-typed';
import { rekeyBody } from '../../src/store/rekey-body';
import type { Element } from '../../src/core/types';

const ID = '0193a1c2-7d3e-7f00-8a11-00000000c0de';
const TO = '0193a1c2-7d3e-7f00-8a11-00000000beef';
const KIRA = { id: ID, type: 'character', name: 'Kira' } as unknown as Element;
const TARGET = { id: ID, type: 'character' };

const TABLE = '| Kira | [the mill](https://x.test/two_words "At dusk") |\n|---|---|\n| 1 | **two** |';
const PICTURE = '![Kira at the mill](https://x.test/m_1.png)';
const STORY = `Kira came.\n\n${TABLE}\n\n<!-- ask Kira -->\n\nSee ${PICTURE} and Kira.`;

function open<T>(story: string, act: (h: WorkspaceEditorHandle, el: HTMLElement) => T, elements: Element[] = []): T {
  const target = document.createElement('div');
  const h = mountWorkspaceEditor({ target, initialMarkdown: story, onUpdate: () => {}, autolinkSeed: { elements } });
  try { return act(h, target); } finally { h.destroy(); }
}

describe('on the screen', () => {
  it('its source is text, in a block with a class of its own', () => {
    const bad = '| <img src=x onerror=alert(1)> |\n|---|\n| <script>alert(2)</script> |';
    open(`One.\n\n${bad}\n\n![<img src=y onerror=alert(3)>](https://x.test/"><b>.png)\n\nTwo.`, (h, el) => {
      const pre = el.querySelectorAll('pre.atlas-as-typed');
      expect(pre.length).toBe(1);
      expect(pre[0].textContent).toBe(bad);
      expect(el.querySelectorAll('.ProseMirror img[src], script, b').length).toBe(0);
      expect(el.querySelector('.atlas-kept-picture')?.textContent).toBe('<img src=y onerror=alert(3)>');
    });
  });

  it('code of a story is code still, and wears no such class', () => {
    open('```js\nlet a;\n```', (_h, el) => {
      expect(el.querySelector('pre.atlas-as-typed')).toBeNull();
      expect(el.querySelector('pre code.language-js')?.textContent).toBe('let a;');
    });
  });

  it('a picture shows its alt text', () => {
    expect(pictureAlt('![a \\[b\\] [c] d](https://x.test "t")')).toBe('a [b] [c] d');
    expect(pictureAlt('![by name][m]')).toBe('by name');
    expect(pictureAlt('![](https://x.test)')).toBe('');
  });
});

describe('typed in and taken out', () => {
  it('what is typed in the block is written as it stands', () => {
    open(STORY, h => {
      const at = keptAt(h);
      h.editor.view.dispatch(h.editor.state.tr.insertText('*a_b* | ', at + 1));
      expect(h.getMarkdown()).toBe(STORY.replace(TABLE, `*a_b* | ${TABLE}`));
    });
  });

  it('Backspace at its first letter leaves it, first in the story too; an emptied one becomes a line', () => {
    open(`${TABLE}\n\nEnd.`, h => {
      h.editor.commands.setTextSelection(1);
      h.editor.commands.keyboardShortcut('Backspace');
      expect(h.getMarkdown()).toBe(`${TABLE}\n\nEnd.`);
      h.editor.commands.deleteRange({ from: 1, to: 1 + TABLE.length });
      h.editor.commands.keyboardShortcut('Backspace');
      expect(h.getJson().content![0].type).toBe('paragraph');
    });
  });

  it('Backspace after a picture takes it whole', () => {
    open(`See ${PICTURE}!`, h => {
      h.editor.commands.setTextSelection(6);
      h.editor.commands.keyboardShortcut('Backspace');
      expect(h.getMarkdown()).toBe('See !');
    });
  });

  it('cut and put back, block and picture are what they were', () => {
    open(STORY, h => {
      const { state, view } = h.editor;
      const html = view.serializeForClipboard(state.doc.slice(0, state.doc.content.size)).dom.innerHTML;
      open('', other => {
        other.editor.view.pasteHTML(html, new Event('paste') as ClipboardEvent);
        expect(other.getMarkdown()).toBe(STORY);
      });
    });
  });
});

/** Where the first block kept as typed starts. */
function keptAt(h: WorkspaceEditorHandle): number {
  let at = -1;
  h.editor.state.doc.descendants((n, pos) => { if (at < 0 && n.attrs.language === AS_TYPED) at = pos; });
  return at;
}

describe('no name in it is made a link by a press', () => {
  const linked = STORY.replace(/^Kira/, `[Kira](ow://character/${ID})`).replace('and Kira', `and [Kira](ow://character/${ID})`);

  it('in the open editor: link all, one word, one element, and the hints', () => {
    const spans = elementSpans(KIRA)!;
    open(STORY, h => { expect(linkSpansInEditor(h.editor, spans, TARGET)).toBe(2); expect(h.getMarkdown()).toBe(linked); });
    open(STORY, h => { expect(linkTermInEditor(h.editor, 'Kira', TARGET, {})).toBe(2); expect(h.getMarkdown()).toBe(linked); });
    open(STORY, h => {
      h.search.setQuery({ query: 'Kira' });
      expect(h.search.linkAllMatches(TARGET)).toBe(2);
      expect(h.getMarkdown()).toBe(linked);
    });
    open(`${TABLE}\n\n<!-- Kira -->\n\n${PICTURE}`, h => expect(convertAllAutolinks(h.editor.view)).toBe(0), [KIRA]);
  });

  it('a selection or a caret in it takes no chip', () => {
    open(STORY, h => {
      const at = keptAt(h);
      h.editor.commands.setTextSelection({ from: at + 3, to: at + 7 });
      expect(refusesLink(h.editor)).toBe(true);
      h.editor.commands.setTextSelection(at + 3);
      expect(refusesLink(h.editor)).toBe(true);
      h.editor.commands.setTextSelection({ from: 1, to: 5 });
      expect(refusesLink(h.editor)).toBe(false);
    });
  });

  it('in a closed scene, and a picture is no link to undo', () => {
    const doc = readStory(STORY);
    const story = (r: { doc: unknown }): string => serializeDocToMarkdown(r.doc as never);
    expect(story(linkSpansRichtext(doc, elementSpans(KIRA)!, TARGET))).toBe(linked);
    expect(story(linkTermRichtext(doc, 'Kira', TARGET))).toBe(linked);
    expect(story(autolinkRichtext(readStory(`${TABLE}\n\nKira.`), buildAutolinkIndex([KIRA])))).toBe(`${TABLE}\n\n[Kira](ow://character/${ID}).`);
    const back = unlinkRichtext(readStory(linked));
    expect([back.unlinked, story(back)]).toEqual([2, STORY]);
    open(linked, h => {
      expect(countChips(h.editor.view)).toBe(2);
      expect(unlinkAllChips(h.editor.view)).toBe(2);
      expect(h.getMarkdown()).toBe(STORY);
    });
  });

  it('nor is it offered: the count is what Link all links', () => {
    const scene = (side: unknown): Element => ({ id: 'n1', type: 'narrative', name: 'Rain', story: STORY, atlas_richtext_json: side }) as unknown as Element;
    expect(findUnlinkedMentions(KIRA, [scene(readStory(STORY)), KIRA]).total).toBe(linkSpansRichtext(readStory(STORY), elementSpans(KIRA)!, TARGET).linked);
    expect(keptSpans(STORY, readStory(STORY)).map(([a, b]) => STORY.slice(a, b))).toEqual([TABLE, '<!-- ask Kira -->']);
  });

  it('a word in a code block, linked, was gone from the story: it is left there', () => {
    const doc = { type: 'doc', content: [{ type: 'codeBlock', attrs: { language: null }, content: [{ type: 'text', text: 'Kira waits' }] }] };
    expect(serializeDocToMarkdown(linkTermRichtext(doc, 'Kira', TARGET).doc as never)).toBe('```\nKira waits\n```');
  });
});

describe('undo right after opening', () => {
  it('leaves the story, and a name brought up to date in it', () => {
    open(`[Kir](ow://character/${ID}) came.\n\n${TABLE}`, h => {
      expect(h.syncChipLabels(() => ({ name: 'Kira', aliases: [] }))).toBe(1);
      h.editor.commands.undo();
      expect(h.getMarkdown()).toBe(`[Kira](ow://character/${ID}) came.\n\n${TABLE}`);
    });
  });
});

describe('read as the story is', () => {
  it('its words are counted as before it is opened', () => {
    for (const s of [STORY, TABLE, '- [ ] do it\n- [x] done', '[mill]: https://x.test "At dusk"', `${PICTURE} ![](https://x.test/b.png)`]) {
      open(s, h => expect(h.getWordCount(), s).toBe(countMarkdownWords(s)));
    }
  });

  it('a new id reaches its links, in both halves alike', () => {
    const story = `| [Kira](ow://character/${ID}) |\n|---|\n\nSee ![x](ow://character/${ID}).`;
    const el = { id: 'n1', type: 'narrative', name: 'Rain', story, atlas_richtext_json: readStory(story) } as unknown as Element;
    const after = rekeyBody(el, new Map([[ID, TO]])).body as Element;
    expect(after.story).toBe(story.split(ID).join(TO));
    expect(serializeDocToMarkdown(after.atlas_richtext_json as never)).toBe(after.story);
  });

  it('a scene saved with it opens from its own copy; an edit outside Atlas, in the block too, opens the story', () => {
    const side = readStory(STORY);
    expect(storyOutranksSidecar(side, STORY)).toBe(false);
    expect(storyOutranksSidecar(side, `${STORY}\n`)).toBe(false);
    expect(storyOutranksSidecar(side, STORY.replace('| 1 |', '| 3 |'))).toBe(true);
    // One an earlier Atlas saved, before a table was put in beside its copy: the table opens.
    expect(storyOutranksSidecar(readStory('Kira came.'), `Kira came.\n\n${TABLE}`)).toBe(true);
  });

  it('it is held in nodes an earlier Atlas knows', () => {
    const types = new Set<string>();
    const walk = (n: { type?: string; attrs?: Record<string, unknown>; content?: unknown[] }): void => {
      types.add(n.type!);
      if (isPicture(n.attrs)) expect(Object.keys(n.attrs!).sort()).toEqual(['id', 'label', 'type']);
      n.content?.forEach(c => walk(c as never));
    };
    walk(readStory(STORY) as never);
    expect([...types].sort()).toEqual(['codeBlock', 'doc', 'elementChip', 'paragraph', 'text']);
  });
});
