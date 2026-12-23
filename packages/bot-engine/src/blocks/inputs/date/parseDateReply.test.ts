import { afterEach, describe, expect, it } from "bun:test";
import { InputBlockType } from "@typebot.io/blocks-inputs/constants";
import type { DateInputBlock } from "@typebot.io/blocks-inputs/date/schema";
import { SessionStore } from "@typebot.io/runtime-session-store";
import { validateAndParseInputMessage } from "../../../validateAndParseInputMessage";
import { parseDateInput } from "./parseDateInput";
import { parseDateReply } from "./parseDateReply";

const createBlock = (options?: DateInputBlock["options"]): DateInputBlock => ({
  id: "block1",
  type: InputBlockType.DATE,
  options,
});

describe("parseDateReply", () => {
  it("joins the start and end date with 'to' by default", () => {
    expect(
      parseDateReply(
        "from 01/01/2024 to 05/01/2024",
        createBlock({ isRange: true }),
      ),
    ).toEqual({
      status: "success",
      content: "01/01/2024 to 05/01/2024",
    });
  });

  it("joins the start and end date with a custom separator label", () => {
    expect(
      parseDateReply(
        "from 01/01/2024 to 05/01/2024",
        createBlock({ isRange: true, labels: { separator: "tot" } }),
      ),
    ).toEqual({
      status: "success",
      content: "01/01/2024 tot 05/01/2024",
    });
  });

  it("does not use the separator when isRange is false", () => {
    expect(
      parseDateReply(
        "01/01/2024",
        createBlock({ labels: { separator: "tot" } }),
      ),
    ).toEqual({
      status: "success",
      content: "01/01/2024",
    });
  });

  it("resolves a separator variable before formatting the reply", () => {
    expect(
      validateAndParseInputMessage(
        { type: "text", text: "from 01/01/2024 to 05/01/2024" },
        {
          block: createBlock({
            isRange: true,
            labels: { separator: "{{Date separator}}" },
          }),
          variables: [
            {
              id: "date-separator",
              name: "Date separator",
              value: "tot",
            },
          ],
          sessionStore: new SessionStore(),
        },
      ),
    ).toEqual({
      status: "success",
      content: "01/01/2024 tot 05/01/2024",
    });
  });
});

const reply = (
  text: string,
  options: DateInputBlock["options"],
  minDate?: string,
) =>
  validateAndParseInputMessage(
    { type: "text", text },
    {
      block: createBlock(options),
      variables: [{ id: "min-date", name: "minDate", value: minDate }],
      sessionStore: new SessionStore(),
    },
  );

describe("date limits", () => {
  const initialTimezone = process.env.TZ;

  afterEach(() => {
    if (initialTimezone === undefined) delete process.env.TZ;
    else process.env.TZ = initialTimezone;
  });

  for (const timezone of ["UTC", "Pacific/Auckland", "America/New_York"]) {
    it(`accepts the limits and refuses the days around them on a ${timezone} server`, () => {
      process.env.TZ = timezone;
      const options = { min: "2024-01-05", max: "2024-01-10" };
      expect(reply("2024-01-04", options).status).toBe("fail");
      expect(reply("2024-01-05", options)).toEqual({
        status: "success",
        content: "05/01/2024",
      });
      expect(reply("2024-01-10", options)).toEqual({
        status: "success",
        content: "10/01/2024",
      });
      expect(reply("2024-01-11", options).status).toBe("fail");
    });

    it(`compares the time as typed on a ${timezone} server`, () => {
      process.env.TZ = timezone;
      const options = {
        hasTime: true,
        min: "2024-01-10T10:00",
        max: "2024-01-10T18:00",
      };
      expect(reply("2024-01-10T09:59", options).status).toBe("fail");
      expect(reply("10 January 2024 10:00", options)).toEqual({
        status: "success",
        content: "10/01/2024 10:00",
      });
      expect(reply("2024-01-10T18:00", options).status).toBe("success");
      expect(reply("10 January 2024 18:01", options).status).toBe("fail");
    });
  }

  it("covers the whole day when the limit of a datetime input has no time", () => {
    const options = { hasTime: true, min: "2024-01-10", max: "2024-01-10" };
    expect(reply("2024-01-09T23:59", options).status).toBe("fail");
    expect(reply("2024-01-10T00:00", options).status).toBe("success");
    expect(reply("2024-01-10T23:59", options).status).toBe("success");
    expect(reply("2024-01-11T00:00", options).status).toBe("fail");
    expect(
      parseDateInput(createBlock(options), {
        variables: [],
        sessionStore: new SessionStore(),
      }).options,
    ).toMatchObject({ min: "2024-01-10T00:00", max: "2024-01-10T23:59" });
  });

  it("reads a limit from a Set variable date or a previous Date answer", () => {
    const options = { min: "{{minDate}}" };
    for (const minDate of ["2024-01-10T00:30:00+02:00", "10/01/2024"]) {
      expect(reply("2024-01-09", options, minDate).status).toBe("fail");
      expect(reply("2024-01-10", options, minDate).status).toBe("success");
    }
  });

  it("reads a previous day first answer whatever the format of the block", () => {
    const options = { format: "yyyy-MM-dd", max: "{{minDate}}" };
    expect(reply("2024-01-10", options, "10/01/2024").status).toBe("success");
    expect(reply("2024-01-11", options, "10/01/2024").status).toBe("fail");
  });

  it("keeps the typed time when the server changes to daylight saving time", () => {
    process.env.TZ = "America/New_York";
    expect(
      reply("2024-03-10T03:30", { hasTime: true, max: "2024-03-10T03:30" }),
    ).toEqual({ status: "success", content: "10/03/2024 03:30" });
  });

  it("ignores a limit that is not a date", () => {
    for (const max of ["2024-00-00", "2024-02-31", "2024-01-10T09:60", "soon"])
      expect(reply("2024-05-05", { max }).status).toBe("success");
  });

  it("ignores a limit whose variable is empty", () => {
    expect(reply("2024-01-09", { min: "{{minDate}}" }).status).toBe("success");
  });

  it("checks both ends of a range", () => {
    const options = { isRange: true, min: "2024-01-05", max: "2024-01-10" };
    expect(reply("2024-01-05 to 2024-01-10", options).status).toBe("success");
    expect(reply("2024-01-04 to 2024-01-08", options).status).toBe("fail");
    expect(reply("2024-01-06 to 2024-01-11", options).status).toBe("fail");
  });
});
