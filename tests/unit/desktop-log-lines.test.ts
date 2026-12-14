/**
 * The desktop suite reads the shell's logs (dialogs.log, opened.log) while the
 * shell may still be appending: only lines whose end is written count, so a
 * half-written last line is never handed to JSON.parse.
 */
import { describe, it, expect } from 'vitest';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { logLines, wholeLines } from '../../desktop/suite/lib/log-lines';

const line = (title: string) => JSON.stringify({ title, text: 'A world is still moving into its folder.', buttons: ['Wait', 'Close anyway'] });

describe("the desktop suite's log reader", () => {
  it('leaves a half-written last line for the next read', () => {
    const whole = `${line('one')}\n${line('two')}\n`;
    const half = whole + line('three').slice(0, 20);
    expect(wholeLines(half).map(l => JSON.parse(l).title)).toEqual(['one', 'two']);
    expect(wholeLines(whole + line('three') + '\n').map(l => JSON.parse(l).title)).toEqual(['one', 'two', 'three']);
  });

  it('reads Windows line ends, an empty file and one unfinished line', () => {
    expect(wholeLines(`a\r\nb\r\n`)).toEqual(['a', 'b']);
    expect(wholeLines(`a\r\nb\r`)).toEqual(['a']);
    expect(wholeLines('')).toEqual([]);
    expect(wholeLines('{"title":"half')).toEqual([]);
  });

  it('reads a file, and none when the shell has not written one', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ow-log-lines-'));
    try {
      const f = join(dir, 'dialogs.log');
      expect(logLines(f)).toEqual([]);
      writeFileSync(f, `${line('one')}\n${line('two').slice(0, 9)}`);
      expect(logLines(f).map(l => JSON.parse(l).title)).toEqual(['one']);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
