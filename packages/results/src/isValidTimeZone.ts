import { zonedTimeToUtc } from "date-fns-tz";

// Checks with the library the time filters use, so a zone it can't parse
// never reaches a database query as an invalid date.
export const isValidTimeZone = (timeZone: string) =>
  !Number.isNaN(zonedTimeToUtc(new Date(), timeZone).getTime());
