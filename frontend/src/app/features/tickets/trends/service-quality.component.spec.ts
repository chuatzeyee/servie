import { pointsText } from './service-quality.component';

describe('pointsText', () => {
  it('gives the change between two rates in percentage points', () => {
    expect(pointsText(92, 86)).toBe('+6 pts');
    expect(pointsText(80.04, 85)).toBe('-5 pts');
    expect(pointsText(80, 80)).toBe('level');
    expect(pointsText(null, 80)).toBe('');
    expect(pointsText(80, null)).toBe('');
  });
});
