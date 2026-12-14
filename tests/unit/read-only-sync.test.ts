/**
 * Sync's words for a read-only file on the disk (#2969, after #2951's
 * `FileReadOnlyError`): a round that meets one says read-only, at once,
 * never "another program was using" it, and never arms the busy timer.
 * Browser storage keeps its words: there NoModificationAllowedError is
 * another tab, and stays busy.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { classifyFailure, describeFailures, failureToastOnce, isBusyFailure, __resetFailureToasts } from '../../src/sync/sync-failure-copy';
import { failureFixIds } from '../../src/sync/sync-attach';
import { noteRoundIssues, issuesFor, __resetSyncIssues } from '../../src/sync/sync-issues';
import { syncIssueLine } from '../../src/middle/settings-world';
import { notSyncingTitle } from '../../src/middle/element-detail-header';
import type { PerElementFailure } from '../../src/core/types';

const WORLD = 'w-ro';
const CAUSE = "this world's folder, or a file in it, is read-only on your computer";

const ro = (extra: Partial<PerElementFailure> = {}): PerElementFailure => ({
  element_id: 'e1', type: 'character', operation: 'update', message: 'A file in this folder is read-only.',
  error_name: 'FileReadOnlyError', source: 'disk', ...extra,
});
const held = (extra: Partial<PerElementFailure> = {}): PerElementFailure => ({
  element_id: 'e1', type: 'character', operation: 'update', message: 'held', error_name: 'NoModificationAllowedError', source: 'disk', ...extra,
});

beforeEach(() => {
  __resetFailureToasts();
  __resetSyncIssues();
});

describe('a read-only file met by a sync round', () => {
  it('is its own kind, not busy, so the busy timer never arms for it', () => {
    expect(classifyFailure(ro())).toBe('file_read_only');
    expect(isBusyFailure(ro())).toBe(false);
    expect(isBusyFailure(ro({ operation: 'read' }))).toBe(false);
    // Browser storage, and a held file on the disk: unchanged.
    expect(classifyFailure(held())).toBe('file_busy');
    expect(isBusyFailure(held())).toBe(true);
    expect(isBusyFailure({ error_name: 'InvalidStateError', message: 'held' })).toBe(true);
  });

  it('the pull side says read-only and the way out, never another program', () => {
    const text = describeFailures([ro({ operation: 'read' }), ro({ operation: 'read', element_id: 'e2' })]);
    expect(text).toBe(`2 newer copies from OnlyWorlds could not be saved because ${CAUSE}. Make it writable, then refresh to try again.`);
    expect(text).not.toMatch(/another program|OneDrive|in a moment/);
  });

  it('the push side says read-only by the step, and the next save, never "in a moment"', () => {
    expect(describeFailures([ro()])).toBe(`1 change could not sync because ${CAUSE}. Make it writable, and Atlas tries again with your next save.`);
    expect(describeFailures([ro({ operation: 'create', local_step: 'note' })]))
      .toBe(`OnlyWorlds has 1 change, but Atlas could not note it on your disk because ${CAUSE}. Make it writable, and Atlas tries again with your next save.`);
    const edit = describeFailures([ro({ local_step: 'note_edit' })]);
    expect(edit).toContain('Make it writable. The next sync may list the edit as a conflict; both copies hold your change.');
    expect(edit).not.toMatch(/tr(y|ies) again/);
    expect(describeFailures([ro({ operation: 'delete', local_step: 'put_back' })]))
      .toBe(`OnlyWorlds kept 1 element when it was deleted here, but Atlas could not put it back on your disk because ${CAUSE}. Make it writable, and Atlas tries again with your next save.`);
    for (const local_step of ['remove', 'restore_links'] as const) {
      const t = describeFailures([ro({ local_step })]);
      expect(t).toBe(`Atlas could not finish 1 change from OnlyWorlds on your disk because ${CAUSE}. Settings, under This world, says what happened.`);
    }
    // The world's own files (world.json on a Refresh, the sync record): no change of the person's is
    // counted, and a Refresh is what retries them (gate M1).
    const world = describeFailures([ro({ element_id: 'world', type: 'world' })]);
    expect(world).toBe(`Atlas could not write this world's own files on your disk because ${CAUSE}. Make it writable, then refresh to try again.`);
    expect(describeFailures([ro({ element_id: 'world', type: 'world' }), ro()]))
      .toBe(`1 change could not sync because ${CAUSE}. Make it writable, and Atlas tries again with your next save. Atlas could not write this world's own files on your disk because ${CAUSE}. Make it writable, then refresh to try again.`);
    for (const local_step of [undefined, 'note', 'note_edit', 'put_back', 'remove', 'restore_links'] as const) {
      const t = describeFailures([ro(local_step ? { local_step } : {}), ro({ operation: 'read', element_id: 'p' })]);
      expect(t).not.toMatch(/another program|OneDrive|in a moment|by itself/);
    }
  });

  it('is said at its first round (no wait helps), and once for the same set', () => {
    expect(failureToastOnce([ro()])).toContain(CAUSE);
    expect(failureToastOnce([ro()])).toBeNull();
    // A held file's first failure stays quiet, as before.
    expect(failureToastOnce([held({ element_id: 'h1' })])).toBeNull();
  });

  it('offers no Retry, only the list of what is not syncing', () => {
    expect(failureFixIds([ro()])).toEqual(['sync-issues']);
    expect(failureFixIds([held()])).toEqual(['retry', 'sync-issues']);
  });

  it("Settings' row and the element's dot say it at the first round", () => {
    const lineOf = (f: PerElementFailure) => {
      __resetSyncIssues();
      noteRoundIssues(WORLD, f.operation === 'read' ? 'pull' : 'push', { failures: [f], auth_blocked: false, transient_blocked: false });
      const [issue] = issuesFor(WORLD);
      return { issue, row: syncIssueLine(issue, 'folder'), title: notSyncingTitle(issue, 'folder') };
    };
    const plain = lineOf(ro());
    expect(plain.issue.kind).toBe('file_read_only');
    expect(plain.row).toBe("This world's folder, or a file in it, is read-only on your computer, so Atlas could not write it there. Make it writable, and Atlas tries again with your next save.");
    expect(plain.title).toBe(`Not syncing. ${plain.row} See it in Settings.`);
    expect(lineOf(ro({ operation: 'read' })).row)
      .toBe(`Its newer copy from OnlyWorlds could not be saved: ${CAUSE}. Make it writable, then refresh to try again.`);
    // OnlyWorlds has the change: never "Not syncing".
    const noted = lineOf(ro({ operation: 'create', local_step: 'note' }));
    expect(noted.title).toBe(`OnlyWorlds has the change, but ${CAUSE}, so Atlas could not note that there. Make it writable, and Atlas tries again with your next save. See it in Settings.`);
    expect(lineOf(ro({ local_step: 'note_edit' })).row).not.toMatch(/tr(y|ies) again/);
    expect(lineOf(ro({ local_step: 'remove' })).row)
      .toBe(`It is no longer in what OnlyWorlds shows you, but ${CAUSE}, so Atlas could not remove it from there. It stays here as it was, and nothing changed on OnlyWorlds.`);
    // The person's way back comes after the folder is writable, never "add the link again" alone.
    expect(lineOf(ro({ local_step: 'restore_links' })).row)
      .toBe(`OnlyWorlds kept an element this one links to, but ${CAUSE}, so Atlas could not put that link back there. Make it writable, then add the link again to keep it.`);
    // The world's own files: a Refresh retries them, never "your next save" (gate M1).
    const world = lineOf(ro({ element_id: 'world', type: 'world' }));
    expect(world.row).toBe("This world's folder, or a file in it, is read-only on your computer, so Atlas could not write this world's own files there. Make it writable, then refresh to try again.");
    for (const local_step of [undefined, 'note', 'note_edit', 'put_back', 'remove', 'restore_links'] as const) {
      expect(lineOf(ro(local_step ? { local_step } : {})).row).not.toMatch(/another program|by itself/);
    }
  });
});
