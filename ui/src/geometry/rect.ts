import type { Point, Surface } from '../model/mapping';

export type Bounds = { x: number; y: number; width: number; height: number };

export const boundsOf = (s: Surface): Bounds => {
  const xs = s.corners.map((p) => p[0]);
  const ys = s.corners.map((p) => p[1]);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
};

export const rectCorners = (b: Bounds): Surface['corners'] => {
  const tl: Point = [b.x, b.y];
  const tr: Point = [b.x + b.width, b.y];
  const br: Point = [b.x + b.width, b.y + b.height];
  const bl: Point = [b.x, b.y + b.height];
  return [tl, tr, br, bl];
};

const isOpened = (from: number, to: number): boolean => from === 0 && to !== 0;

const fitAxis =
  (from: number, fromSize: number, to: number, toSize: number) =>
  (v: number): number =>
    fromSize === toSize ? v + (to - from) : to + ((v - from) / fromSize) * toSize;

/** Moves and scales the corners into the bounds; a flat surface that opens up has no shape to keep and becomes the rectangle. */
export const fitCorners = (s: Surface, to: Bounds): Surface['corners'] => {
  const from = boundsOf(s);
  if (isOpened(from.width, to.width) || isOpened(from.height, to.height)) return rectCorners(to);
  const fitX = fitAxis(from.x, from.width, to.x, to.width);
  const fitY = fitAxis(from.y, from.height, to.y, to.height);
  const fit = (p: Point): Point => [fitX(p[0]), fitY(p[1])];
  const [tl, tr, br, bl] = s.corners;
  return [fit(tl), fit(tr), fit(br), fit(bl)];
};
