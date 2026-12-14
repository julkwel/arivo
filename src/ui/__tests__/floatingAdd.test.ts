import { describe, expect, it } from 'vitest';
import { FLOATING_COMPACT_WIDTH, floatingCompact, showFloatingAdd } from '../floatingAdd';

describe('floating add button', () => {
  it('keeps its label from 340 px and becomes a round "+" below', () => {
    expect(FLOATING_COMPACT_WIDTH).toBe(340);
    expect(floatingCompact(280)).toBe(true);
    expect(floatingCompact(320)).toBe(true);
    expect(floatingCompact(339.5)).toBe(true);
    expect(floatingCompact(340)).toBe(false);
    expect(floatingCompact(412)).toBe(false);
  });

  it('hides while the list is empty, the empty state has its own button', () => {
    expect(showFloatingAdd(0)).toBe(false);
    expect(showFloatingAdd(1)).toBe(true);
    expect(showFloatingAdd(12)).toBe(true);
  });
});
