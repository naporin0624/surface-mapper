/** Sources whose overlay this dock turned on and still has to turn off, while no session is open for them. */
export const createOverlayClaims = () => {
  const sources = new Set<string>();

  return {
    keep: (source: string): void => void sources.add(source),
    /** True once per claim: the session opened for the source answers for it from then on. */
    take: (source: string): boolean => sources.delete(source),
    forgetAll: (): void => sources.clear(),
    sourceRenamed: (from: string, to: string): void => {
      if (sources.delete(from)) sources.add(to);
    },
  };
};
