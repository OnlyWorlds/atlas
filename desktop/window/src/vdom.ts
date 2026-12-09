/*
 * A small keyed patcher (§2k "It redraws without taking anything from the person"). The page is
 * described as a tree of plain objects on every draw; `patch` changes the live DOM to match it,
 * keeping every element whose key (or place, for unkeyed ones) is the same. So a line arriving
 * never replaces the press under the pointer, an opened row stays the element it was, and focus
 * stays where it was. Text is only ever set as text: nothing here parses markup.
 */

export type Attrs = Record<string, string | number | boolean | null | undefined>;
export interface VNode {
  tag: string;
  key?: string;
  attrs: Attrs;
  kids: Child[];
  ns?: string;
}
export type Child = VNode | string;

const SVG = 'http://www.w3.org/2000/svg';

export function h(tag: string, attrs?: Attrs | null, ...kids: unknown[]): VNode {
  const flat: Child[] = [];
  const push = (k: unknown) => {
    if (k === null || k === undefined || k === false || k === '') return;
    if (Array.isArray(k)) { k.forEach(push); return; }
    if (typeof k === 'string' || typeof k === 'number') { flat.push(String(k)); return; }
    if (typeof k === 'object' && k && 'tag' in (k as VNode)) { flat.push(k as VNode); return; }
  };
  kids.forEach(push);
  const a: Attrs = { ...(attrs ?? {}) };
  const key = a.key === undefined || a.key === null ? undefined : String(a.key);
  delete a.key;
  return { tag, key, attrs: a, kids: flat };
}
export function s(tag: string, attrs?: Attrs | null, ...kids: unknown[]): VNode {
  const n = h(tag, attrs, ...kids);
  n.ns = SVG;
  return n;
}

function setAttr(el: Element, k: string, v: Attrs[string]) {
  if (v === null || v === undefined || v === false) {
    if (el.hasAttribute(k)) el.removeAttribute(k);
    return;
  }
  const str = v === true ? '' : String(v);
  if (el.getAttribute(k) !== str) el.setAttribute(k, str);
}

function create(v: Child): Node {
  if (typeof v === 'string') return document.createTextNode(v);
  const el = v.ns ? document.createElementNS(v.ns, v.tag) : document.createElement(v.tag);
  for (const k in v.attrs) setAttr(el, k, v.attrs[k]);
  if (v.key !== undefined) (el as unknown as { __key: string }).__key = v.key;
  (el as unknown as { __v: VNode }).__v = v;
  for (const c of v.kids) el.appendChild(create(c));
  return el;
}

function keyOf(n: Node): string | undefined {
  return (n as unknown as { __key?: string }).__key;
}
function sameKind(n: Node, v: Child): boolean {
  if (typeof v === 'string') return n.nodeType === 3;
  if (n.nodeType !== 1) return false;
  const el = n as Element;
  return el.localName === v.tag && keyOf(n) === v.key && (v.ns ? el.namespaceURI === v.ns : el.namespaceURI !== SVG);
}

function update(n: Node, v: Child) {
  if (typeof v === 'string') {
    if (n.nodeValue !== v) n.nodeValue = v;
    return;
  }
  const el = n as Element;
  const old = (el as unknown as { __v?: VNode }).__v;
  if (old) for (const k in old.attrs) if (!(k in v.attrs)) setAttr(el, k, null);
  for (const k in v.attrs) setAttr(el, k, v.attrs[k]);
  (el as unknown as { __v: VNode }).__v = v;
  patchKids(el, v.kids);
}

/**
 * Makes `parent`'s children match `kids`, reusing keyed elements wherever they are. The keyed
 * children the new list does not keep are removed before anything is placed, so a kept element is
 * moved only when the order of the kept ones really changes: a move would drop the focus inside it
 * and a press whose pointer is down on it (§2k; gate 1, B-M2).
 */
export function patchKids(parent: Element, kids: Child[]) {
  const keyed = new Map<string, Node>();
  for (let c = parent.firstChild; c; c = c.nextSibling) {
    const k = keyOf(c);
    if (k !== undefined && !keyed.has(k)) keyed.set(k, c);
  }
  const kept = new Map<string, Node>();
  for (const v of kids) {
    if (typeof v === 'string' || v.key === undefined || kept.has(v.key)) continue;
    const found = keyed.get(v.key);
    if (found && sameKind(found, v)) kept.set(v.key, found);
  }
  for (let c: Node | null = parent.firstChild; c; ) {
    const next: Node | null = c.nextSibling;
    const k = keyOf(c);
    if (k !== undefined && kept.get(k) !== c) parent.removeChild(c);
    c = next;
  }
  let cur: Node | null = parent.firstChild;
  for (const v of kids) {
    let node: Node | null = null;
    if (typeof v !== 'string' && v.key !== undefined) {
      const found = kept.get(v.key);
      if (found) {
        node = found;
        kept.delete(v.key);
      }
    } else if (cur && keyOf(cur) === undefined && sameKind(cur, v)) {
      node = cur;
    }
    if (node) {
      if (node !== cur) parent.insertBefore(node, cur);
      else cur = cur.nextSibling;
      update(node, v);
    } else {
      node = create(v);
      parent.insertBefore(node, cur);
    }
  }
  // what is left after the last placed child goes
  while (cur) {
    const next: Node | null = cur.nextSibling;
    parent.removeChild(cur);
    cur = next;
  }
}

/** Patches the one element `root` to be `v` (its tag must match). */
export function patch(root: Element, v: VNode) {
  for (const k in v.attrs) setAttr(root, k, v.attrs[k]);
  patchKids(root, v.kids);
}
