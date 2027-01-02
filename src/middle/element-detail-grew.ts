/**
 * Where an element came from, said on its page (Atlas 1.180.0): one quiet line under the text, before the fields,
 * never more than two lines high until it is pressed, and at the foot what grew from this one. The sentence is
 * `core/grew-from.ts`. With nothing said there is nothing here, and no offer to say it.
 */
import { elementHash } from '../core/router';
import { getState } from '../core/state';
import { nameIn } from '../core/strand-ties';
import { grewSentence, grownFrom } from '../core/grew-from';
import type { Element } from '../core/types';

/** Opened whole, for as long as its page is the one looked at. */
let whole: string | null = null;

export function buildGrewLine(el: Element): HTMLElement | null {
  const s = getState();
  const worldId = s.active?.worldId;
  if (!worldId) return null;
  const pieces = grewSentence(s.active?.meta ?? {}, s.data.elements, el.id);
  if (!pieces) return null;
  const byId = new Map(s.data.elements.map(e => [e.id, e] as const));
  const root = document.createElement('div');
  root.className = 'atlas-grew';
  root.dataset.role = 'grew-from';
  const line = document.createElement('p');
  line.append(...pieces.map(p => {
    if (p.kind === 'words') return document.createTextNode(p.text);
    if (p.kind === 'theirs') { const t = document.createElement('bdi'); t.textContent = p.text; return t; }
    const a = document.createElement('a');
    const t = document.createElement('bdi');
    if (p.kind === 'element') {
      const seed = byId.get(p.id);
      t.textContent = seed ? nameIn(seed) : '';
      a.href = elementHash(worldId, p.id);
    } else {
      t.textContent = p.text;
      a.href = p.href;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
    }
    a.append(t);
    return a;
  }));
  root.append(line);
  if (whole !== null && whole !== el.id) whole = null;
  root.classList.toggle('is-whole', whole === el.id);
  if (whole === el.id) return root;
  const more = document.createElement('button');
  more.type = 'button';
  more.className = 'atlas-btn-link atlas-grew-more';
  more.textContent = 'more';
  more.setAttribute('aria-label', 'Show the whole of where this came from');
  more.hidden = true;
  more.addEventListener('click', e => {
    whole = el.id;
    root.classList.add('is-whole');
    more.remove();
    if (e.detail === 0) { line.tabIndex = -1; line.focus({ preventScroll: true }); }
  });
  root.append(more);
  // Whether it is cut is known once it is laid out.
  requestAnimationFrame(() => { if (root.isConnected) more.hidden = line.scrollHeight <= line.clientHeight + 1; });
  return root;
}

/** What says it grew from this one; empty for most. */
export function grownFromHere(el: Element): Element[] {
  const s = getState();
  const ids = new Set(grownFrom(s.active?.meta ?? {}, s.data.elements, el.id));
  return ids.size === 0 ? [] : s.data.elements.filter(e => ids.has(e.id));
}
