import { describe, expect, it } from 'vitest';
import { FAB_ACTIONS, FAB_BUBBLE, FAB_LABEL_WIDTH, arcPositions, arcRadius, fabHref } from '../fabArc';

const distance = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);

describe('"+" menu arc', () => {
  it('puts one bubble on the left, two on top and one on the right', () => {
    const [left, topLeft, topRight, right] = arcPositions(4, 112);
    expect(left.x).toBeLessThan(-100);
    expect(right.x).toBeGreaterThan(100);
    // Side bubbles stay a little above the "+", the top two clearly above.
    for (const p of [left, right]) expect(p.y).toBeLessThan(-10);
    for (const p of [topLeft, topRight]) expect(p.y).toBeLessThan(-90);
    expect(topLeft.x).toBeLessThan(0);
    expect(topRight.x).toBeGreaterThan(0);
  });

  it('is symmetric and every bubble sits on the circle', () => {
    const points = arcPositions(4, 112);
    for (const p of points) expect(Math.hypot(p.x, p.y)).toBeCloseTo(112, 6);
    for (let i = 0; i < 2; i++) {
      expect(points[i].x).toBeCloseTo(-points[3 - i].x, 6);
      expect(points[i].y).toBeCloseTo(points[3 - i].y, 6);
    }
  });

  it('spaces neighbours evenly and wide enough for a bubble and its label', () => {
    for (const width of [320, 360, 412, 1024]) {
      const points = arcPositions(4, arcRadius(width));
      const gaps = points.slice(1).map((p, i) => distance(p, points[i]));
      for (const g of gaps) {
        expect(g).toBeCloseTo(gaps[0], 6);
        expect(g, `width ${width}`).toBeGreaterThan(FAB_LABEL_WIDTH);
      }
    }
  });

  it('keeps every label on screen on narrow phones', () => {
    for (const width of [280, 320, 360, 412]) {
      const r = arcRadius(width);
      for (const p of arcPositions(4, r)) {
        expect(width / 2 + p.x - FAB_LABEL_WIDTH / 2).toBeGreaterThanOrEqual(0);
        expect(width / 2 + p.x + FAB_LABEL_WIDTH / 2).toBeLessThanOrEqual(width);
      }
    }
    expect(arcRadius(1024)).toBe(112);
    expect(arcRadius(320)).toBe(112);
    expect(arcRadius(280)).toBeLessThan(112);
    expect(arcRadius(100)).toBe(FAB_BUBBLE);
  });

  it('places a single bubble straight above', () => {
    expect(arcPositions(1, 100)[0]).toEqual({ x: expect.closeTo(0, 6), y: expect.closeTo(-100, 6) });
  });
});

describe('"+" menu entries', () => {
  it('lists expense, income, transfer, recurring in that order', () => {
    expect(FAB_ACTIONS).toEqual(['expense', 'income', 'transfer', 'recurring']);
  });

  it('opens the new-operation screen on the matching tab, or the recurring screen', () => {
    expect(fabHref('expense')).toEqual({ pathname: '/transaction', params: { type: 'expense' } });
    expect(fabHref('income')).toEqual({ pathname: '/transaction', params: { type: 'income' } });
    expect(fabHref('transfer')).toEqual({ pathname: '/transaction', params: { type: 'transfer' } });
    expect(fabHref('recurring')).toBe('/recurring');
  });
});
