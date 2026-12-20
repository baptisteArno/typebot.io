import { describe, expect, it } from "vitest";
import { getSmtpErrorMessage, getSmtpLogDetails } from "./getSmtpLogDetails";

describe("SMTP logs", () => {
  it("only keeps connection metadata and leaves the original transport intact", () => {
    const connection = { host: "smtp.example.org", port: 587, secure: false };
    const transport = {
      ...connection,
      auth: { user: "fixture-user", pass: "fixture-password" },
      authMethod: "PLAIN",
    };
    expect(getSmtpLogDetails(transport)).toEqual(connection);
    expect(transport.auth.pass).toBe("fixture-password");
  });

  it("keeps the status code without exposing the server reply or nested credentials", () => {
    const error = Object.assign(new Error("fixture-password"), {
      responseCode: 535,
      response: "fixture-user",
      config: { auth: { pass: "fixture-password" } },
    });
    expect(getSmtpErrorMessage(error)).toBe("Email not sent (SMTP 535)");
  });

  it("does not stringify unknown errors or untrusted codes", () => {
    for (const error of [
      "fixture-password",
      null,
      new Error("fixture-password"),
      { responseCode: "535 fixture-password" },
      { responseCode: 535.1 },
      { responseCode: 200 },
      { responseCode: 600 },
    ])
      expect(getSmtpErrorMessage(error)).toBe("Email not sent");
  });
});
