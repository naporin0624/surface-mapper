import { describe, expect, it } from 'vitest';
import { arrivalOf, arrive, missArrivals, NO_ARRIVALS } from './arrivals';

describe('arrivals', () => {
  it('changes only for the name that came', () => {
    const next = arrive(NO_ARRIVALS, 'Map');
    expect(arrivalOf(next, 'Map')).not.toBe(arrivalOf(NO_ARRIVALS, 'Map'));
    expect(arrivalOf(next, 'Wall')).toBe(arrivalOf(NO_ARRIVALS, 'Wall'));
  });

  it('never returns to an earlier value', () => {
    const states = [NO_ARRIVALS];
    for (const step of [(a: typeof NO_ARRIVALS) => arrive(a, 'Map'), missArrivals, (a: typeof NO_ARRIVALS) => arrive(a, 'Map'), missArrivals]) {
      states.splice(states.length, 0, step(states.at(-1) ?? NO_ARRIVALS));
    }
    expect(new Set(states.map((a) => arrivalOf(a, 'Map'))).size).toBe(states.length);
  });
});
