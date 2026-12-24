/**
 * The line beside Copy JSON (1.129.0) stays true: all of the world, a part of it, or more than one chat takes.
 */
import { describe, expect, it } from 'vitest';
import { CHAT_TAKES, copyForLine } from '../../src/middle/import-room';

describe('what Copy JSON is for', () => {
  it('says the world, or this part of it, by what is ticked', () => {
    expect(copyForLine(5_000, 6, 6)).toBe('Paste it into a new chat, and it knows your world.');
    expect(copyForLine(5_000, 2, 6)).toBe('Paste it into a new chat, and it knows this part of your world.');
  });
  it('promises nothing a chat cannot take, and nothing with nothing ticked', () => {
    expect(copyForLine(CHAT_TAKES, 6, 6)).toContain('it knows your world');
    expect(copyForLine(CHAT_TAKES + 1, 6, 6)).toBe('This is long for one chat. Untick types to copy less.');
    expect(copyForLine(0, 0, 6)).toBe('');
  });
});
