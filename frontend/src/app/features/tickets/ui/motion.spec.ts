import { easeOut, lerpSeries } from './motion';
import { labelSpacing } from './chart-math';
import { rampCap, stepOf } from './heatmap-model';

describe('motion helpers', () => {
  it('eases out from 0 to 1', () => {
    expect(easeOut(0)).toBe(0);
    expect(easeOut(1)).toBe(1);
    expect(easeOut(0.5)).toBeGreaterThan(0.5);
  });

  it('interpolates element-wise and jumps when the length changes', () => {
    expect(lerpSeries([0, 10], [10, 20], 0.5)).toEqual([5, 15]);
    expect(lerpSeries([0], [10, 20], 0.5)).toEqual([10, 20]);
  });
});

describe('chart spacing and heatmap ramp', () => {
  it('spaces x labels by the widest label', () => {
    expect(labelSpacing(['Mon 6'], 12, 60)).toBe(60);
    expect(labelSpacing(['Oct 2025'], 12, 60)).toBeCloseTo(8 * 12 * 0.6 + 18, 5);
  });

  it('caps the ramp at the 95th percentile once there are enough busy cells', () => {
    expect(rampCap([0, 3, 100])).toBe(100);
    const many = [...Array.from({ length: 39 }, (_, i) => i + 1), 1000];
    expect(rampCap(many)).toBe(38);
    expect(stepOf(1000, 38)).toBe(5);
    expect(stepOf(0, 38)).toBe(0);
    expect(stepOf(1, 38)).toBe(1);
  });
});
