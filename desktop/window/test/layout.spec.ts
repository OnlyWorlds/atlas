/*
 * Where things sit (the gate of leg 8, M-1): each part that the page's flex spacer (`.sp`) pushes
 * to the right sits at the right of its row, at two panel widths. The other checks read names and
 * text, not places; this one measures. Each part's right edge is the right edge of its row's
 * content box (its padding taken off), to within a pixel:
 * - the service head's Stop (running) and Start (stopped, not running);
 * - the connect panel's hint row (Copy the setup);
 * - the `Attached` header (Connect an AI);
 * - an opened attachment's `Show what it did`;
 * - the folder path above Atlas, against the `Atlas` tab;
 * - the strip's world name and count.
 */
import { test, expect, type Page } from 'playwright/test';
import { open } from './lib';
import { state, world, att } from './fx';

/** How far (px) the part's right edge stands left of its row's content right edge; with the part's left, the row's left and the row's right. */
async function offRight(page: Page, sel: string): Promise<{ off: number; left: number; rowLeft: number }> {
  return page.evaluate((s) => {
    const el = document.querySelector<HTMLElement>(s);
    if (!el) throw new Error('not on the page: ' + s);
    const row = el.parentElement!;
    const r = el.getBoundingClientRect();
    const pr = row.getBoundingClientRect();
    const cs = getComputedStyle(row);
    const right = pr.right - parseFloat(cs.borderRightWidth) - parseFloat(cs.paddingRight);
    return { off: right - r.right, left: r.left, rowLeft: pr.left };
  }, sel);
}

async function atRight(page: Page, sel: string, what: string) {
  const m = await offRight(page, sel);
  expect.soft(Math.abs(m.off), `${what} (${sel}) sits ${m.off.toFixed(1)} px left of its row's right edge`).toBeLessThanOrEqual(1);
}

function rect(width: number) {
  const W = width * 3;
  return { W, rect: { x: 0, y: 70, width: W - width, height: 800 - 70 - 28, panel_width: width, scale: 1 } };
}

// Two widths at which each part shares its line with its spacer. At the least width, 360, the
// connect panel's press and Show what it did wrap onto a line of their own, at the row's left, as
// before leg 8: no spacer is left on their line to push them.
for (const width of [455, 563]) {
  test(`M-1 (gate of leg 8): at a panel width of ${width}, each part a spacer pushes right sits at the right`, async ({ page }) => {
    const { W, rect: r } = rect(width);
    const w = world({ name: 'Moppetopia' });
    const a1 = att('a1', 'Claude Code');

    // running: Stop; the Attached header; the connect panel's hint row; an attachment's Show what it did; the row above Atlas; the strip
    await open(page, { ...state({ worlds: [w], attachments: [a1] }), rect: r }, [], W, 800);
    await page.waitForTimeout(150);
    await page.locator('[data-a="ccopen"]').click();
    await page.locator('[data-a="orow"]').first().click();
    await page.waitForTimeout(100);
    await atRight(page, '#svc [data-a="stop"]', 'Stop in the service head');
    await atRight(page, '.sec-h [data-a="ccopen"]', 'Connect an AI in the Attached header');
    await atRight(page, '.cp [data-a="copysetup"]', 'the connect panel\'s hint row\'s press');
    await atRight(page, '.aopen .acts [data-a="who"]', 'an attachment\'s Show what it did');
    await atRight(page, '#row .folder', 'the folder path above Atlas');
    // and not against the Atlas tab: the row is wider than tab and path together
    const tab = await page.locator('#row .tab').boundingBox();
    const folder = await page.locator('#row .folder').boundingBox();
    expect.soft(folder!.x - (tab!.x + tab!.width), 'room between the Atlas tab and the folder path').toBeGreaterThan(20);
    await atRight(page, '#strip .seg2.r', 'the strip\'s world name and count');
    await expect(page.locator('#strip .seg2.r')).toContainText('Moppetopia');
    await expect(page.locator('#strip .seg2.r')).toContainText('214');

    // stopped: Start
    await open(page, { ...state({ worlds: [w], look: 'stopped' }), rect: r }, [], W, 800);
    await page.waitForTimeout(150);
    await atRight(page, '#svc [data-a="start"]', 'Start in the service head, stopped');

    // not running: Start
    await open(page, { ...state({ worlds: [w], look: 'not_running', door: false }), rect: r }, [], W, 800);
    await page.waitForTimeout(150);
    await atRight(page, '#svc [data-a="start"]', 'Start in the service head, not running');
  });
}
