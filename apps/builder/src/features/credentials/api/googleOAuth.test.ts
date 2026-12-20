import { parseOAuthClient } from "@typebot.io/credentials/parseOAuthClient";
import { describe, expect, it } from "vitest";

const platform = { id: "platform", secret: "retired" };
const customClient = { id: "custom", secret: "private" };

describe("Google OAuth client rotation", () => {
  for (const key of ["client", "customClient"]) {
    it(`ignores the platform secret previously saved in ${key}`, () => {
      expect(parseOAuthClient({ [key]: platform }, platform.id)).toEqual({
        customClient: undefined,
      });
    });

    it(`preserves the custom app saved in ${key} with or without a default`, () => {
      for (const defaultId of [platform.id, undefined]) {
        expect(parseOAuthClient({ [key]: customClient }, defaultId)).toEqual({
          customClient,
        });
      }
    });
  }

  it("uses the current platform client when only tokens were saved", () => {
    expect(parseOAuthClient({ accessToken: "token" }, platform.id)).toEqual({
      customClient: undefined,
    });
  });
  it("refuses conflicting apps instead of defaulting to either one", () => {
    expect(
      parseOAuthClient({ client: platform, customClient }, platform.id),
    ).toBeUndefined();
    expect(
      parseOAuthClient(
        { client: { ...customClient, secret: "other" }, customClient },
        platform.id,
      ),
    ).toBeUndefined();
  });
  it("rejects incomplete custom apps", () => {
    expect(
      parseOAuthClient({ customClient: { id: "custom" } }, platform.id),
    ).toBeUndefined();
  });
});
