/**
 * The words for a read-only file on the disk and for a folder world's folder
 * that refuses (#2951), on the web and in the desktop app, and the close's
 * one toast: a save the writing room already said is not said again by the
 * leave flush.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

const READ_ONLY_WEB = 'This file or its folder is read-only on your computer, so Atlas could not finish saving this scene. Make it writable, then try again.';
const READ_ONLY_APP = 'This file is read-only on your computer, so Atlas could not finish saving this scene. Make it writable, then try again.';
const FOLDER_APP = "This world's folder does not let Atlas save in it, so Atlas could not finish saving this scene. Change the folder's permissions on your computer, then try again.";
const FOLDER_WEB = "Atlas does not have permission to change this world's folder, so it could not finish saving this scene. Allow access, then try again.";
const BUSY_FOLDER = "Another program is using a file in this world's folder, so Atlas could not finish saving this scene. A cloud sync app such as OneDrive or Dropbox often does this. Wait a moment, then try again.";
const BUSY_BROWSER = 'Another Atlas tab may be saving to this world, so Atlas could not finish saving this scene. Wait a moment, then try again.';

async function load() {
  vi.resetModules();
  const problems = await import('../../src/core/problems');
  const { FileReadOnlyError } = await import('../../src/store/fs-utils');
  const readOnly = new FileReadOnlyError(new DOMException('Cannot write to a read-only file.', 'NoModificationAllowedError'));
  return { ...problems, readOnly };
}
const doing = 'saving this scene';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe('a read-only file on the disk', () => {
  it('the web says it once, with no button and no report, the file or its folder', async () => {
    vi.stubEnv('VITE_ATLAS_SHELL', '');
    const { problemFor, readOnly } = await load();
    const p = problemFor(readOnly, { doing, where: 'folder' });
    expect(p.kind).toBe('disk-read-only');
    expect(p.sentence).toBe(READ_ONLY_WEB);
    expect(p.fixes).toEqual([]);
    expect(p.report).toBe(false);
  });

  it('the app says the file', async () => {
    vi.stubEnv('VITE_ATLAS_SHELL', '1');
    const { problemFor, readOnly } = await load();
    const p = problemFor(readOnly, { doing, where: 'folder' });
    expect(p.kind).toBe('disk-read-only');
    expect(p.sentence).toBe(READ_ONLY_APP);
    expect(p.fixes).toEqual([]);
  });

  it('every caller\'s doing reads in it', async () => {
    vi.stubEnv('VITE_ATLAS_SHELL', '');
    const { problemFor, readOnly } = await load();
    for (const d of ['saving this scene', 'downloading this world', 'saving your last changes before leaving the world']) {
      const s = problemFor(readOnly, { doing: d, where: 'folder' }).sentence;
      expect(s).toBe(`This file or its folder is read-only on your computer, so Atlas could not finish ${d}. Make it writable, then try again.`);
      expect(s).not.toMatch(/—/);
    }
  });

  it('a refusal that was not typed keeps the busy words, in a folder and in browser storage', async () => {
    for (const shell of ['', '1']) {
      vi.stubEnv('VITE_ATLAS_SHELL', shell);
      const { problemFor } = await load();
      const raw = new DOMException('Cannot write to a read-only file.', 'NoModificationAllowedError');
      expect(problemFor(raw, { doing, where: 'folder' }).kind).toBe('disk-busy');
      if (!shell) {
        expect(problemFor(raw, { doing, where: 'folder' }).sentence).toBe(BUSY_FOLDER);
        expect(problemFor(raw, { doing, where: 'browser' }).sentence).toBe(BUSY_BROWSER);
      }
    }
  });
});

describe('a folder world\'s folder that refuses (NotAllowedError)', () => {
  const refused = () => new DOMException('The file or folder refused this operation (its permissions).', 'NotAllowedError');
  it('the app names the folder\'s permissions', async () => {
    vi.stubEnv('VITE_ATLAS_SHELL', '1');
    const { problemFor } = await load();
    const p = problemFor(refused(), { doing, where: 'folder' });
    expect(p.sentence).toBe(FOLDER_APP);
    // no "Allow access": the app has no access to give, only the folder's permissions to change
    expect(p.fixes).toEqual([]);
  });
  it('the web\'s words and its Allow access are unchanged', async () => {
    vi.stubEnv('VITE_ATLAS_SHELL', '');
    const { problemFor } = await load();
    const p = problemFor(refused(), { doing, where: 'folder' });
    expect(p.sentence).toBe(FOLDER_WEB);
    expect(p.fixes).toEqual(['allow-access']);
  });
});

describe('the close: a save the room already said is not said again', () => {
  afterEach(() => { vi.doUnmock('../../src/ui/problem-fixes'); });
  async function flushWith(reason: unknown, shown: boolean) {
    vi.stubEnv('VITE_ATLAS_SHELL', '1');
    vi.resetModules();
    const said: unknown[] = [];
    vi.doMock('../../src/ui/problem-fixes', () => ({ showProblem: (e: unknown) => { said.push(e); } }));
    const { markProblemShown } = await import('../../src/core/problems');
    const { onLeaveWorld, flushBeforeLeavingWorld } = await import('../../src/core/leave-flush');
    if (shown) markProblemShown(reason);
    const off = onLeaveWorld(() => Promise.reject(reason));
    const wrote = await flushBeforeLeavingWorld();
    for (let i = 0; i < 20; i++) await new Promise(r => setTimeout(r, 0));
    off();
    return { wrote, said };
  }

  it('an error its room toasted: the gate is told, nothing is said twice', async () => {
    const err = new DOMException('x', 'NoModificationAllowedError');
    const { wrote, said } = await flushWith(err, true);
    expect(wrote).toBe(false);
    expect(said).toEqual([]);
  });

  it('an error nobody said yet is said once', async () => {
    const err = new Error('nobody said this');
    const { wrote, said } = await flushWith(err, false);
    expect(wrote).toBe(false);
    expect(said).toEqual([err]);
  });
});
