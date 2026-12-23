import { describe, expect, it } from "bun:test";
import { toVercelDomainPathSegment } from "./toVercelDomainPathSegment";

const buildVerifyUrl = (domainName: string) =>
  new URL(
    `https://api.vercel.com/v9/projects/viewer/domains/${toVercelDomainPathSegment(domainName)}/verify?teamId=team-id`,
  );

describe("toVercelDomainPathSegment", () => {
  it.each([
    "bots.example.com",
    "my--bots.example.com",
    "xn--bcher-kva.example",
    "my_bots.example.com",
  ])("keeps %s unchanged", (domainName) => {
    expect(toVercelDomainPathSegment(domainName)).toBe(domainName);
  });

  it("lowercases the domain name", () => {
    expect(toVercelDomainPathSegment("Bots.Example.com")).toBe(
      "bots.example.com",
    );
  });

  it.each([
    "a/b",
    "a\\b",
    "a?b=c",
    "a#b",
    "a%2fb",
  ])("keeps reserved characters of %j in a single segment", (domainName) => {
    const url = buildVerifyUrl(domainName);
    const segments = url.pathname.split("/");

    expect(segments).toHaveLength(7);
    expect(decodeURIComponent(segments[5])).toBe(domainName);
    expect(segments[6]).toBe("verify");
    expect(url.search).toBe("?teamId=team-id");
    expect(url.hash).toBe("");
  });

  it.each(["", ".", ".."])("rejects %j", (domainName) => {
    expect(() => toVercelDomainPathSegment(domainName)).toThrow(
      "This custom domain has an invalid name",
    );
  });
});
