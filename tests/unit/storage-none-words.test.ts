/**
 * Where browser storage is really absent, the web says to leave a private
 * window; the desktop app has no private or normal windows, so its build says
 * its own two lines instead (src/core/app-words.ts, `storage.none` and
 * `storage.noneDoing`). The browser's lines stay as they were.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

const BROWSER_LINE = 'This window does not allow browser storage, so no world can be kept here. If it is a private window, open Atlas in a normal one.';
const BROWSER_DOING = 'This window does not let Atlas use browser storage, so it could not finish making the world. If it is a private window, open Atlas in a normal one.';
const APP_LINE = 'This app cannot keep a world inside itself on this computer. Make or open a world in a folder on your disk instead.';
const APP_DOING = 'This app cannot keep anything inside itself on this computer, so Atlas could not finish making the world. Keep the world in a folder on your disk instead.';

const refused = () => new DOMException('raw browser text', 'SecurityError');

async function lines(): Promise<{ line: string; doing: string }> {
  vi.resetModules();
  const { NO_BROWSER_STORAGE_LINE } = await import('../../src/core/capabilities');
  const { problemFor } = await import('../../src/core/problems');
  return { line: NO_BROWSER_STORAGE_LINE, doing: problemFor(refused(), { doing: 'making the world', where: 'browser' }).sentence };
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe('the line for absent browser storage', () => {
  it('the browser build keeps its own two lines', async () => {
    vi.stubEnv('VITE_ATLAS_SHELL', '');
    const got = await lines();
    expect(got.line).toBe(BROWSER_LINE);
    expect(got.doing).toBe(BROWSER_DOING);
  });

  it('the desktop app says its own, with no private or normal window', async () => {
    vi.stubEnv('VITE_ATLAS_SHELL', '1');
    const got = await lines();
    expect(got.line).toBe(APP_LINE);
    expect(got.doing).toBe(APP_DOING);
    expect(`${got.line} ${got.doing}`).not.toMatch(/private|normal one|browser/i);
  });
});
