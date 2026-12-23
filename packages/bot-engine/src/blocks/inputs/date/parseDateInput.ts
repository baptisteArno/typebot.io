import type { DateInputBlock } from "@typebot.io/blocks-inputs/date/schema";
import type { SessionStore } from "@typebot.io/runtime-session-store";
import { deepParseVariables } from "@typebot.io/variables/deepParseVariables";
import { parseVariables } from "@typebot.io/variables/parseVariables";
import type { Variable } from "@typebot.io/variables/schemas";
import { getPrefilledInputValue } from "../../../getPrefilledValue";
import { formatDateForBrowserInput } from "./formatDateForBrowserInput";
import { parseDateText } from "./parseDateText";

export const parseDateInput = (
  block: DateInputBlock,
  {
    sessionStore,
    variables,
  }: { sessionStore: SessionStore; variables: Variable[] },
) => {
  if (!block.options)
    return deepParseVariables(block, { variables, sessionStore });
  return {
    ...block,
    options: {
      ...deepParseVariables(block.options, { variables, sessionStore }),
      min: parseDateLimit(block.options.min, {
        hasTime: block.options.hasTime,
        format: block.options.format,
        timeIfMissing: "00:00",
        variables,
        sessionStore,
      }),
      max: parseDateLimit(block.options.max, {
        hasTime: block.options.hasTime,
        format: block.options.format,
        timeIfMissing: "23:59",
        variables,
        sessionStore,
      }),
    },
    prefilledValue: getPrefilledInputValue(variables)(block),
  };
};

const parseDateLimit = (
  limit:
    | NonNullable<DateInputBlock["options"]>["min"]
    | NonNullable<DateInputBlock["options"]>["max"],
  {
    hasTime,
    format,
    timeIfMissing,
    variables,
    sessionStore,
  }: {
    hasTime: NonNullable<DateInputBlock["options"]>["hasTime"];
    format: NonNullable<DateInputBlock["options"]>["format"];
    timeIfMissing: string;
    variables: Variable[];
    sessionStore: SessionStore;
  },
) => {
  if (!limit) return;
  const parsedLimit = parseVariables(limit, { variables, sessionStore });
  // Matched before any date parsing to keep the wall clock of values with a UTC offset.
  const isoMatch = parsedLimit.match(
    /(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2}))?/,
  );
  if (isoMatch) {
    const [, date, time = timeIfMissing] = isoMatch;
    const dateTime = `${date}T${time}`;
    if (!isExistingDateTime(dateTime)) return;
    return hasTime ? dateTime : date;
  }
  const parsedDate = parseDateText(parsedLimit, {
    // Date answers are day first by default.
    isDayFirst: !format?.startsWith("MM"),
  });
  if (!parsedDate) return;
  if (hasTime && !parsedDate.isStartTimeSpecified)
    return `${formatDateForBrowserInput(parsedDate.start, { hasTime: false })}T${timeIfMissing}`;
  return formatDateForBrowserInput(parsedDate.start, { hasTime });
};

const isExistingDateTime = (dateTime: string) => {
  const date = new Date(`${dateTime}Z`);
  return (
    !Number.isNaN(date.valueOf()) &&
    formatDateForBrowserInput(date, { hasTime: true }) === dateTime
  );
};
