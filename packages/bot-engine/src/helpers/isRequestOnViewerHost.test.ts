import { describe, expect, it } from "bun:test";
import { isRequestOnViewerHost } from "./isRequestOnViewerHost";

const viewerUrls = ["https://typebot.co", "https://viewer.typebot.io"];

describe("isRequestOnViewerHost", () => {
  it("matches a viewer host, with or without port", () => {
    expect(isRequestOnViewerHost({ host: "typebot.co", viewerUrls })).toBe(
      true,
    );
    expect(
      isRequestOnViewerHost({ host: "viewer.typebot.io:443", viewerUrls }),
    ).toBe(true);
  });

  it("matches when only the forwarded host is a viewer host, like the page route", () => {
    expect(
      isRequestOnViewerHost({
        host: "internal-load-balancer",
        forwardedHost: "typebot.co",
        viewerUrls,
      }),
    ).toBe(true);
  });

  it("does not match a custom domain", () => {
    expect(
      isRequestOnViewerHost({
        host: "bots.example.com",
        forwardedHost: "bots.example.com",
        viewerUrls,
      }),
    ).toBe(false);
  });

  it("ignores malformed viewer URLs", () => {
    expect(
      isRequestOnViewerHost({ host: "typebot.co", viewerUrls: ["typebot.co"] }),
    ).toBe(false);
  });
});
