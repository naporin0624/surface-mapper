/** When each name last came to stand for another source, as far as OBS announced it; `missed` when announcements may have been lost. */
export type Arrivals = { missed: number; names: ReadonlyMap<string, number> };

export const NO_ARRIVALS: Arrivals = { missed: 0, names: new Map() };

const nextOf = ({ missed, names }: Arrivals): number => Math.max(missed, ...names.values()) + 1;

export const arrive = (arrivals: Arrivals, name: string): Arrivals => ({ ...arrivals, names: new Map([...arrivals.names, [name, nextOf(arrivals)]]) });

/** Any name may stand for another source now. */
export const missArrivals = (arrivals: Arrivals): Arrivals => ({ missed: nextOf(arrivals), names: new Map() });

/** Stays the same for as long as the name is known to stand for the same source. */
export const arrivalOf = ({ missed, names }: Arrivals, name: string): number => names.get(name) ?? missed;
