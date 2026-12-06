import { describe, expect, it } from 'vitest';
import { byLevel, isLevel, LEVEL_DEFAULT, levelFrom } from './level';

describe('level', () => {
  it('reads a valid level from settings', () => {
    expect(levelFrom({ level: 'gila' })).toBe('gila');
    expect(levelFrom({ level: 'santai', rounds: 3 })).toBe('santai');
  });

  it('falls back to Seru for missing or unknown values', () => {
    expect(levelFrom({})).toBe(LEVEL_DEFAULT);
    expect(levelFrom({ level: 'hard' })).toBe('seru');
    expect(levelFrom({ level: 2 })).toBe('seru');
  });

  it('validates levels', () => {
    expect(isLevel('seru')).toBe(true);
    expect(isLevel('SERU')).toBe(false);
    expect(isLevel(null)).toBe(false);
  });

  it('picks the value for a level', () => {
    const v = { santai: 1, seru: 2, gila: 3 };
    expect(byLevel('santai', v)).toBe(1);
    expect(byLevel('gila', v)).toBe(3);
  });
});
