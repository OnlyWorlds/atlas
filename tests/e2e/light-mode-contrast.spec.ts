/**
 * Light-mode contrast guard.
 *
 * Light mode has now shipped three separate instances of one defect class: a
 * foreground and a background that answer to DIFFERENT authorities. Either a
 * themed background pairs with a literal `#fff` foreground (the map's pin
 * labels were white-on-white on every map), or a literal dark background
 * pairs with a themed foreground (the share room's pin modal was dark ink on
 * near-black, including its close button). Both look perfect in dark mode,
 * which is why they keep shipping.
 *
 * This spec measures the OUTCOME — the actual contrast ratio a user gets —
 * for the surfaces that have failed or are built the same way. It works by
 * injecting a probe with the real class chain into the real stylesheet under
 * the light theme, so it exercises CSS token resolution, which is precisely
 * where the defect lives. It deliberately does NOT assert which token any
 * rule uses: that would restate the CSS instead of testing it.
 *
 * A new floating surface belongs here the day it is written.
 */

import { test, expect, Page } from '@playwright/test';

/** WCAG relative luminance of a computed `rgb()`/`rgba()` string. */
const LUMINANCE_FN = `(c) => {
  const m = c.match(/[\\d.]+/g);
  if (!m) return null;
  const chan = [+m[0], +m[1], +m[2]].map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * chan[0] + 0.7152 * chan[1] + 0.0722 * chan[2];
}`;

type Probe = {
  name: string;
  /** Outer-to-inner class chain; the LAST element is measured. */
  chain: string[];
  /** Minimum acceptable contrast ratio. 3:1 is the large/UI-chrome floor. */
  min?: number;
  /** Measure the target under the pointer (its `:hover` rule), after its transition. */
  hover?: boolean;
};

