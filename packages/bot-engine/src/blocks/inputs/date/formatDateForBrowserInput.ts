/** Expects a UTC date. The result sorts chronologically. */
export const formatDateForBrowserInput = (
  date: Date,
  { hasTime }: { hasTime: boolean | undefined },
) => date.toISOString().slice(0, hasTime ? 16 : 10);
