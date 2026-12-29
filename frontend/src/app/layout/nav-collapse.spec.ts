import { NAV_COLLAPSED_KEY, parseNavCollapsed, readNavCollapsed, writeNavCollapsed } from './nav-collapse';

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

describe('nav-collapse', () => {
  it('stores the choice under svcland_navCollapsed', () => {
    expect(NAV_COLLAPSED_KEY).toBe('svcland_navCollapsed');
  });

  it('folds the sidebar only for a stored true', () => {
    expect(parseNavCollapsed('true')).toBeTrue();
    expect(parseNavCollapsed('1')).toBeTrue();
    expect(parseNavCollapsed('false')).toBeFalse();
    expect(parseNavCollapsed('0')).toBeFalse();
  });

  it('keeps the sidebar open for missing or junk values', () => {
    for (const raw of [null, undefined, '', ' ', 'TRUE', 'yes', '{', '"true"', '[true]', 'null', '2', 'collapsed']) {
      expect(parseNavCollapsed(raw)).withContext(String(raw)).toBeFalse();
    }
  });

  it('remembers the choice and reads it back', () => {
    const storage = memory();
    expect(readNavCollapsed(storage)).toBeFalse();
    writeNavCollapsed(true, storage);
    expect(storage.getItem(NAV_COLLAPSED_KEY)).toBe('true');
    expect(readNavCollapsed(storage)).toBeTrue();
    writeNavCollapsed(false, storage);
    expect(storage.getItem(NAV_COLLAPSED_KEY)).toBe('false');
    expect(readNavCollapsed(storage)).toBeFalse();
  });

  it('ignores junk left in storage by an older build', () => {
    expect(readNavCollapsed(memory({ [NAV_COLLAPSED_KEY]: '{"collapsed":true}' }))).toBeFalse();
  });

  it('survives storage that throws or is missing', () => {
    expect(readNavCollapsed(throwing)).toBeFalse();
    expect(() => writeNavCollapsed(true, throwing)).not.toThrow();
    expect(readNavCollapsed(null)).toBeFalse();
    expect(() => writeNavCollapsed(true, null)).not.toThrow();
  });

  it('uses the browser storage by default', () => {
    const before = localStorage.getItem(NAV_COLLAPSED_KEY);
    try {
      writeNavCollapsed(true);
      expect(localStorage.getItem(NAV_COLLAPSED_KEY)).toBe('true');
      expect(readNavCollapsed()).toBeTrue();
    } finally {
      if (before === null) localStorage.removeItem(NAV_COLLAPSED_KEY);
      else localStorage.setItem(NAV_COLLAPSED_KEY, before);
    }
  });
});