const PROBES: Probe[] = [
  // The map's own chrome: floats over the user's artwork, holds a dark chip
  // in both themes. This is the pair that shipped white-on-white.
  { name: 'map pin label', chain: ['atlas-map-pane', 'leaflet-2d-pin-label', 'pin-label-text'] },
  { name: 'map pin tooltip', chain: ['atlas-pin-tooltip'] },
  { name: 'map pin tooltip name', chain: ['atlas-pin-tooltip', 'atlas-pin-tooltip-name'] },
  // A deliberate dark island inside a light page: every descendant must be
  // re-pinned, not just the triplets.
  { name: 'share pin modal', chain: ['atlas-share-pin-modal'] },
  { name: 'share pin modal close', chain: ['atlas-share-pin-modal', 'atlas-share-pin-modal-close'] },
  { name: 'share pin modal desc', chain: ['atlas-share-pin-modal', 'atlas-share-pin-modal-desc'] },
  // The modal draws its description's Markdown (1.125.93) into one element holding both classes, on the dark
  // floor whatever the app's theme: its prose, a chip, a hovered chip and a web link read there (the re-pin
  // restates the prose and accent families, and the link rule reaches the modal). Body text, the 4.5:1 floor.
  ...((): Probe[] => {
    const desc = ['atlas-share-pin-modal', 'atlas-share-pin-modal-desc atlas-writing-compiled-prose'];
    return [
      { name: 'share pin modal drawn desc', chain: [...desc, 'p:'], min: 4.5 },
      { name: 'share pin modal drawn desc chip', chain: [...desc, 'p:', 'span:atlas-element-chip'], min: 4.5 },
      { name: 'share pin modal drawn desc chip, hovered', chain: [...desc, 'p:', 'span:atlas-element-chip'], min: 4.5, hover: true },
      { name: 'share pin modal drawn desc web link', chain: [...desc, 'p:', 'a:@href=https://a.test'], min: 4.5 },
      { name: 'share pin modal meta web link', chain: ['atlas-share-pin-modal', 'atlas-share-card-fields', 'atlas-share-card-meta', 'span:atlas-share-card-meta-item', 'a:@href=https://a.test'], min: 4.5 },
    ];
  })(),
  // Ordinary light-page chrome that carried literal white foregrounds.
  { name: 'unsupported heading', chain: ['atlas-unsupported', 'h1:atlas-unsupported-h1'] },
  { name: 'demo intro heading', chain: ['atlas-demo-overlay', 'atlas-demo-intro', 'h1:demo-h1'] },
  // Modal error box: a literal pale-pink foreground on a pink wash over
  // the light theme's white panel. Body text, so the 4.5:1 floor.
  { name: 'modal error', chain: ['atlas-modal-panel', 'atlas-modal-error'], min: 4.5 },
  // The zone draft strip over the map (a literal dark floor under themed ink).
  { name: 'zone draft strip', chain: ['atlas-zone-draft-overlay'] },
  { name: 'zone draft mode', chain: ['atlas-zone-draft-overlay', 'atlas-zone-draft-mode'] },
  { name: 'zone draft button', chain: ['atlas-zone-draft-overlay', 'atlas-zone-draft-btn'] },
  { name: 'zone draft question', chain: ['atlas-zone-draft-overlay', 'atlas-zone-draft-ask'], min: 4.5 },
  { name: 'zone draft keep', chain: ['atlas-zone-draft-overlay', 'atlas-zone-draft-btn atlas-zone-draft-btn-primary'], min: 4.5 },
  // The bar after a shape, a picture or a Pin came onto the map: the same floor.
  { name: 'map bar words', chain: ['atlas-map-bar', 'atlas-map-bar-says'], min: 4.5 },
  { name: 'map bar first act', chain: ['atlas-map-bar', 'atlas-map-bar-acts', 'atlas-map-bar-btn is-first'], min: 4.5 },
  { name: 'map bar act', chain: ['atlas-map-bar', 'atlas-map-bar-acts', 'atlas-map-bar-btn'], min: 4.5 },
  // The guide's note follows the theme (the toast it replaced kept a dark chip): its line
  // and its action links read the text family on the raised panel.
  { name: 'guide note line', chain: ['atlas-guide-note', 'atlas-guide-note-line'] },
  { name: 'guide note action', chain: ['atlas-guide-note', 'button:atlas-guide-note-act'] },
  // The home that grows: the card's head reads at the UI floor; its words, the grid's
  // names and the ways to bring a world in are body text, the 4.5:1 floor.
  { name: 'grow card step', chain: ['atlas-home-onboarding atlas-home-grow', 'atlas-home-grow-head', 'atlas-home-grow-at'] },
  { name: 'grow card line', chain: ['atlas-home-onboarding atlas-home-grow', 'atlas-home-grow-line'], min: 4.5 },
  { name: 'grow card hint', chain: ['atlas-home-onboarding atlas-home-grow', 'atlas-home-grow-hint'], min: 4.5 },
  { name: 'grow card recap', chain: ['atlas-home-onboarding atlas-home-grow', 'atlas-home-grow-recap'], min: 4.5 },
  { name: 'grow just now', chain: ['atlas-home-onboarding atlas-home-grow', 'atlas-home-grow-just'], min: 4.5 },
  { name: 'grow just now tag', chain: ['atlas-home-onboarding atlas-home-grow', 'atlas-home-grow-just', 'atlas-home-grow-just-tag'], min: 4.5 },
  { name: 'grow bring ask', chain: ['atlas-home-onboarding atlas-home-grow', 'atlas-home-grow-bring', 'atlas-home-grow-bring-ask'], min: 4.5 },
  { name: 'grid square name', chain: ['atlas-home-onboarding atlas-home-grow', 'atlas-home-grid-picture', 'atlas-home-grid', 'atlas-home-grid-cell', 'atlas-home-grid-name'], min: 4.5 },
  { name: 'grid plus word', chain: ['atlas-home-onboarding atlas-home-grow', 'atlas-home-grid-picture', 'atlas-home-grid', 'atlas-home-grid-cell atlas-home-grid-plus', 'atlas-home-grid-name atlas-home-grid-plus-word'], min: 4.5 },
  { name: 'guide way line', chain: ['atlas-home-onboarding atlas-home-grow', 'atlas-guide-ways', 'atlas-guide-way', 'atlas-home-have-line'], min: 4.5 },
  // The family census: the map's placement hint paints the canvas floor; its Cancel read themed ink.
  { name: 'map placement hint', chain: ['atlas-map-placement-hint'] },
  { name: 'map placement hint cancel', chain: ['atlas-map-placement-hint', 'atlas-map-placement-hint-cancel'] },
  // The share preview draws a story on the page's own canvas, dark or light whatever the app's theme
  // (conv. 90): its prose, its marks and its links read on that canvas. Body text, the 4.5:1 floor.
  ...(['dark', 'light'] as const).flatMap((mode): Probe[] => {
    const page = [`atlas-share-page-view@data-mode=${mode}`, 'atlas-writing-compiled-prose'];
    return [
      { name: `preview story text (${mode} page)`, chain: [...page, 'p:'], min: 4.5 },
      { name: `preview story heading (${mode} page)`, chain: [...page, 'h3:'], min: 4.5 },
      { name: `preview story strike (${mode} page)`, chain: [...page, 'p:', 'del:'], min: 4.5 },
      { name: `preview story quote (${mode} page)`, chain: [...page, 'blockquote:', 'p:'], min: 4.5 },
      { name: `preview story table cell (${mode} page)`, chain: [...page, 'atlas-md-table', 'table:', 'tbody:', 'tr:', 'td:'], min: 4.5 },
      { name: `preview story chip (${mode} page)`, chain: [...page, 'p:', 'span:atlas-element-chip'], min: 4.5 },
      { name: `preview story chip, hovered (${mode} page)`, chain: [...page, 'p:', 'span:atlas-element-chip'], min: 4.5, hover: true },
      { name: `preview story web link (${mode} page)`, chain: [...page, 'p:', 'a:@href=https://a.test'], min: 4.5 },
      // A card's meta line draws a short value's marks outside the prose wrapper (1.125.93): a web link there
      // reads on the page's canvas too.
      { name: `preview card meta web link (${mode} page)`, chain: [`atlas-share-page-view@data-mode=${mode}`, 'atlas-share-card', 'atlas-share-card-fields', 'atlas-share-card-meta', 'span:atlas-share-card-meta-item', 'a:@href=https://a.test'], min: 4.5 },
    ];
  }),
];

