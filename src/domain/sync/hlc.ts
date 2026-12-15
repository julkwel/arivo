/**
 * Hybrid logical clock of a phone: "<ms since epoch, 13 digits>-<counter, 4 digits>-<node>".
 * Clocks compare as strings. Same rule as the v12 triggers (src/db/schema.ts), which tick it in SQL.
 */
export type Hlc = string;

/** The clock of a phone that has seen nothing yet (sync_state default). */
export const HLC_ZERO = '0000000000000-0000-';

const FORMAT = /^(\d{13})-(\d{4})-([0-9a-z]*)$/;

export interface HlcParts {
  ms: number;
  counter: number;
  node: string;
}

export function parseHlc(hlc: Hlc): HlcParts | null {
  const m = FORMAT.exec(hlc);
  return m ? { ms: Number(m[1]), counter: Number(m[2]), node: m[3] } : null;
}

export const isHlc = (v: unknown): v is Hlc => typeof v === 'string' && FORMAT.test(v);

export function formatHlc({ ms, counter, node }: HlcParts): Hlc {
  return `${String(ms).padStart(13, '0')}-${String(counter).padStart(4, '0')}-${node}`;
}

/** Clock of a local change: the wall clock if ahead of the last clock seen, else the last one plus one. */
export function tick(last: Hlc, nowMs: number, node: string): Hlc {
  const p = parseHlc(last) ?? { ms: 0, counter: 0, node };
  const now = Math.floor(nowMs);
  if (now > p.ms) return formatHlc({ ms: now, counter: 0, node });
  if (p.counter >= 9999) return formatHlc({ ms: p.ms + 1, counter: 0, node });
  return formatHlc({ ms: p.ms, counter: p.counter + 1, node });
}

/** Clock after seeing a remote one: the next local change will come after it. */
export const receive = (last: Hlc, remote: Hlc): Hlc => (remote > last ? remote : last);

export const maxHlc = (a: Hlc, b: Hlc): Hlc => (a > b ? a : b);
