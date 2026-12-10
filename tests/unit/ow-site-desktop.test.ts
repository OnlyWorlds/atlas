import { describe, it, expect } from 'vitest';
import { onWindows, desktopLineHtml, DESKTOP_PAGE } from '../../src/core/ow-site';

describe('the desktop app is offered on Windows only', () => {
  it('reads the platform the browser names first, the user agent after', () => {
    expect(onWindows({ userAgentData: { platform: 'Windows' } })).toBe(true);
    expect(onWindows({ userAgentData: { platform: 'macOS' }, userAgent: 'Windows NT 10.0' })).toBe(false);
    expect(onWindows({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0' })).toBe(true);
    expect(onWindows({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 Safari/605.1.15' })).toBe(false);
    expect(onWindows({ userAgent: 'Mozilla/5.0 (X11; Linux x86_64)' })).toBe(false);
    expect(onWindows({})).toBe(false);
  });

  it('links its page, never the installer', () => {
    expect(desktopLineHtml()).toContain(`href="${DESKTOP_PAGE}"`);
    expect(desktopLineHtml()).not.toMatch(/\.exe|static\.onlyworlds/);
  });
});
