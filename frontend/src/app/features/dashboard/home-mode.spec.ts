import { HOME_MODE_KEY, isHomeMode, parseHomeMode, readHomeMode, writeHomeMode } from './home-mode';

function memory(initial: Record<string, string> = {}): Storage {
  const data = new Map(Object.entries(initial));
  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (k: string) => data.get(k) ?? null,
    key: (i: number) => [...data.keys()][i] ?? null,
    removeItem: (k: string) => void data.delete(k),
    setItem: (k: string, v: string) => void data.set(k, String(v)),
  };
}

const throwing = {
  getItem: () => {
    throw new Error('SecurityError');
  },
  setItem: () => {
    throw new Error('QuotaExceededError');
  },
};

describe('home-mode', () => {
  it('reads the plain name and the JSON-encoded name', () => {
    expect(parseHomeMode('glance')).toBe('glance');
    expect(parseHomeMode('editorial')).toBe('editorial');
    expect(parseHomeMode('"glance"')).toBe('glance');
  });

  it('falls back to Editorial for missing, broken or unknown values', () => {
    for (const raw of [null, undefined, '', '{', '"cards"', 'Glance', '42', 'null', '["glance"]', '{"mode":"glance"}']) {
      expect(parseHomeMode(raw)).withContext(String(raw)).toBe('editorial');
    }
    expect(isHomeMode('tiles')).toBeFalse();
  });

  it('remembers the choice under svcland_homeMode', () => {
    const storage = memory();
    expect(readHomeMode(storage)).toBe('editorial');
    writeHomeMode('glance', storage);
    expect(storage.getItem(HOME_MODE_KEY)).toBe('glance');
    expect(readHomeMode(storage)).toBe('glance');
    expect(readHomeMode(memory({ [HOME_MODE_KEY]: '"glance"' }))).toBe('glance');
  });

  it('survives storage that throws or is missing', () => {
    expect(readHomeMode(throwing)).toBe('editorial');
    expect(() => writeHomeMode('glance', throwing)).not.toThrow();
    expect(readHomeMode(null)).toBe('editorial');
    expect(() => writeHomeMode('glance', null)).not.toThrow();
  });
});
