/** Below this width (px) the floating button drops its label and becomes a round "+". */
export const FLOATING_COMPACT_WIDTH = 340;

export function floatingCompact(screenWidth: number): boolean {
  return screenWidth < FLOATING_COMPACT_WIDTH;
}

/** The floating "New" button shows once the list has items: an empty list has its own button. */
export function showFloatingAdd(count: number): boolean {
  return count > 0;
}
