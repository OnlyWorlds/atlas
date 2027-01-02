/**
 * The Family tab: the family tree of the Character whose page is open, beside
 * the Web. Who is whose is read in `src/core/family.ts`; where the lines run,
 * in `family-lines.ts`; this draws the cards and answers the presses.
 *
 *   - Pressing anyone but the person in the middle moves the tree to them and
 *     leaves the page alone; one way back stands at the top.
 *   - Pressing the person in the middle opens their page.
 *   - A parent, a marriage or a child is added to the person in the middle,
 *     from under the tree or where nobody is written down yet; a world that is
 *     only read offers nothing.
 *
 * Every person is a button whose name says the tie. The focus follows a move
 * to the middle, and the move is said once in a live region.
 */
import { getState, subscribe } from '../../core/state';
import type { Element } from '../../core/types';
import { CONTENT_ELEMENT_TYPES } from '../../core/types';
import { elementHash, navigate, onHashChange, parseHash, type Route } from '../../core/router';
import { currentLore } from '../../core/parlor-room';
import { familyView, kinBarWords, kinLeftOut, kinRelation, kinToAdd, type FamilyCard, type FamilyView, type KinKind } from '../../core/family';
import { inText } from '../../core/bidi';
import { nameOrUnnamed } from '../../core/type-words';
import { worldDateFormatter } from '../../core/world-date-text';
import { worldIsViewOnly } from '../../core/view-only';
import { getActiveStore } from '../../core/active-store';
import { refreshElementsAfterWrite } from '../../sync/sync-attach';
import { isTourFlagActive } from '../../tour/tour-flag';
import { pickElement } from '../../ui/element-picker-modal';
import { ElementCreateModal } from '../../ui/element-create-modal';
import { showProblem } from '../../ui/problem-fixes';
import { renderGate } from '../../ui/render-gate';
import type { ToastManager } from '../../ui/toast-manager';
import { familyLines, standSideBySide, type CardBox } from './family-lines';

/**
 * The Character whose page is open, or null: the tab stands only there (a map
 * beside an open page keeps the page's). Not in the tour, whose script does
 * not speak of it.
 */
export function familySubject(route: Route = parseHash(window.location.hash)): Element | null {
  if ((route.mode !== 'element' && route.mode !== 'map') || !route.elementId) return null;
  const s = getState();
  if (!s.active || (route.worldId && route.worldId !== s.active.worldId) || isTourFlagActive()) return null;
  const el = s.data.elements.find(e => e.id === route.elementId);
  return el?.type === 'character' ? el : null;
}

const SVG = 'http://www.w3.org/2000/svg';
// The drawing's own small marks: constant markup, never world data.
const RINGS = '<circle cx="6" cy="8" r="3.6"/><circle cx="10" cy="8" r="3.6"/>';
const LOOP = '<path d="M12.8 6.2A5.2 5.2 0 1 0 13.2 9M13.2 2.8v3.6H9.6"/>';
const UP = '<path d="M4 10l4-4 4 4"/>';
const DOWN = '<path d="M4 6l4 4 4-4"/>';

function glyph(paths: string): SVGElement {
  const s = document.createElementNS(SVG, 'svg');
  s.setAttribute('viewBox', '0 0 16 16');
  s.setAttribute('aria-hidden', 'true');
  s.innerHTML = paths;
  return s;
}

function node<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

/** Where a person was in the tree when the tab was left for the Web or a map, while the same page stays open. */
let kept: { worldId: string; pageId: string; at: string; past: string[] } | null = null;

/** Told by the pane at every draw: once another page is open, the place kept for the last one is over. */
export function noteFamilySubject(id: string | null): void {
  if (kept && kept.pageId !== id) kept = null;
}

