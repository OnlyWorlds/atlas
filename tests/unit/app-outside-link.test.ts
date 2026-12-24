/**
 * The desktop app: a link to the web that would open in Atlas's own window opens in the person's
 * browser, as a new window's address does (the shell sends it on), and the window is never asked to
 * go there. The shell refuses such a navigation too, but the web view may have drawn a page of its
 * own over Atlas by then, for an address that does not resolve.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeShell, installFakeShell } from '../fixtures/fake-shell';

const opened = vi.fn();
beforeAll(() => { installFakeShell(new FakeShell()); });
beforeEach(() => { opened.mockClear(); vi.stubGlobal('open', opened); window.open = opened as never; });
afterEach(() => { document.body.innerHTML = ''; vi.unstubAllGlobals(); });

/** A press on the link; true when the window goes there itself. */
function press(html: string, init: MouseEventInit = {}, handled = false): boolean {
  document.body.innerHTML = html;
  const a = document.querySelector('a')!;
  if (handled) a.addEventListener('click', e => e.preventDefault());
  const stays = (e: Event): void => { goes = !e.defaultPrevented; e.preventDefault(); };
  let goes = false;
  // jsdom goes nowhere: what is left unprevented once the adapter has heard it is what a browser would follow
  window.addEventListener('click', stays, { once: true });
  (a.querySelector('span') ?? a).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, composed: true, button: 0, ...init }));
  return goes;
}

describe("a link to the web in the app's own window", () => {
  it('goes to the browser, whatever its address resolves to', () => {
    for (const html of ['<a href="https://no-such-host.invalid/x?y=1#z"><span>there</span></a>', '<a href="http://no-such-host.invalid/" target="_self">there</a>']) {
      opened.mockClear();
      expect(press(html), html).toBe(false);
      expect(opened.mock.calls).toEqual([[document.querySelector('a')!.href, '_blank', 'noopener']]);
    }
  });

  it("leaves alone the app's own addresses, a new window's link, a file to save, other schemes, and what Atlas answered itself", () => {
    for (const html of ['<a href="#/settings">s</a>', '<a href="changelog.html">c</a>', '<a href="https://example.com/" target="_blank">n</a>', '<a href="https://files.example/map.png" download="map.png">f</a>', '<a href="mailto:someone@example.com">m</a>', '<a>nowhere</a>']) expect(press(html), html).toBe(true);
    expect(press('<a href="https://example.com/">x</a>', {}, true)).toBe(false);
    expect(press('<a href="https://example.com/">x</a>', { ctrlKey: true })).toBe(true); // a new window already
    expect(opened).not.toHaveBeenCalled();
  });
});
