import { expect, it } from "vitest";
import { isSameOriginRequest } from "./isSameOriginRequest";

const sameOriginHeaders: HeadersInit[] = [
  { "sec-fetch-site": "same-origin" },
  { "sec-fetch-site": "same-origin", origin: "https://other.example" },
  { origin: "https://builder.example.com" },
  { referer: "https://builder.example.com/typebots" },
];

for (const headers of sameOriginHeaders)
  it(`accepts same-origin evidence ${JSON.stringify(headers)}`, () => {
    expect(
      isSameOriginRequest(new Headers(headers), "https://builder.example.com"),
    ).toBe(true);
  });

const untrustedHeaders: HeadersInit[] = [
  {},
  { "sec-fetch-site": "same-site" },
  { "sec-fetch-site": "cross-site", origin: "https://builder.example.com" },
  { "sec-fetch-site": "none" },
  { origin: "https://bot.example.com" },
  { origin: "null", referer: "https://builder.example.com/" },
  { origin: "https://builder.example.com:8443" },
  { origin: "http://builder.example.com" },
  { referer: "https://builder.example.com.attacker.test/" },
  { referer: "invalid" },
];

for (const headers of untrustedHeaders)
  it(`rejects untrusted or missing origin evidence ${JSON.stringify(headers)}`, () => {
    expect(
      isSameOriginRequest(new Headers(headers), "https://builder.example.com"),
    ).toBe(false);
  });