/**
 * Contrast of the probe's own text against the nearest ancestor (including
 * itself) that actually paints a background. Transparent backgrounds are
 * skipped exactly the way the eye does.
 */
async function contrastOf(page: Page, probe: Probe): Promise<number> {
  if (probe.hover) {
    // Build the chain, put the pointer on its target, let the transition end, then measure the same nodes.
    await measure(page, probe, 'build');
    await page.hover('[data-contrast-target]');
    await page.waitForTimeout(300);
    const ratio = await measure(page, probe, 'measure');
    await page.mouse.move(0, 0);
    return ratio;
  }
  return measure(page, probe, 'both');
}

async function measure(page: Page, probe: Probe, phase: 'build' | 'measure' | 'both'): Promise<number> {
  return await page.evaluate(({ chain, lumSrc, phase }) => {
    const luminance = eval(lumSrc) as (c: string) => number | null;
    let host: HTMLElement = document.body;
    const built: HTMLElement[] = [];
    if (phase === 'measure') {
      built.push(document.querySelector<HTMLElement>('[data-contrast-root]')!, document.querySelector<HTMLElement>('[data-contrast-target]')!);
    } else for (const step of chain) {
      // `tag:class` makes that element (`h1:` always did); `class@name=value` sets one attribute.
      const tagged = /^(h1|h3|p|del|blockquote|table|tbody|tr|td|span|a):(.*)$/.exec(step);
      const [cls, attr] = (tagged ? tagged[2] : step).split('@');
      const el = document.createElement(tagged ? tagged[1] : 'div');
      if (cls) el.className = cls;
      if (attr) el.setAttribute(attr.slice(0, attr.indexOf('=')), attr.slice(attr.indexOf('=') + 1));
      el.textContent = 'Probe text';
      host.appendChild(el);
      built.push(el);
      host = el;
    }
    const target = built[built.length - 1];
    if (phase === 'build') {
      built[0].setAttribute('data-contrast-root', '');
      target.setAttribute('data-contrast-target', '');
      return 0;
    }
    const fg = getComputedStyle(target).color;

    // Composite the background stack. A translucent layer must be blended
    // over what is behind it before it can be compared to anything: the close
    // button's own `rgba(ink, 0.06)` wash reads as near-white unblended, which
    // made an earlier version of this probe report 1.00:1 on a control that
    // is perfectly legible. A false failure costs as much as a false green.
    const layers: number[][] = [];
    let node: HTMLElement | null = target;
    while (node) {
      const c = getComputedStyle(node).backgroundColor;
      const m = c.match(/[\d.]+/g);
      if (m) {
        const a = m.length === 4 ? +m[3] : 1;
        if (a > 0) {
          layers.push([+m[0], +m[1], +m[2], a]);
          if (a >= 1) break; // fully opaque: nothing behind it shows through
        }
      }
      node = node.parentElement;
    }
    built[0].remove();

    if (!layers.length) return -1;
    // Back-to-front: start at the deepest opaque layer and paint forward.
    let composite = layers[layers.length - 1].slice(0, 3);
    for (let i = layers.length - 2; i >= 0; i--) {
      const [r, g, b, a] = layers[i];
      composite = [
        r * a + composite[0] * (1 - a),
        g * a + composite[1] * (1 - a),
        b * a + composite[2] * (1 - a),
      ];
    }
    const bg = `rgb(${composite[0]}, ${composite[1]}, ${composite[2]})`;

    // Text drawn at an alpha shows the floor through it: composite it too, or white
    // at 0.28 measures as white (the waypoint rider read 18.41:1, about 2.3:1 in fact).
    const fm = fg.match(/[\d.]+/g)!;
    const fa = fm.length === 4 ? +fm[3] : 1;
    const fgShown = `rgb(${[0, 1, 2].map((i) => +fm[i] * fa + composite[i] * (1 - fa)).join(', ')})`;
    const lf = luminance(fgShown);
    const lb = luminance(bg);
    if (lf === null || lb === null) return -1;
    const hi = Math.max(lf, lb);
    const lo = Math.min(lf, lb);
    return (hi + 0.05) / (lo + 0.05);
  }, { chain: probe.chain, lumSrc: LUMINANCE_FN, phase });
}

