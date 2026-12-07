import { beforeEach, describe, expect, it, mock } from "bun:test";

const registeredCustomDomains = [
  "bots.example.com",
  "chat.other-company.com",
  "typebot.company.com",
];
const customDomainFindUnique = mock(
  async ({ where }: { where: { name: string } }) =>
    registeredCustomDomains.includes(where.name) ? { name: where.name } : null,
);

mock.module("@typebot.io/env", () => ({
  env: {
    ...process.env,
    NEXT_PUBLIC_VIEWER_URL: ["https://typebot.co", "https://viewer.typebot.io"],
    NEXT_PUBLIC_CHAT_API_URL: "https://chat.typebot.io",
  },
}));

mock.module("@typebot.io/prisma", () => ({
  default: { customDomain: { findUnique: customDomainFindUnique } },
}));

const { isPublicTypebotAllowedOnRequestHost } = await import(
  "./isPublicTypebotAllowedOnRequestHost"
);

describe("isPublicTypebotAllowedOnRequestHost", () => {
  beforeEach(() => {
    customDomainFindUnique.mockClear();
  });

  it("allows any public bot on viewer and chat API hosts", async () => {
    for (const requestHost of [
      { host: "typebot.co" },
      { host: "viewer.typebot.io", forwardedHost: "viewer.typebot.io" },
      { host: "chat.typebot.io" },
    ])
      await expect(
        isPublicTypebotAllowedOnRequestHost({
          requestHost,
          typebotCustomDomain: "chat.other-company.com",
        }),
      ).resolves.toBe(true);
    expect(customDomainFindUnique).not.toHaveBeenCalled();
  });

  it("does not treat a custom domain containing a viewer hostname as a viewer host", async () => {
    await expect(
      isPublicTypebotAllowedOnRequestHost({
        requestHost: {
          host: "typebot.company.com",
          forwardedHost: "typebot.company.com",
        },
        typebotCustomDomain: "chat.other-company.com",
      }),
    ).resolves.toBe(false);
  });

  it("allows a bot on its own custom domain, with or without path", async () => {
    for (const typebotCustomDomain of [
      "bots.example.com",
      "bots.example.com/support",
      "Bots.Example.com/sales",
    ])
      await expect(
        isPublicTypebotAllowedOnRequestHost({
          requestHost: { host: "bots.example.com" },
          typebotCustomDomain,
        }),
      ).resolves.toBe(true);
    expect(customDomainFindUnique).not.toHaveBeenCalled();
  });

  it("rejects a bot from another domain or without custom domain on a registered custom domain", async () => {
    for (const typebotCustomDomain of [
      "chat.other-company.com",
      "bots.example.com.evil.com",
      null,
    ])
      await expect(
        isPublicTypebotAllowedOnRequestHost({
          requestHost: { host: "bots.example.com" },
          typebotCustomDomain,
        }),
      ).resolves.toBe(false);
  });

  it("uses the forwarded host first when neither host is a viewer host, like the page route", async () => {
    await expect(
      isPublicTypebotAllowedOnRequestHost({
        requestHost: {
          host: "internal-load-balancer:3000",
          forwardedHost: "bots.example.com",
        },
        typebotCustomDomain: "bots.example.com/support",
      }),
    ).resolves.toBe(true);
    await expect(
      isPublicTypebotAllowedOnRequestHost({
        requestHost: {
          host: "internal-load-balancer:3000",
          forwardedHost: "bots.example.com",
        },
        typebotCustomDomain: "chat.other-company.com",
      }),
    ).resolves.toBe(false);
    await expect(
      isPublicTypebotAllowedOnRequestHost({
        requestHost: { host: "typebot.co", forwardedHost: "bots.example.com" },
        typebotCustomDomain: "chat.other-company.com",
      }),
    ).resolves.toBe(true);
  });

  it("keeps serving every public bot on hosts that are not registered custom domains", async () => {
    await expect(
      isPublicTypebotAllowedOnRequestHost({
        requestHost: { host: "localhost:3001" },
        typebotCustomDomain: "bots.example.com",
      }),
    ).resolves.toBe(true);
    await expect(
      isPublicTypebotAllowedOnRequestHost({
        requestHost: undefined,
        typebotCustomDomain: "bots.example.com",
      }),
    ).resolves.toBe(true);
  });
});
