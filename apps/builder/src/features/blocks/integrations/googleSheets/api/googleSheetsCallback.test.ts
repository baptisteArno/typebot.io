import type { NextApiRequest, NextApiResponse } from "next";
import { expect, it, vi } from "vitest";
import callback from "@/pages/api/credentials/google-sheets/callback";
import { googleSheetsScopes } from "@/pages/api/credentials/google-sheets/consent-url";

const { loadResources, transact, exchange } = vi.hoisted(() => ({
  loadResources: vi.fn(),
  transact: vi.fn(),
  exchange: vi.fn(),
}));
vi.mock("./getAuthorizedGoogleSheetsOAuthResources", () => ({
  getAuthorizedGoogleSheetsOAuthResources: loadResources,
}));
vi.mock("./googleSheetsOAuthState", () => ({
  googleSheetsOAuthStateCookieName: "nonce",
  clearGoogleSheetsOAuthStateCookie: () => "",
  parseGoogleSheetsOAuthState: () => ({
    nonce: "browser",
    userId: "owner",
    workspaceId: "workspace",
    typebotId: "bot",
    blockId: "block",
    redirectPath: "/typebots",
  }),
}));
vi.mock("@/features/auth/helpers/getAuthenticatedUser", () => ({
  getAuthenticatedUser: async () => ({ id: "owner" }),
}));
vi.mock("@typebot.io/env", () => ({
  env: { NEXTAUTH_URL: "https://builder.example.test" },
}));
vi.mock("@typebot.io/prisma", () => ({ default: { $transaction: transact } }));
vi.mock("@typebot.io/groups/helpers/parseGroups", () => ({
  parseGroups: vi.fn(),
}));
vi.mock("google-auth-library", () => ({
  OAuth2Client: class {
    getToken = exchange;
    setCredentials() {}
    async getTokenInfo() {
      return { email: "owner@example.test", scopes: googleSheetsScopes };
    }
  },
}));

it("keeps a newer Sheets account selection made during the OAuth exchange", async () => {
  const bot = { updatedAt: new Date(1) };
  loadResources.mockImplementation(async () => ({ typebot: { ...bot } }));
  exchange.mockImplementation(async () => {
    bot.updatedAt = new Date(2);
    return { tokens: { access_token: "test", refresh_token: "test" } };
  });
  const req = {
    method: "GET",
    query: { state: "signed", code: "test" },
    cookies: { nonce: "browser" },
  } as unknown as NextApiRequest;
  const res = {
    setHeader: vi.fn(),
    status: vi.fn().mockReturnThis(),
    json: vi.fn(),
  } as unknown as NextApiResponse;
  await callback(req, res);
  expect(res.status).toHaveBeenCalledWith(409);
  expect(transact).not.toHaveBeenCalled();
});
