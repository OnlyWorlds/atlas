/**
 * The line beside Copy JSON (1.129.0) stays true: all of the world, a part of it, or more than one chat takes.
 */
import { describe, expect, it } from 'vitest';
import { CHAT_TAKES, copyForLine } from '../../src/middle/import-room';

describe('what Copy JSON is for', () => {
  it('says the world, or this part of it, by what is ticked', () => {
    expect(copyForLine(5_000, 6, 6)).toEqual({ knows: 'Paste it into a new chat, and it knows your world as it stands here.', long: '' });
    expect(copyForLine(5_000, 2, 6)).toEqual({ knows: 'Paste it into a new chat, and it knows this part of your world as it stands here.', long: '' });
  });
  it('says when it is long for one chat, and nothing with nothing ticked', () => {
    expect(copyForLine(CHAT_TAKES, 6, 6).long).toBe('');
    expect(copyForLine(CHAT_TAKES + 1, 6, 6).long).toBe('This is long for one chat. Untick types to copy less.');
    expect(copyForLine(0, 0, 6)).toEqual({ knows: '', long: '' });
  });
});
