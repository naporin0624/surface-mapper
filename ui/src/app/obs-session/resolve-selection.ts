type SelectionInput = {
  /** The selection made in the same scene collection, if any. */
  current: string | null;
  remembered: string | null;
  names: readonly string[];
};

export const resolveSelection = ({ current, remembered, names }: SelectionInput): string | null => {
  const listed = [current, remembered].find((name) => name !== null && names.includes(name));
  if (listed !== undefined) return listed;
  return names.length === 1 ? (names[0] ?? null) : null;
};
