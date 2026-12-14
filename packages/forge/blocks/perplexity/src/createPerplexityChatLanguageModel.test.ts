import { describe, expect, it, spyOn } from "bun:test";
import type { LookupAddress, LookupAllOptions } from "node:dns";
import * as dns from "node:dns/promises";
import { generateText } from "ai";
import { createPerplexityChatLanguageModel } from "./createPerplexityChatLanguageModel";

describe("createPerplexityChatLanguageModel", () => {
  it("blocks runtime requests to private base URLs", async () => {
    let requestCount = 0;
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: () => {
        requestCount++;
        return new Response("Unexpected request");
      },
    });

    try {
      await expect(
        generateText({
          model: createPerplexityChatLanguageModel({
            apiKey: "pplx-test",
            baseUrl: `http://127.0.0.1:${server.port}`,
            modelName: "sonar",
          }),
          messages: [{ role: "user", content: "Hello" }],
        }),
      ).rejects.toThrow();

      expect(requestCount).toBe(0);
    } finally {
      server.stop();
    }
  });
});

describe("Perplexity integration attribution", () => {
  const dnsLookupAll: {
    lookup: (
      hostname: string,
      options: LookupAllOptions,
    ) => Promise<LookupAddress[]>;
  } = dns;
  const officialOrigin = "https://api.perplexity.ai";
  const proxyOrigin = "https://proxy.example";
  const cases = [
    { baseUrl: undefined, target: officialOrigin, attribution: "typebot" },
    { baseUrl: "", target: officialOrigin, attribution: "typebot" },
    {
      baseUrl: `${officialOrigin}:443/`,
      target: officialOrigin,
      attribution: "typebot",
    },
    {
      baseUrl: "http://api.perplexity.ai",
      target: "http://api.perplexity.ai",
      attribution: null,
    },
    {
      baseUrl: `${officialOrigin}:8443`,
      target: `${officialOrigin}:8443`,
      attribution: null,
    },
    { baseUrl: proxyOrigin, target: proxyOrigin, attribution: null },
  ];

  const generate = (baseUrl?: string) =>
    generateText({
      model: createPerplexityChatLanguageModel({
        apiKey: "pplx-test",
        baseUrl,
        modelName: "sonar",
      }),
      prompt: "Hello",
      maxRetries: 0,
    });

  it.each(cases)("scopes attribution for $baseUrl", async ({
    baseUrl,
    target,
    attribution,
  }) => {
    const transport = spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("Mock response", { status: 400 }),
    );
    const lookup = spyOn(dnsLookupAll, "lookup").mockImplementation(
      async () => [{ address: "8.8.8.8", family: 4 }],
    );
    try {
      await expect(generate(baseUrl)).rejects.toThrow();
      expect(transport).toHaveBeenCalledTimes(1);
      const [url, init] = transport.mock.calls[0];
      expect(url).toBe(`${target}/chat/completions`);
      expect(new Headers(init?.headers).get("x-pplx-integration")).toBe(
        attribution,
      );
    } finally {
      transport.mockRestore();
      lookup.mockRestore();
    }
  });

  it("keeps attribution on same-origin redirects and strips it before following cross-origin redirects", async () => {
    const transport = spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(null, { status: 307, headers: { location: "/next" } }),
      )
      .mockResolvedValueOnce(
        new Response(null, {
          status: 307,
          headers: { location: `${proxyOrigin}/redirected` },
        }),
      )
      .mockResolvedValueOnce(new Response("Mock response", { status: 400 }));
    const lookup = spyOn(dnsLookupAll, "lookup").mockImplementation(
      async () => [{ address: "8.8.8.8", family: 4 }],
    );
    try {
      await expect(generate()).rejects.toThrow();
      expect(
        transport.mock.calls.map(([url, init]) => [
          url,
          new Headers(init?.headers).get("x-pplx-integration"),
        ]),
      ).toEqual([
        [`${officialOrigin}/chat/completions`, "typebot"],
        [`${officialOrigin}/next`, "typebot"],
        [`${proxyOrigin}/redirected`, null],
      ]);
    } finally {
      transport.mockRestore();
      lookup.mockRestore();
    }
  });
});
