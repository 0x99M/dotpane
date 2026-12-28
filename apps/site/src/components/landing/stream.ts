// The "Live requests" example pane's data (docs/design/site/PaneStream.dc.html): a seeded
// random walk, so the server render and the first client frame draw the same line.

export const POINTS = 40;
const W = 400;
const H = 110;

export interface Walk {
  seed: number;
  pts: number[];
}

/** The next value of the walk; mutates `walk.seed`. */
export function nextValue(walk: Walk, prev: number): number {
  walk.seed = (walk.seed * 1103515245 + 12345) % 2147483648;
  const step = (walk.seed / 2147483648 - 0.5) * 26;
  return Math.max(12, Math.min(96, prev + step + (55 - prev) * 0.08));
}

export function startWalk(): Walk {
  const walk: Walk = { seed: 17, pts: [50] };
  for (let i = 1; i < POINTS; i++) walk.pts.push(nextValue(walk, walk.pts[i - 1] ?? 50));
  return walk;
}

/** Drop the oldest point and add one. */
export function advance(walk: Walk): void {
  const last = walk.pts[walk.pts.length - 1] ?? 50;
  walk.pts = [...walk.pts.slice(1), nextValue(walk, last)];
}

export interface Frame {
  line: string;
  area: string;
  current: number;
  peak: number;
}

export function frame(pts: readonly number[]): Frame {
  const line =
    'M' +
    pts.map((v, i) => `${((i * W) / (POINTS - 1)).toFixed(1)} ${(H - v).toFixed(1)}`).join(' L');
  return {
    line,
    area: `${line} L${W} ${H} L0 ${H} Z`,
    current: Math.round((pts[pts.length - 1] ?? 0) * 4.2),
    peak: Math.round(Math.max(...pts) * 4.2),
  };
}
