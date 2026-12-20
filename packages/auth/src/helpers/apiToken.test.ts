import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import type {} from "@typebot.io/config/tests/globalSetup";
import { generateApiToken, hashApiToken } from "@typebot.io/lib/apiToken";
import { getApiTokenIssuance } from "@typebot.io/lib/apiTokenPolicy";
import { createPrismaAdapter } from "@typebot.io/prisma/createPrismaAdapter";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  inject,
  it,
  vi,
} from "vitest";

const prisma = new PrismaClient({
  adapter: createPrismaAdapter(inject("pgContainerDatabaseUri")),
});
vi.doMock("@typebot.io/prisma", () => ({ default: prisma }));
const { authenticateWithBearerToken } = await import(
  "./authenticateWithBearerToken"
);
const { createAuthPrismaAdapter } = await import("./createAuthPrismaAdapter");

const cutoff = new Date("2025-01-01T00:00:00.000Z");

const userId = randomUUID();

beforeAll(async () => {
  await prisma.user.create({
    data: {
      id: userId,
      email: `${userId}@example.test`,
      onboardingCategories: [],
    },
  });
});

beforeEach(() => {
  vi.stubEnv("TYPEBOT_API_TOKEN_VALID_AFTER", cutoff.toISOString());
  vi.stubEnv("TYPEBOT_API_TOKEN_ISSUANCE_PAUSED", undefined);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

afterAll(async () => {
  await prisma.user.delete({ where: { id: userId } });
  await prisma.$disconnect();
});

it("requires a new sign-in after the pause even when a session is renewed", async () => {
  const { createSession, updateSession } = createAuthPrismaAdapter(prisma);
  if (!createSession || !updateSession)
    throw new Error("Missing session adapter");
  const signIn = () =>
    createSession({
      userId,
      sessionToken: randomUUID(),
      expires: new Date(Date.now() + 60_000),
    });
  vi.stubEnv("TYPEBOT_API_TOKEN_ISSUANCE_PAUSED", "true");
  const session = await signIn();
  expect(getApiTokenIssuance(session)).toBe("paused");

  vi.stubEnv("TYPEBOT_API_TOKEN_ISSUANCE_PAUSED", "false");
  const renewed = await updateSession({
    sessionToken: session.sessionToken,
    expires: new Date(Date.now() + 120_000),
  });
  expect(getApiTokenIssuance(renewed)).toBe("signInRequired");
  expect(getApiTokenIssuance(await signIn())).toBe("available");
});

it.each([
  "plaintext",
  "hashed",
])("refuses a %s token issued at the cutoff", async (format) => {
  const token = generateApiToken();
  await prisma.apiToken.create({
    data: {
      ownerId: userId,
      name: format,
      token: format === "hashed" ? hashApiToken(token) : token,
      createdAt: cutoff,
    },
  });
  expect(await authenticate(token)).toBeNull();
});

it("preserves the original issue date during concurrent conversion", async () => {
  const token = generateApiToken();
  const createdAt = new Date(cutoff.getTime() + 1);
  const { id } = await prisma.apiToken.create({
    data: { ownerId: userId, name: "legacy", token, createdAt },
  });
  const owners = await Promise.all([authenticate(token), authenticate(token)]);
  expect(owners.map((owner) => owner?.id)).toEqual([userId, userId]);
  expect(await prisma.apiToken.findUnique({ where: { id } })).toMatchObject({
    token: hashApiToken(token),
    createdAt,
  });
  expect(await authenticate(hashApiToken(token))).toBeNull();
  vi.stubEnv("TYPEBOT_API_TOKEN_VALID_AFTER", createdAt.toISOString());
  expect(await authenticate(token)).toBeNull();
});

it("keeps anonymous requests independent from an invalid cutoff", async () => {
  vi.stubEnv("TYPEBOT_API_TOKEN_VALID_AFTER", "invalid");
  expect(
    await authenticateWithBearerToken(new Request("https://example.test")),
  ).toBeNull();
  await expect(authenticate(generateApiToken())).rejects.toThrow(
    "Invalid API token cutoff",
  );
});

const authenticate = (token: string) =>
  authenticateWithBearerToken(
    new Request("https://example.test", {
      headers: { authorization: `Bearer ${token}` },
    }),
  );
