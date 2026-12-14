import type { Href } from 'expo-router';
import type { TransactionType } from '../domain/types';

/** Entries of the "+" menu, left to right along the arc. */
export type FabAction = TransactionType | 'recurring';
export const FAB_ACTIONS: readonly FabAction[] = ['expense', 'income', 'transfer', 'recurring'];

export const FAB_BUBBLE = 52;
/** Room for a bubble's label, centred under it. */
export const FAB_LABEL_WIDTH = 88;
const PREFERRED_RADIUS = 112;
// One bubble on the left, two on top, one on the right (degrees, 0 = right, counter-clockwise).
const START_DEG = 168;
const END_DEG = 12;

/** Offset of a bubble's centre from the "+" centre, in pixels; y < 0 is above. */
export interface ArcPoint {
  x: number;
  y: number;
}

/** Arc radius that keeps every label on screen, even on a 320 px wide phone. */
export function arcRadius(screenWidth: number, preferred = PREFERRED_RADIUS): number {
  return Math.max(FAB_BUBBLE, Math.min(preferred, screenWidth / 2 - FAB_LABEL_WIDTH / 2 - 4));
}

/** Evenly spread points on the arc, from startDeg to endDeg. */
export function arcPositions(count: number, radius: number, startDeg = START_DEG, endDeg = END_DEG): ArcPoint[] {
  return Array.from({ length: count }, (_, i) => {
    const deg = count === 1 ? (startDeg + endDeg) / 2 : startDeg + ((endDeg - startDeg) * i) / (count - 1);
    const rad = (deg * Math.PI) / 180;
    // +0 turns -0 into 0, so a point straight above is { x: 0 }.
    return { x: radius * Math.cos(rad) + 0, y: -radius * Math.sin(rad) + 0 };
  });
}

/** Where an entry leads: the new-operation screen on the matching tab, or the recurring screen. */
export function fabHref(action: FabAction): Href {
  return action === 'recurring' ? '/recurring' : { pathname: '/transaction', params: { type: action } };
}
