import { formatCount } from './count-up.directive';

describe('formatCount', () => {
  it('adds thousands separators to integers', () => {
    expect(formatCount(12345)).toBe('12,345');
    expect(formatCount(1073.6)).toBe('1,074');
  });

  it('keeps one decimal for dec1 and pct1', () => {
    expect(formatCount(4.25, 'dec1')).toBe('4.3');
    expect(formatCount(57.4, 'pct1')).toBe('57.4%');
    expect(formatCount(1234.5, 'pct1')).toBe('1,234.5%');
  });
});