const reducedMotion = (): boolean =>
  typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export function mountFamilyTab(opts: { pane: HTMLElement; toasts: ToastManager }): () => void {
  const { pane, toasts } = opts;
  pane.innerHTML = '';
  const root = node('section', 'atlas-family');
  root.setAttribute('aria-label', 'Family');
  const bar = node('div', 'atlas-family-bar');
  const back = node('button', 'atlas-family-back');
  back.type = 'button';
  const hint = node('span', 'atlas-family-hint', 'Press anyone to move to them');
  bar.append(back, hint);
  const scroll = node('div', 'atlas-family-scroll');
  const tree = node('div', 'atlas-family-tree');
  scroll.append(tree);
  const said = node('p', 'atlas-family-said');
  said.setAttribute('aria-live', 'polite');
  root.append(bar, scroll, said);
  pane.append(root);

  let pageId: string | null = null;
  let at = '';
  let past: string[] = [];
  let adding = false;
  let alive = true;
  let relayout: (() => void) | null = null;
  const inputs = renderGate();
  const drawn = renderGate();

  const nameHere = (id: string): string | null => {
    const el = getState().data.elements.find(e => e.id === id);
    return el?.type === 'character' ? nameOrUnnamed(el, { start: true }) : null;
  };

  /** Whose page, and who stands in the middle; false when no Character's page is open (the pane is about to show the Web). */
  function settle(): boolean {
    const worldId = getState().active?.worldId ?? '';
    const subject = familySubject();
    if (!subject) return false;
    if (subject.id !== pageId) {
      pageId = subject.id;
      const left = kept && kept.worldId === worldId && kept.pageId === pageId ? kept : null;
      at = left?.at ?? pageId;
      past = left ? [...left.past] : [];
    }
    // Someone deleted meanwhile is no place to stand or to go back to.
    past = past.filter(id => nameHere(id) !== null);
    if (nameHere(at) === null) { at = pageId; past = []; }
    kept = { worldId, pageId, at, past: [...past] };
    return true;
  }

  /** Draw when something drawn has changed (conv. 146: a redraw between a press and its release loses the press). */
  function update(moved = false): void {
    if (!alive || !settle()) return;
    const s = getState();
    const entry = s.registry.worlds.find(w => w.id === s.active?.worldId);
    const lore = currentLore();
    if (!inputs.changed([lore, entry, s.active?.meta, pageId, at, past.length, adding])) return;
    const view = familyView(lore, at, worldDateFormatter());
    const mayAdd = !worldIsViewOnly();
    const backTo = past.length ? nameHere(past[past.length - 1]) : null;
    if (!drawn.changed([JSON.stringify([view, mayAdd, backTo, pageId, at, adding])])) return;
    draw(view, mayAdd, backTo, moved);
  }

  function draw(view: FamilyView, mayAdd: boolean, backTo: string | null, moved: boolean): void {
    const focusKey = tree.contains(document.activeElement)
      ? (document.activeElement as HTMLElement).dataset.key ?? null : null;
    const glide = moved && !reducedMotion() && typeof tree.animate === 'function';
    const was = new Map<string, DOMRect>();
    if (glide) for (const c of cards()) if (!was.has(c.dataset.p!)) was.set(c.dataset.p!, c.getBoundingClientRect());

    back.hidden = backTo === null;
    back.textContent = backTo === null ? '' : `‹ ${backTo}`;
    if (backTo !== null) back.setAttribute('aria-label', `Back to ${backTo}`);
    hint.hidden = backTo !== null || view.empty;
    bar.hidden = back.hidden && hint.hidden;

    relayout = null;
    tree.replaceChildren(...build(view, mayAdd));
    layOut(view);

    if (moved) {
      const me = tree.querySelector<HTMLElement>('.atlas-family-card.is-me');
      me?.focus({ preventScroll: true });
      if (me) bringIntoView(me);
      if (glide) glideFrom(was);
    } else if (focusKey) {
      [...tree.querySelectorAll<HTMLElement>('[data-key]')].find(e => e.dataset.key === focusKey)?.focus({ preventScroll: true });
    }
  }

  const cards = (): HTMLElement[] => [...tree.querySelectorAll<HTMLElement>('[data-p]')];

  /** The tree's top when the person in the middle is seen from there, else the person in the pane's middle. */
  function bringIntoView(me: HTMLElement): void {
    scroll.scrollTop = 0;
    const m = me.getBoundingClientRect();
    const s = scroll.getBoundingClientRect();
    if (m.bottom > s.bottom) scroll.scrollTop = m.top - s.top - (s.height - m.height) / 2;
  }

  /** Whoever was on the page before glides to the new place; the rest fade in. */
  function glideFrom(was: Map<string, DOMRect>): void {
    tree.querySelector('.atlas-family-lines')?.animate([{ opacity: 0 }, { opacity: 0, offset: 0.5 }, { opacity: 1 }], 420);
    const placed = new Set<string>();
    const now = cards().map(c => [c, c.getBoundingClientRect()] as const);
    for (const [c, b] of now) {
      const a = was.get(c.dataset.p!);
      if (a && !placed.has(c.dataset.p!)) {
        placed.add(c.dataset.p!);
        c.animate([{ transform: `translate(${a.left - b.left}px, ${a.top - b.top}px)` }, { transform: 'none' }],
          { duration: 320, easing: 'cubic-bezier(.3, .7, .2, 1)' });
      } else {
        c.animate([{ opacity: 0 }, { opacity: 1 }], 320);
      }
    }
  }

  function moved(): void {
    update(true);
    said.textContent = familyView(currentLore(), at, worldDateFormatter()).said;
  }

  function moveTo(id: string): void {
    if (id === at || nameHere(id) === null) return;
    past.push(at);
    at = id;
    remember();
    moved();
  }

  function goBack(): void {
    const to = past.pop();
    if (to === undefined) return;
    at = to;
    remember();
    moved();
  }

  function remember(): void {
    if (kept) kept = { ...kept, at, past: [...past] };
  }

  // ---- The drawing -----------------------------------------------------------

  function card(c: FamilyCard, key: string, me = false): HTMLElement {
    const el = c.known ? node('button', 'atlas-family-card') : node('div', 'atlas-family-card is-nobody');
    if (me) el.classList.add('is-me');
    if (c.odd) el.classList.add('is-odd');
    if (el instanceof HTMLButtonElement) {
      el.type = 'button';
      el.dataset.p = c.id!;
      el.dataset.key = me ? 'me' : key;
      if (me) {
        const open = c.id === pageId;
        el.setAttribute('aria-label', `${c.shown}, ${open ? 'their page is open' : 'Open page'}${c.odd ? ', part of a loop' : ''}`);
        if (!open) el.title = 'Open their page';
        el.addEventListener('click', () => {
          const worldId = getState().active?.worldId;
          if (worldId) navigate(elementHash(worldId, c.id!));
        });
      } else {
        el.setAttribute('aria-label', c.say);
        el.addEventListener('click', () => moveTo(c.id!));
      }
    }
    const name = node('span', 'atlas-family-name');
    if (c.odd) name.append(glyph(LOOP));
    const text = node('span', '', c.name);
    text.dir = 'auto';
    name.append(text);
    el.append(name);
    const line = node('span', 'atlas-family-line');
    // Two years stay on one line; a calendar's long dates may break.
    if (c.life) line.append(node('span', c.life.length <= 16 ? 'atlas-family-years' : '', c.life));
    if (c.up) line.append(more(UP, 'parents'));
    if (c.kids) line.append(more(DOWN, `${c.kids} ${c.kids === 1 ? 'child' : 'children'}`));
    if (c.marks.length) line.append(node('span', 'atlas-family-mark', c.marks.join(', ')));
    if (me && c.id !== pageId) line.append(node('span', 'atlas-family-open', 'Open page'));
    // A space between the parts: not drawn in a flex row, but the card's text is words, not "Ferrow1150".
    [...line.children].slice(1).forEach(part => part.before(' '));
    if (line.childNodes.length) el.append(' ', line);
    return el;
  }

  function more(icon: string, words: string): HTMLElement {
    const m = node('span', 'atlas-family-more');
    m.append(glyph(icon), words);
    return m;
  }

  function group(cls: string, label: string): HTMLElement {
    const g = node('div', cls);
    g.setAttribute('role', 'group');
    g.setAttribute('aria-label', label);
    return g;
  }

  function build(view: FamilyView, mayAdd: boolean): Node[] {
    const out: Node[] = [];
    if (view.loop) {
      const w = node('div', 'atlas-family-loop');
      w.append(glyph(LOOP), node('p', '', view.loop));
      out.push(w);
    }
    if (view.parents.length) {
      const g = group(`atlas-family-parents${view.parents.length > 2 ? ' is-many' : ''}${view.parents.length > 3 ? ' is-crowd' : ''}`, 'Parents');
      g.append(...view.parents.map((p, i) => card(p, `parent:${p.id ?? i}`)));
      out.push(g);
    }
    if (view.full.length || view.rest.length) {
      const g = group('atlas-family-siblings', 'Brothers and sisters');
      const left = node('div', 'atlas-family-full');
      const right = node('div', 'atlas-family-rest');
      if (view.full.length) left.append(node('span', 'atlas-family-word', 'Same parents'));
      left.append(...view.full.map(s => card(s, `sibling:${s.id}`)));
      for (const r of view.rest) right.append(node('span', 'atlas-family-word', r.label), ...r.cards.map(s => {
        const c = card(s, `sibling:${s.id}`);
        c.classList.toggle('is-half', r.half);
        return c;
      }));
      g.append(left, right);
      out.push(g);
    }
    const middle = node('div', 'atlas-family-middle');
    middle.append(card(view.me, 'me', true));
    out.push(middle);
    if (view.empty) out.push(nobody(view, mayAdd));
    if (view.unions.length) {
      const g = node('div', 'atlas-family-unions');
      view.unions.forEach((u, i) => {
        const b = group('atlas-family-union', u.partner.id === null ? 'Children whose other parent is not named'
          : `${u.married ? 'Marriage' : 'Children'} with ${u.partner.name}`);
        const top = node('div', 'atlas-family-partner');
        top.append(card(u.partner, `partner:${u.partner.id ?? i}`));
        if (u.tie) {
          const w = node('span', 'atlas-family-word');
          if (u.married) w.append(glyph(RINGS));
          w.append(node('span', '', u.tie));
          if (u.tieMarks.length) w.append(node('span', 'atlas-family-mark', u.tieMarks.join(', ')));
          top.append(w);
        }
        b.append(top);
        if (u.children.length) {
          const kids = node('div', 'atlas-family-children');
          kids.append(...u.children.map(c => card(c, `child:${u.partner.id ?? ''}:${c.id}`)));
          b.append(kids);
        }
        g.append(b);
      });
      out.push(g);
    }
    if (!view.empty && mayAdd) {
      const w = node('div', 'atlas-family-extend');
      w.append(...addPresses(view, 'atlas-btn-ghost'));
      out.push(w);
    }
    return out;
  }

  /** Set the marriages in a row or under each other, then draw the lines from where the cards stand. */
  function layOut(view: FamilyView): void {
    const all = (sel: string): HTMLElement[] => [...tree.querySelectorAll<HTMLElement>(sel)];
    const me = tree.querySelector<HTMLElement>('.is-me')!;
    const parents = all('.atlas-family-parents > .atlas-family-card');
    const full = all('.atlas-family-full > .atlas-family-card');
    const rest = all('.atlas-family-rest > .atlas-family-card');
    const unions = all('.atlas-family-union').map(u => ({
      partner: u.querySelector<HTMLElement>('.atlas-family-partner > .atlas-family-card')!,
      children: [...u.querySelectorAll<HTMLElement>('.atlas-family-children > .atlas-family-card')],
    }));
    const row = tree.querySelector<HTMLElement>('.atlas-family-unions');
    const words = all('.atlas-family-partner > .atlas-family-word');
    // Where a card stands, not where it is while it glides: offsets know no transform.
    const box = (e: HTMLElement): CardBox => {
      const l = e.offsetLeft, t = e.offsetTop;
      return { l, t, r: l + e.offsetWidth, b: t + e.offsetHeight, odd: e.classList.contains('is-odd') };
    };
    relayout = () => {
      const side = standSideBySide(scroll.clientWidth, view.unions.length);
      row?.classList.toggle('is-side', side);
      // Beside a long name the marriage's words go under the card.
      for (const w of words) w.classList.remove('is-under');
      const under = words.filter(w => w.offsetTop > (w.previousElementSibling as HTMLElement).offsetTop + (w.previousElementSibling as HTMLElement).offsetHeight - 1);
      for (const w of under) w.classList.add('is-under');
      const lines = familyLines({
        me: box(me), parents: parents.map(box), full: full.map(box), rest: rest.map(e => ({ ...box(e), half: e.classList.contains('is-half') })),
        unions: unions.map(u => ({ partner: box(u.partner), children: u.children.map(box) })), side,
      });
      const svg = document.createElementNS(SVG, 'svg');
      svg.setAttribute('class', 'atlas-family-lines');
      svg.setAttribute('aria-hidden', 'true');
      for (const l of lines) {
        const p = document.createElementNS(SVG, 'path');
        p.setAttribute('d', l.d);
        if (l.kind) p.setAttribute('class', `is-${l.kind}`);
        svg.append(p);
      }
      const old = tree.querySelector('.atlas-family-lines');
      if (old) old.replaceWith(svg);
      else tree.prepend(svg);
    };
    relayout();
  }

  // ---- Adding ----------------------------------------------------------------

  function nobody(view: FamilyView, mayAdd: boolean): HTMLElement {
    const w = node('div', 'atlas-family-nobody');
    if (mayAdd) w.append(...addPresses(view, 'atlas-btn-primary'));
    else w.append(node('p', '', "Nobody's family is written down here."));
    return w;
  }

  /** What can be added, in a line and a press each. Once the tree has moved off the page's person, the line names whom it adds to. */
  function addPresses(view: FamilyView, rung: string): Node[] {
    const kinds = kinToAdd(view);
    const whom = view.me.id === pageId ? '' : ` for ${view.me.name}`;
    const list = kinds.map(k => `a ${k}`);
    const line = node('p', '', `Add ${list.slice(0, -1).join(', ')} or ${list[list.length - 1]}${whom}`);
    const row = node('div', 'atlas-family-add');
    const words: Record<KinKind, string> = { parent: 'Parent', marriage: 'Marriage', child: 'Child' };
    for (const kind of kinds) {
      const b = node('button', rung, words[kind]);
      b.type = 'button';
      b.dataset.add = kind;
      b.dataset.key = `add:${kind}`;
      b.disabled = adding;
      b.setAttribute('aria-label', `Add a ${kind}${whom}`);
      b.addEventListener('click', () => { void add(kind); });
      row.append(b);
    }
    return [line, row];
  }

  /** Pick the other person or make one (the only way where no Character is left to pick), then write the Relation. */
  async function add(kind: KinKind): Promise<void> {
    if (adding || worldIsViewOnly()) return;
    const worldId = getState().active?.worldId;
    const me = getState().data.elements.find(e => e.id === at);
    if (!worldId || !me) return;
    const title = kind === 'marriage' ? `Who is ${inText(nameOrUnnamed(me))} married to?` : `Pick a ${kind} of ${inText(nameOrUnnamed(me))}`;
    const leftOut = kinLeftOut(getState().data.elements, me.id, kind);
    const makeNew = (name: string): void => {
      new ElementCreateModal(toasts, {
        initialType: 'character',
        initialName: name,
        excludeTypes: [...CONTENT_ELEMENT_TYPES, 'map' as const].filter(t => t !== 'character'),
        suppressNavigate: true,
        title: kind === 'marriage' ? `New Character, married to ${nameOrUnnamed(me)}` : `New Character, a ${kind} of ${nameOrUnnamed(me)}`,
        reportsOwnGesture: true,
        afterCreate: (id, type) => { if (type === 'character') void write(kind, worldId, me.id, id); },
      }).open();
    };
    if (!currentLore().some(e => e.type === 'character' && !leftOut.has(e.id))) { makeNew(''); return; }
    const other = await pickElement({ restrictToType: 'character', excludeIds: [...leftOut.keys()], title, already: out => kinBarWords(leftOut.get(out.id), kind, nameOrUnnamed(me)), create: { label: 'New Character', run: makeNew } });
    if (other) await write(kind, worldId, me.id, other.id);
  }

  async function write(kind: KinKind, worldId: string, meId: string, otherId: string): Promise<void> {
    const store = getActiveStore();
    const s = getState();
    // Read again: a world closed or a person deleted while the list was open is no one to tie.
    const me = s.data.elements.find(e => e.id === meId);
    const other = s.data.elements.find(e => e.id === otherId);
    if (adding || !store || s.active?.worldId !== worldId || !me || !other || worldIsViewOnly()) return;
    adding = true;
    update();
    let done = false;
    try {
      await store.createElement('relation', kinRelation(kind, me, other));
      await refreshElementsAfterWrite(store);
      done = true;
    } catch (err) {
      showProblem(err, { doing: 'saving this family tie', worldId, toasts, retry: () => write(kind, worldId, meId, otherId) });
    }
    adding = false;
    // The presses are drawn anew with the tie: the focus goes to the person they were about.
    if (done && alive && at === meId) moved();
    else update();
  }

  back.addEventListener('click', goBack);
  const unsubState = subscribe(() => update());
  const unsubHash = onHashChange(() => update());
  update();
  const watcher = typeof ResizeObserver === 'function' ? new ResizeObserver(() => relayout?.()) : null;
  watcher?.observe(scroll);
  watcher?.observe(tree);
  void document.fonts?.ready.then(() => { if (alive) relayout?.(); });

  return () => {
    alive = false;
    unsubState();
    unsubHash();
    watcher?.disconnect();
    pane.innerHTML = '';
  };
}
