/**
 * The preview's half of a long page's table of contents. What it lists and
 * each heading's address come from `contents-rule.ts`, which the page viewer
 * holds byte for byte; here it is drawn on the preview's own article.
 *
 * Store-free, as the renderer beside it. In the app the address bar is a
 * route, so a press scrolls and leaves the address alone; the links keep their
 * `#h-…` for the full-page preview, a document of its own with no script.
 */

import { contentsOf, textLength } from './contents-rule';

const CONTENTS_ID = 'atlas-share-contents';

function goTo(target: HTMLElement): void {
  target.scrollIntoView({ block: 'start', behavior: 'instant' });
  target.tabIndex = -1;
  target.focus({ preventScroll: true });
}

function linkTo(target: HTMLElement, text: string): HTMLAnchorElement {
  const link = document.createElement('a');
  link.href = `#${target.id}`;
  link.textContent = text;
  const press = (e: Event): void => { e.preventDefault(); goTo(target); };
  link.addEventListener('click', press);
  link.addEventListener('auxclick', (e) => { if (e.button === 1) press(e); }); // a middle press would open the app at no room
  return link;
}

/** Puts the contents under the page's title, before its first block; a short page gets none. */
export function addPageContents(view: HTMLElement): HTMLElement {
  const all = [...view.querySelectorAll<HTMLElement>(
    ':scope > .atlas-share-block-heading, :scope > .atlas-writing-compiled-prose > :is(h3, h4, h5, h6)')]
    .map(node => ({ node, text: (node.textContent ?? '').trim(), level: Number(node.tagName[1]) }))
    .filter(h => h.text.length > 0);
  const { ids, listed } = contentsOf(all, textLength(view.querySelectorAll(':scope > .atlas-share-page-view-block')));
  all.forEach((h, i) => { h.node.id = ids[i]; });
  if (listed.length === 0) return view;

  const nav = document.createElement('nav');
  nav.className = 'atlas-share-contents';
  nav.id = CONTENTS_ID;
  nav.setAttribute('aria-label', 'Contents');
  const label = document.createElement('p');
  label.className = 'atlas-share-contents-label';
  label.textContent = 'Contents';
  const list = document.createElement('ol');
  if (listed.length > 9) list.className = 'is-long';
  for (const { at, under } of listed) {
    const item = document.createElement('li');
    if (under) item.className = 'is-under';
    item.appendChild(linkTo(all[at].node, all[at].text));
    list.appendChild(item);
  }
  nav.append(label, list);
  view.insertBefore(nav, view.querySelector(':scope > .atlas-share-page-view-block'));

  // The way back, once the contents are out of sight.
  const back = linkTo(nav, 'Contents');
  back.className = 'atlas-share-contents-back';
  back.hidden = true;
  view.appendChild(back);
  if (typeof IntersectionObserver !== 'undefined') {
    new IntersectionObserver(([seen]) => {
      back.hidden = seen.isIntersecting || seen.boundingClientRect.top > window.innerHeight / 2;
    }).observe(nav);
  }
  return view;
}
