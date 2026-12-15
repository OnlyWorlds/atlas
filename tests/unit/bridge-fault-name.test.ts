/**
 * The desktop app's bridge (desktop/bridge/adapter.js) names what the shell answers. A structured
 * answer keeps its own name; a string Tauri rejects with by itself (a refused or unknown command, an
 * argument it could not read, a closing view) is the app's own fault, never a folder's refusal, so it
 * is named OperationError, which the page reads as an unexpected problem with the report offered.
 * NotAllowedError stays the folder's (`problems.ts` disk-permission, sync's `isShellRefusal`).
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { classifyError, problemFor } from '../../src/core/problems';

type Win = Window & { __TAURI_INTERNALS__?: unknown; showDirectoryPicker?: (o?: unknown) => Promise<unknown> };

// The adapter installs once per window (its own properties are fixed): one install, the answer switched.
let answer: unknown = null;
beforeAll(() => {
  const src = readFileSync(resolve(__dirname, '../../desktop/bridge/adapter.js'), 'utf8')
    .replace('__OW_APP_ORIGIN__', window.location.origin);
  (window as Win).__TAURI_INTERNALS__ = { invoke: async () => { throw answer; } };
  new Function(src)();
});
const installAdapter = (a: unknown): void => { answer = a; };

describe("the desktop bridge's names for what the shell answers", () => {
  it("a string Tauri rejects with is the app's own fault: OperationError, an unexpected problem with the report", async () => {
    installAdapter('Command pick_folder not allowed by ACL');
    const err = await (window as Win).showDirectoryPicker!().catch(e => e);
    expect(err).toBeInstanceOf(DOMException);
    expect(err.name).toBe('OperationError');
    expect(classifyError(err)).toBe('bug');
    expect(problemFor(err, { doing: 'opening a folder' }).report).toBe(true);
  });

  it("the shell's structured answer keeps its name: a folder's refusal is still NotAllowedError", async () => {
    installAdapter({ name: 'NotAllowedError', message: 'The file or folder refused this operation (its attributes or access list).' });
    const err = await (window as Win).showDirectoryPicker!().catch(e => e);
    expect(err.name).toBe('NotAllowedError');
    expect(classifyError(err)).toBe('disk-permission');
  });
});
