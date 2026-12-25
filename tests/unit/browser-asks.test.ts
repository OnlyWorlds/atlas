/** The line beside the browser's own question on a folder: only while it asks, and never when it will not. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ensureWritable, onBrowserAsks } from '../../src/store/handle-vault';
import { BROWSER_ASKS_NOW, sayWhenBrowserAsks } from '../../src/ui/browser-asks';
import type { ToastManager } from '../../src/ui/toast-manager';

const log: string[] = [];
const toasts = { show: (m: string) => log.push(`say ${m}`), dismiss: () => log.push('take down') } as unknown as ToastManager;
const folder = (state: string, answer: string | Error = 'granted') => ({ queryPermission: async () => state, requestPermission: async () => { log.push('ask'); if (answer instanceof Error) throw answer; return answer; } }) as unknown as FileSystemDirectoryHandle;
afterEach(() => { log.length = 0; onBrowserAsks(null); vi.unstubAllEnvs(); });

describe('what Atlas says while the browser asks', () => {
  it('is said before the question and taken down with the answer, either one', async () => {
    sayWhenBrowserAsks(toasts);
    expect(await ensureWritable(folder('prompt'), 'world')).toBe(true); expect(log).toEqual([`say ${BROWSER_ASKS_NOW.world}`, 'ask', 'take down']); log.length = 0;
    expect(await ensureWritable(folder('prompt', 'denied'), 'home')).toBe(false); expect(log).toEqual([`say ${BROWSER_ASKS_NOW.home}`, 'ask', 'take down']); log.length = 0;
    await expect(ensureWritable(folder('prompt', new Error('no gesture')), 'world')).rejects.toThrow('no gesture'); expect(log[log.length - 1]).toBe('take down');
  });
  it('is not said when nothing will be asked, or when the page has said it already', async () => {
    sayWhenBrowserAsks(toasts);
    await ensureWritable(folder('granted'), 'world'); expect(log).toEqual([]);
    await ensureWritable(folder('denied', 'denied'), 'world'); expect(log).toEqual(['ask']); log.length = 0;
    await ensureWritable(folder('prompt')); expect(log).toEqual(['ask']);
  });
  it('the desktop app says nothing: no browser asks there', async () => {
    vi.stubEnv('VITE_ATLAS_SHELL', '1'); sayWhenBrowserAsks(toasts);
    await ensureWritable(folder('prompt'), 'world'); expect(log).toEqual(['ask']);
  });
});
