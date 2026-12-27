import { describe, expect, it } from 'vitest';
import type { Surface } from '../model/mapping';
import { surf } from './fixtures';
import { quadWarning } from './quad';
import { boundsOf, fitCorners, rectCorners } from './rect';

describe('rect', () => {
  it('rectCorners returns TL, TR, BR, BL', () => {
    expect(rectCorners({ x: 10, y: 20, width: 100, height: 50 })).toEqual([
      [10, 20],
      [110, 20],
      [110, 70],
      [10, 70],
    ]);
  });
  it('boundsOf is the bounding box of the corners', () => {
    const s: Surface = {
      ...surf('a', 0, 0),
      corners: [
        [5, 10],
        [50, 0],
        [60, 40],
        [0, 30],
      ],
    };
    expect(boundsOf(s)).toEqual({ x: 0, y: 0, width: 60, height: 40 });
  });
});

describe('fitCorners', () => {
  const quad = (...corners: Surface['corners']): Surface => ({ ...surf('a', 0, 0), corners });
  const trapezoid = quad([320, 290], [800, 200], [800, 700], [200, 700]);

  it('moves and scales every corner with the bounds', () => {
    expect(fitCorners(trapezoid, { x: 0, y: 0, width: 300, height: 1000 })).toEqual([
      [60, 180],
      [300, 0],
      [300, 1000],
      [0, 1000],
    ]);
  });
  it('leaves the other axis untouched, fractions included', () => {
    const s = quad([0.1, 0.7], [10.3, 0.2], [9.9, 7.7], [0.3, 8.1]);
    const out = fitCorners(s, { ...boundsOf(s), width: 33 });
    expect(out.map((p) => p[1])).toEqual(s.corners.map((p) => p[1]));
  });
  it('keeps a mirrored surface mirrored', () => {
    const s = quad([100, 0], [0, 10], [0, 50], [100, 50]);
    expect(fitCorners(s, { x: 0, y: 0, width: 200, height: 50 })).toEqual([
      [200, 0],
      [0, 10],
      [0, 50],
      [200, 50],
    ]);
  });
  it('moves a flat surface without changing it', () => {
    const s = quad([5, 0], [5, 10], [5, 40], [5, 50]);
    expect(fitCorners(s, { x: 8, y: 0, width: 0, height: 50 })).toEqual([
      [8, 0],
      [8, 10],
      [8, 40],
      [8, 50],
    ]);
  });
  it.each([
    { flat: 'width', from: quad([5, 0], [5, 50], [5, 50], [5, 0]), to: { x: 5, y: 0, width: 80, height: 50 } },
    { flat: 'height', from: quad([0, 5], [0, 5], [80, 5], [80, 5]), to: { x: 0, y: 5, width: 80, height: 50 } },
  ])('opens a surface of zero $flat into a drawable rectangle', ({ from, to }) => {
    const out = fitCorners(from, to);
    expect(out).toEqual(rectCorners(to));
    expect(quadWarning(out)).toBeNull();
  });
});
