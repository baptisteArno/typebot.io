import { en as chronoParser } from "chrono-node";

/** Returns the date and time as typed, in UTC, whatever the server timezone. */
export const parseDateText = (
  text: string,
  { isDayFirst }: { isDayFirst: boolean },
) => {
  const parser = isDayFirst ? chronoParser.GB : chronoParser;
  const [parsedDate] = parser.parse(text, { timezone: "UTC" });
  if (!parsedDate) return;
  return {
    start: parsedDate.start.date(),
    end: parsedDate.end?.date(),
    isStartTimeSpecified: parsedDate.start.isCertain("hour"),
  };
};
