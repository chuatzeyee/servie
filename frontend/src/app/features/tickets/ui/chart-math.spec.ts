import { GAP, barHeight, columnPath, fmt1, fmtInt, mean, niceMax, stack, thin, ticks } from './chart-math';

describe('chart-math', () => {
  it('scales bar heights exactly in proportion', () => {
    expect(barHeight(275, 550, 200)).toBeCloseTo(100, 5);
    expect(barHeight(415, 550, 200)).toBeCloseTo(150.909, 2);
    expect(barHeight(0, 550, 200)).toBe(0);
    expect(barHeight(1, 10000, 200)).toBe(2);
  });
  it('rounds the axis maximum up to a nice number', () => {
    expect(niceMax(550)).toBe(600);
    expect(niceMax(93)).toBe(100);
    expect(niceMax(0)).toBe(1);
  });
  it('produces evenly spaced ticks', () => {
    expect(ticks(600)).toEqual([0, 150, 300, 450, 600]);
  });
  it('thins labels to at most maxLabels', () => {
    expect(thin(Array(24).fill('x'), 12).filter(Boolean).length).toBeLessThanOrEqual(12);
  });
});

describe('chart-math helpers', () => {
  it('keeps small axes on whole-number ticks', () => {
    expect(niceMax(3)).toBe(3);
    expect(ticks(3)).toEqual([0, 1, 2, 3]);
    expect(ticks(6)).toEqual([0, 2, 4, 6]);
    expect(ticks(1)).toEqual([0, 1]);
  });
  it('stacks segments with a surface gap while keeping the outer extent exact', () => {
    const segs = stack([18, 3], 100, 200);
    expect(segs.length).toBe(2);
    expect(segs[0].bottom).toBe(200);
    expect(segs[1].top).toBeCloseTo(100, 6);
    expect(segs[0].top - segs[1].bottom).toBeCloseTo(GAP, 6);
  });
  it('collapses to one segment when the column is too short to split', () => {
    expect(stack([5, 1], 2, 50)).toEqual([{ index: 0, top: 48, bottom: 50 }]);
    expect(stack([0, 0], 0, 50)).toEqual([]);
  });
  it('draws columns with a rounded data end and a square baseline', () => {
    expect(columnPath(10, 20, 50, 100)).toBe('M10,100V54A4,4 0 0 1 14,50H26A4,4 0 0 1 30,54V100Z');
    expect(columnPath(10, 20, 50, 100, false)).toBe('M10,100V50H30V100Z');
    expect(columnPath(10, 20, 100, 100)).toBe('');
  });
  it('formats counts with thousands separators', () => {
    expect(fmtInt(12345)).toBe('12,345');
    expect(fmt1(12.345)).toBe('12.3');
    expect(mean([])).toBe(0);
  });
});
