import { defaultDateInputOptions } from "@typebot.io/blocks-inputs/date/constants";
import type { DateInputBlock } from "@typebot.io/blocks-inputs/date/schema";
import { format } from "date-fns";
import type { ParsedReply } from "../../../types";
import { formatDateForBrowserInput } from "./formatDateForBrowserInput";
import { parseDateText } from "./parseDateText";

const formatOptions = {
  useAdditionalDayOfYearTokens: true,
  useAdditionalWeekYearTokens: true,
};

/** `block` must come from `parseDateInput`, which normalizes its limits. */
export const parseDateReply = (
  reply: string,
  block: DateInputBlock,
): ParsedReply => {
  const parsedDate = parseDateText(reply, {
    isDayFirst: (
      block.options?.format || defaultDateInputOptions.format
    ).startsWith("dd"),
  });
  if (!parsedDate) return { status: "fail" };
  const formatString =
    block.options?.format ||
    (block.options?.hasTime
      ? defaultDateInputOptions.formatWithTime
      : defaultDateInputOptions.format);

  const startDate = formatUtcDate(parsedDate.start, formatString);
  const endDate = parsedDate.end
    ? formatUtcDate(parsedDate.end, formatString)
    : undefined;

  if (block.options?.isRange && !endDate) return { status: "fail" };

  if (
    isOutsideLimits(parsedDate.start, block.options) ||
    (parsedDate.end && isOutsideLimits(parsedDate.end, block.options))
  )
    return { status: "fail" };

  const separator =
    block.options?.labels?.separator ??
    defaultDateInputOptions.labels.separator;

  return {
    status: "success",
    content: block.options?.isRange
      ? `${startDate} ${separator} ${endDate}`
      : startDate,
  };
};

// date-fns formats in the server timezone.
const formatUtcDate = (date: Date, formatString: string) =>
  format(
    new Date(
      date.getUTCFullYear(),
      date.getUTCMonth(),
      date.getUTCDate(),
      date.getUTCHours(),
      date.getUTCMinutes(),
      date.getUTCSeconds(),
    ),
    formatString,
    formatOptions,
  );

const isOutsideLimits = (date: Date, options: DateInputBlock["options"]) => {
  const comparableDate = formatDateForBrowserInput(date, {
    hasTime: options?.hasTime,
  });
  return Boolean(
    (options?.min && comparableDate < options.min) ||
      (options?.max && comparableDate > options.max),
  );
};