test('floating chrome stays readable in light mode', async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(() => Boolean((window as any).__atlasTestApi));
  await page.evaluate(() => {
    localStorage.setItem('atlas_theme', 'light');
    document.documentElement.setAttribute('data-theme', 'light');
  });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');

  const failures: string[] = [];
  for (const probe of PROBES) {
    const ratio = await contrastOf(page, probe);
    const min = probe.min ?? 3;
    if (!(ratio >= min)) failures.push(`${probe.name}: ${ratio.toFixed(2)}:1 (need ${min}:1)`);
  }
  expect(failures, `unreadable in LIGHT mode:\n${failures.join('\n')}`).toEqual([]);
});

test('the same chrome is still readable in dark mode', async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(() => Boolean((window as any).__atlasTestApi));
  await page.evaluate(() => {
    localStorage.removeItem('atlas_theme');
    document.documentElement.removeAttribute('data-theme');
  });

  const failures: string[] = [];
  for (const probe of PROBES) {
    const ratio = await contrastOf(page, probe);
    const min = probe.min ?? 3;
    if (!(ratio >= min)) failures.push(`${probe.name}: ${ratio.toFixed(2)}:1 (need ${min}:1)`);
  }
  expect(failures, `unreadable in DARK mode:\n${failures.join('\n')}`).toEqual([]);
});

/**
 * F-57 (1.70.0): a text field in focus said so by its border alone, at half-strength
 * cyan: 2.7:1 against its resting border in dark, 1.6:1 in light. The focused border against
 * the resting one, both composited over the page, must reach the 3:1 UI floor in both themes.
 */
for (const theme of ['light', 'dark'] as const) {
  test(`a focused text field's border reads against its resting border (${theme})`, async ({ page }) => {
    await page.goto('/');
    await page.waitForFunction(() => Boolean((window as any).__atlasTestApi));
    await page.evaluate((t) => {
      if (t === 'light') { localStorage.setItem('atlas_theme', 'light'); document.documentElement.setAttribute('data-theme', 'light'); }
      else { localStorage.removeItem('atlas_theme'); document.documentElement.removeAttribute('data-theme'); }
    }, theme);
    const ratio = await page.evaluate((lumSrc) => {
      const luminance = new Function(`return ${lumSrc}`)() as (c: string) => number;
      const input = document.createElement('input');
      input.className = 'atlas-input';
      input.style.transition = 'none';
      document.body.appendChild(input);
      const bodyBg = getComputedStyle(document.body).backgroundColor.match(/[\d.]+/g)!.map(Number);
      const shown = (c: string): string => {
        const m = c.match(/[\d.]+/g)!.map(Number);
        const a = m.length === 4 ? m[3] : 1;
        return `rgb(${[0, 1, 2].map(i => m[i] * a + bodyBg[i] * (1 - a)).join(', ')})`;
      };
      const rest = shown(getComputedStyle(input).borderTopColor);
      input.focus();
      const focused = shown(getComputedStyle(input).borderTopColor);
      input.remove();
      const [hi, lo] = [luminance(rest), luminance(focused)].sort((x, y) => y - x);
      return (hi + 0.05) / (lo + 0.05);
    }, LUMINANCE_FN);
    expect(ratio, `focused vs resting border, ${theme}`).toBeGreaterThanOrEqual(3);
  });
}
