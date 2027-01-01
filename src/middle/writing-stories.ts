/**
 * The writing room with nothing picked: the stories there are, by name, each with its first words, a whole-width press
 * to its text. The tree's own roots in the tree's order; twelve, then how many more there are. What stands under them is `writing.ts`'s.
 */
import type { Element } from '../core/types';
import { excerpt } from '../core/excerpt';
import { writingHash } from '../core/router';
import { nameOrUnnamed } from '../core/type-words';
import { tierWord, type NarrativeNode } from './writing-helpers';

/** How many stand before "+N more". */
export const STORIES_SHOWN = 12;
const WORDS = 160;

export interface StoryRow { id: string; name: string; words: string }

/** The rows as they are drawn. `all`: the rest was asked for. */
export function storyRows(roots: readonly NarrativeNode[], worldId: string, all: boolean): { rows: StoryRow[]; more: number } {
  const shown = all ? roots : roots.slice(0, STORIES_SHOWN);
  return {
    rows: shown.map(({ el, tier }) => ({
      id: el.id,
      name: nameOrUnnamed(el, { start: true, word: tierWord(tier, worldId) }),
      words: wordsOf(el),
    })),
    more: roots.length - shown.length,
  };
}

/** The first words of its text, else of its description, as Home's box has them. */
function wordsOf(el: Element): string {
  const rec = el as unknown as Record<string, unknown>;
  return excerpt(rec.story, WORDS) || excerpt(rec.description, WORDS);
}

export function buildStoryList(worldId: string, { rows, more }: { rows: readonly StoryRow[]; more: number }, showAll: () => void): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'atlas-writing-stories';
  const list = document.createElement('ul');
  list.setAttribute('data-role', 'writing-stories');
  for (const r of rows) {
    const li = document.createElement('li');
    const a = document.createElement('a');
    a.className = 'atlas-writing-story';
    a.href = writingHash(worldId, r.id);
    a.setAttribute('data-story-id', r.id);
    const name = document.createElement('span');
    name.className = 'atlas-writing-story-name';
    name.dir = 'auto';
    name.textContent = r.name;
    a.appendChild(name);
    if (r.words) {
      const words = document.createElement('span');
      words.className = 'atlas-writing-story-words';
      words.dir = 'auto';
      words.textContent = r.words;
      a.append(' ', words);
    }
    li.appendChild(a);
    list.appendChild(li);
  }
  if (rows.length > 0) wrap.appendChild(list);
  if (more > 0) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'atlas-btn-link atlas-writing-stories-more';
    b.setAttribute('data-role', 'writing-stories-more');
    b.textContent = `+${more} more`;
    b.addEventListener('click', showAll);
    wrap.appendChild(b);
  }
  return wrap;
}
