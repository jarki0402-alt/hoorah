import { describe, expect, it } from 'vitest';
import { getLevel, gilaOpen, type LevelStore, levelPick, markFinished, setLevel } from './levels';

function memory(seed: Record<string, unknown> = {}): LevelStore & { data: Map<string, string> } {
  const data = new Map(Object.entries(seed).map(([k, v]) => [k, JSON.stringify(v)]));
  return {
    data,
    get<T>(key: string, fallback: T): T {
      const raw = data.get(key);
      return raw === undefined ? fallback : (JSON.parse(raw) as T);
    },
    set(key: string, value: unknown): void {
      data.set(key, JSON.stringify(value));
    },
  };
}

describe('difficulty level per game', () => {
  it('starts on Seru with Gila locked', () => {
    const s = memory();
    expect(getLevel(s, 'kuis')).toBe('seru');
    expect(gilaOpen(s, 'kuis')).toBe(false);
    expect(levelPick(s, 'kuis')).toEqual({ level: 'seru', gila: false });
  });

  it('remembers the level per game', () => {
    const s = memory();
    expect(setLevel(s, 'kuis', 'santai')).toBe(true);
    expect(getLevel(s, 'kuis')).toBe('santai');
    expect(getLevel(s, 'ludo')).toBe('seru');
    expect(s.data.get('level.kuis')).toBe('"santai"');
  });

  it('refuses a locked Gila and keeps the level', () => {
    const s = memory();
    setLevel(s, 'tarik', 'santai');
    expect(setLevel(s, 'tarik', 'gila')).toBe(false);
    expect(getLevel(s, 'tarik')).toBe('santai');
  });

  it('opens Gila once the game was finished on Seru', () => {
    const s = memory();
    expect(markFinished(s, 'obby', 'santai')).toBe(false);
    expect(gilaOpen(s, 'obby')).toBe(false);
    expect(markFinished(s, 'obby', 'seru')).toBe(true);
    expect(gilaOpen(s, 'obby')).toBe(true);
    // Only the first time counts as newly opened.
    expect(markFinished(s, 'obby', 'seru')).toBe(false);
    expect(markFinished(s, 'obby', 'gila')).toBe(false);
    expect(setLevel(s, 'obby', 'gila')).toBe(true);
    expect(levelPick(s, 'obby')).toEqual({ level: 'gila', gila: true });
    expect(gilaOpen(s, 'bom')).toBe(false);
  });

  it('ignores junk and a stored Gila that is not open', () => {
    expect(getLevel(memory({ 'level.kuis': 'susah' }), 'kuis')).toBe('seru');
    expect(getLevel(memory({ 'level.kuis': 3 }), 'kuis')).toBe('seru');
    expect(getLevel(memory({ 'level.kuis': 'gila' }), 'kuis')).toBe('seru');
    expect(getLevel(memory({ 'level.kuis': 'gila', 'level.unlocked.kuis': 'yes' }), 'kuis')).toBe('seru');
    expect(getLevel(memory({ 'level.kuis': 'gila', 'level.unlocked.kuis': true }), 'kuis')).toBe('gila');
  });
});
