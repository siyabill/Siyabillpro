import { describe, it, expect } from 'vitest';
import { computeNiceScale, formatCompactInr, formatInrExact } from '../src/utils/chartMath';

describe('Chart Scale & Formatting Math', () => {
  it('computes clean rounded Y-axis ceiling and ticks', () => {
    const s1 = computeNiceScale(740, 4);
    expect(s1.max).toBe(800);
    expect(s1.ticks).toEqual([0, 200, 400, 600, 800]);

    const s2 = computeNiceScale(0, 4);
    expect(s2.max).toBeGreaterThan(0);
    expect(s2.ticks[0]).toBe(0);
  });

  it('formats compact Indian currency labels accurately', () => {
    expect(formatCompactInr(90)).toBe('₹90');
    expect(formatCompactInr(1500)).toBe('₹1.5k');
    expect(formatCompactInr(2000)).toBe('₹2k');
    expect(formatCompactInr(250000)).toBe('₹2.5L');
    expect(formatCompactInr(10000000)).toBe('₹1Cr');
  });

  it('formats exact INR values with grouping and 2 decimals', () => {
    expect(formatInrExact(1234.5)).toBe('₹1,234.50');
  });
});
