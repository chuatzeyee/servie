import { BESIDE, placeBell } from './bell.component';

describe('placeBell', () => {
  it('keeps the bell clear of the words, and all but its plate inside the picture', () => {
    for (const width of [BESIDE, 1024, 1280, 1440, 1920, 2560]) {
      const { x, r, from, to } = placeBell(width, 860);
      const left = (width - Math.min(1120, width - 40)) / 2;
      expect(x - r).withContext(`${width}`).toBeGreaterThan(left + 380);
      expect(x + r).withContext(`${width}`).toBeLessThanOrEqual(width);
      expect(from).toBeLessThan(to);
    }
  });

  it('stands in the middle of a picture of its own on a phone', () => {
    const { x, r, from, to } = placeBell(390, 359);
    expect(x).toBe(195);
    expect(r * 2.4).toBeLessThan(390);
    expect(from).toBe(to);
  });
});
