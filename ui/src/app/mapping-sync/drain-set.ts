import type { HandedOver, SourceSession } from './source-session';

/** Closed sessions that still hold an unsent edit or an unanswered import for their own source. */
export const createDrainSet = () => {
  const sessions = new Set<SourceSession>();

  /** There is at most one per source, as opening it takes over the one before. */
  const takeOver = (source: string): HandedOver | null => {
    const old = [...sessions].find((s) => s.source() === source);
    if (old === undefined) return null;
    sessions.delete(old);
    return old.handOver();
  };

  const abandonAll = (): boolean => {
    const dropped = [...sessions].map((s) => s.abandon());
    sessions.clear();
    return dropped.includes(true);
  };

  const abandonReplaced = (sources: readonly string[]): boolean => {
    const replaced = [...sessions].filter((s) => sources.includes(s.source()));
    replaced.forEach((s) => sessions.delete(s));
    return replaced.map((s) => s.abandonReplaced()).includes(true);
  };

  return {
    add: (s: SourceSession): void => void sessions.add(s),
    remove: (s: SourceSession): void => void sessions.delete(s),
    sources: (): string[] => [...sessions].map((s) => s.source()),
    holdingEdit: (): string[] => [...sessions].filter((s) => s.holdsEdit()).map((s) => s.source()),
    each: (fn: (s: SourceSession) => void): void => sessions.forEach(fn),
    takeOver,
    abandonAll,
    abandonReplaced,
  };
};
