import { describe, expect, it } from 'vitest';
import { possessive } from '../../src/core/possessive';

describe('possessive', () => {
  it('gives a name ending in s the apostrophe alone', () => {
    expect(possessive('The Sikels')).toBe("The Sikels'");
    expect(possessive('Ares')).toBe("Ares'");
  });

  it("gives every other name 's", () => {
    expect(possessive('Ada')).toBe("Ada's");
    expect(possessive('The unnamed character')).toBe("The unnamed character's");
    expect(possessive('BOSS')).toBe("BOSS's");
  });
});
