/**
 * "Already mentioned", over the first box of a page that has just begun (Atlas 1.173.0): who has written of this one
 * before, a press each that opens their page, with the sentence it stands in. The rule is `core/written-of.ts`. It is
 * read once as the page opens and stands until the page is left, so that nothing above a hand that types goes away.
 */
import { elementHash } from '../core/router';
import { getState } from '../core/state';
import { nameOrUnnamed } from '../core/type-words';
import { WRITTEN_SHOWN, type WrittenOf } from '../core/written-of';
import type { PageVisit } from './element-detail-short';

/** The block, or null with nothing to say. */
export function buildWritten(v: PageVisit): HTMLElement | null {
  const byId = new Map(getState().data.elements.map(e => [e.id, e] as const));
  const lines = (v.written ?? []).filter(w => byId.has(w.id)); // whoever was deleted since says nothing
  if (lines.length === 0) return null;
  const block = document.createElement('section');
  block.className = 'atlas-written-of';
  block.dataset.role = 'written-of';
  const head = document.createElement('h3');
  head.textContent = 'Already mentioned';
  const list = document.createElement('ul');
  const shown = v.writtenAll ? lines : lines.slice(0, WRITTEN_SHOWN);
  list.append(...shown.map(w => row(w, v.worldId, nameOrUnnamed(byId.get(w.id)!, { start: true }))));
  block.append(head, list);
  if (lines.length > shown.length) {
    const more = document.createElement('button');
    more.type = 'button';
    more.className = 'atlas-btn-link';
    more.dataset.role = 'written-of-more';
    more.textContent = `and ${lines.length - shown.length} more`;
    more.addEventListener('click', () => {
      v.writtenAll = true;
      const next = buildWritten(v);
      if (!next) return;
      block.replaceWith(next);
      next.querySelectorAll<HTMLElement>('a')[WRITTEN_SHOWN]?.focus({ preventScroll: true });
    });
    block.append(more);
  }
  return block;
}

/** Their name, and their words with this one's name a little stronger: both are a stranger's text, never markup. */
function row(w: WrittenOf, worldId: string, name: string): HTMLLIElement {
  const li = document.createElement('li');
  const a = document.createElement('a');
  a.href = elementHash(worldId, w.id);
  a.dataset.writtenBy = w.id;
  const who = document.createElement('bdi');
  who.className = 'atlas-written-of-who';
  who.textContent = name;
  const words = document.createElement('bdi');
  words.className = 'atlas-written-of-words';
  const them = document.createElement('strong');
  them.textContent = w.words.slice(w.name.start, w.name.end);
  words.append(`\u201c${w.words.slice(0, w.name.start)}`, them, `${w.words.slice(w.name.end)}\u201d`);
  a.append(who, ': ', words);
  li.append(a);
  return li;
}
