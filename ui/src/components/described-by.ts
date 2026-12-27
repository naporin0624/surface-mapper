export const describedBy = (...ids: readonly (string | undefined)[]): string => ids.filter((id) => id !== undefined).join(' ');
