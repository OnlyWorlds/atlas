/**
 * The sentence after a move that ended without its commit, for the folder it
 * made and could not remove. A world whose row survives has a journal that
 * finishes the folder; a world the app drops with its row (opened from a
 * file, staged) has none, so its dialog names the folder after a cancel and
 * after a failure alike.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { leftFolderLine, type MoveLines } from '../../src/ui/move-browser-world-modal';
import { MOVE_PART_LEFT } from '../../src/setup/browser-world-move';

const ownLines: MoveLines = { failed: 'F.', cancelled: 'C.', left: folder => `Left "${folder}".` };

describe('leftFolderLine', () => {
  it('a caller that drops the world names the folder after a cancel and after a failure', () => {
    expect(leftFolderLine(ownLines, 'hollow-reach', 'cancelled')).toBe(' Left "hollow-reach".');
    expect(leftFolderLine(ownLines, 'hollow-reach', 'failed')).toBe(' Left "hollow-reach".');
  });

  it('says nothing when the move removed its folder', () => {
    expect(leftFolderLine(ownLines, undefined, 'cancelled')).toBe('');
    expect(leftFolderLine(ownLines, undefined, 'failed')).toBe('');
  });

  it('a world whose row survives keeps its old words: the part line after a cancel, none after a failure', () => {
    expect(leftFolderLine({}, 'hollow-reach', 'cancelled')).toBe(` ${MOVE_PART_LEFT('hollow-reach')}`);
    expect(leftFolderLine({}, 'hollow-reach', 'failed')).toBe('');
  });

  it('a caller with its own lines and no `left` says nothing about the folder (a restore keeps its journal on the cleared row)', () => {
    expect(leftFolderLine({ failed: 'F.', cancelled: 'C.' }, 'hollow-reach', 'cancelled')).toBe('');
    expect(leftFolderLine({ failed: 'F.', cancelled: 'C.' }, 'hollow-reach', 'failed')).toBe('');
  });

  it('the app passes its own folder line only for a new world from a file: a restore keeps its journal on the cleared row', () => {
    const src = readFileSync('src/ui/open-world-file.ts', 'utf8').replace(/\s+/g, ' ');
    expect(src).toContain("left: out.kind === 'opened' ? folder => appWords('stage.partLeft', { folder }) : undefined");
    expect(readFileSync('src/ui/bring-down-again-modal.ts', 'utf8')).not.toContain('stage.partLeft');
  });

  it('the failure line claims nothing about the folder before the folder line', async () => {
    const { appWords } = await import('../../src/core/app-words');
    expect(appWords('stage.moveFailed', { name: 'X' })).not.toMatch(/Nothing else changed/);
  });
});
