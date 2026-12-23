import { PrismaClient } from "@prisma/client";
import type {} from "@typebot.io/config/tests/globalSetup";
import { createPrismaAdapter } from "@typebot.io/prisma/createPrismaAdapter";
import {
  CollaborationType,
  Plan,
  WorkspaceRole,
} from "@typebot.io/prisma/enum";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { NextRequest } from "next/server";
import { afterAll, beforeEach, describe, expect, inject, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  env: {
    ENCRYPTION_SECRET: "test-only-encryption-secret-32ch",
    NEXT_PUBLIC_SMTP_FROM: "Typebot <notifications@example.test>",
    DISABLE_SIGNUP: false,
    ADMIN_EMAIL: ["admin@example.test"],
    GITHUB_CLIENT_ID: "client-id",
    GITHUB_CLIENT_SECRET: "client-secret",
    GOOGLE_AUTH_CLIENT_ID: "client-id",
    GOOGLE_AUTH_CLIENT_SECRET: "client-secret",
    FACEBOOK_CLIENT_ID: "client-id",
    FACEBOOK_CLIENT_SECRET: "client-secret",
    GITLAB_CLIENT_ID: "client-id",
    GITLAB_CLIENT_SECRET: "client-secret",
    GITLAB_BASE_URL: "https://gitlab.example.test",
    AZURE_AD_CLIENT_ID: "client-id",
    AZURE_AD_CLIENT_SECRET: "client-secret",
    AZURE_AD_TENANT_ID: "test-tenant",
    KEYCLOAK_CLIENT_ID: "client-id",
    KEYCLOAK_CLIENT_SECRET: "client-secret",
    KEYCLOAK_BASE_URL: "https://keycloak.example.test/realms",
    KEYCLOAK_REALM: "test",
    CUSTOM_OAUTH_ISSUER: "https://identity.example.test",
    CUSTOM_OAUTH_NAME: "Custom OAuth",
    CUSTOM_OAUTH_CLIENT_ID: "client-id",
    CUSTOM_OAUTH_CLIENT_SECRET: "client-secret",
    CUSTOM_OAUTH_SCOPE: "openid profile email",
    CUSTOM_OAUTH_USER_ID_PATH: "sub",
    CUSTOM_OAUTH_USER_EMAIL_PATH: "email",
    CUSTOM_OAUTH_USER_NAME_PATH: "name",
    CUSTOM_OAUTH_USER_IMAGE_PATH: "picture",
  },
  prisma: undefined as unknown,
  sendVerificationRequest: vi.fn(),
}));

vi.mock("@typebot.io/env", () => ({ env: mocks.env }));
vi.mock("@typebot.io/prisma", () => ({
  get default() {
    return mocks.prisma;
  },
}));
vi.mock("@typebot.io/telemetry/trackEvents", () => ({ trackEvents: vi.fn() }));
vi.mock("../helpers/sendVerificationRequest", () => ({
  sendVerificationRequest: mocks.sendVerificationRequest,
}));
vi.mock("./oneMinRateLimiter", () => ({ default: undefined }));

const origin = "https://builder.example.test";
const invitedEmail = "invited@example.test";
const workspaceId = "sso-verification-workspace";
const typebotId = "sso-verification-typebot";
const typebotWorkspaceId = "sso-verification-typebot-workspace";

const prisma = new PrismaClient({
  adapter: createPrismaAdapter(inject("pgContainerDatabaseUri")),
});
mocks.prisma = prisma;
vi.stubEnv("AUTH_URL", origin);
const { authHandlers } = await import("./nextAuth");

const deleteTestData = async () => {
  await prisma.workspace.deleteMany({
    where: {
      OR: [
        { id: { in: [workspaceId, typebotWorkspaceId] } },
        { members: { some: { user: { email: invitedEmail } } } },
      ],
    },
  });
  await prisma.user.deleteMany({ where: { email: invitedEmail } });
  await prisma.verificationToken.deleteMany({
    where: { identifier: invitedEmail },
  });
};

beforeEach(async () => {
  await deleteTestData();
  mocks.env.DISABLE_SIGNUP = false;
  mocks.env.CUSTOM_OAUTH_USER_EMAIL_PATH = "email";
  vi.stubGlobal("fetch", async () => {
    throw new Error("Tests must not reach the network");
  });
});

afterAll(async () => {
  await deleteTestData();
  await prisma.$disconnect();
});

const inviteToWorkspaceAndTypebot = async () => {
  await prisma.workspace.create({
    data: {
      id: workspaceId,
      name: "Inviting workspace",
      plan: Plan.UNLIMITED,
      invitations: {
        create: { email: invitedEmail, type: WorkspaceRole.ADMIN },
      },
    },
  });
  await prisma.workspace.create({
    data: {
      id: typebotWorkspaceId,
      name: "Sharing workspace",
      plan: Plan.UNLIMITED,
      typebots: {
        create: {
          id: typebotId,
          name: "Shared bot",
          groups: [],
          edges: [],
          theme: {},
          settings: {},
          variables: [],
          invitations: {
            create: { email: invitedEmail, type: CollaborationType.WRITE },
          },
        },
      },
    },
  });
};

const countPendingInvitations = async () =>
  (await prisma.workspaceInvitation.count({ where: { email: invitedEmail } })) +
  (await prisma.invitation.count({ where: { email: invitedEmail } }));

const findInvitedUser = () =>
  prisma.user.findUnique({
    where: { email: invitedEmail },
    include: {
      accounts: { select: { provider: true } },
      sessions: { select: { id: true } },
      workspaces: { select: { workspaceId: true, role: true } },
      CollaboratorsOnTypebots: { select: { typebotId: true, type: true } },
    },
  });

const createExistingUser = (linkedProvider?: string) =>
  prisma.user.create({
    data: {
      email: invitedEmail,
      onboardingCategories: [],
      accounts: linkedProvider
        ? {
            create: {
              type: "oidc",
              provider: linkedProvider,
              providerAccountId: "123",
            },
          }
        : undefined,
    },
  });

const createBrowser = () => {
  const cookies = new Map<string, string>();
  return async (path: string, form?: Record<string, string>) => {
    const request = new NextRequest(new URL(path, origin), {
      method: form ? "POST" : "GET",
      headers: {
        cookie: [...cookies].map((pair) => pair.join("=")).join("; "),
      },
      body: form ? new URLSearchParams(form) : undefined,
    });
    const response = await (form ? authHandlers.POST : authHandlers.GET)(
      request,
    );
    for (const value of response.headers.getSetCookie()) {
      const [pair] = value.split(";");
      const separatorIndex = pair.indexOf("=");
      cookies.set(
        pair.slice(0, separatorIndex),
        pair.slice(separatorIndex + 1),
      );
    }
    return response;
  };
};

const startSignIn = async (
  browse: ReturnType<typeof createBrowser>,
  provider: string,
  form: Record<string, string> = {},
) => {
  const { csrfToken } = await (await browse("/api/auth/csrf")).json();
  const response = await browse(`/api/auth/signin/${provider}`, {
    csrfToken,
    callbackUrl: `${origin}/typebots`,
    ...form,
  });
  return new URL(response.headers.get("location") ?? "");
};

const oidcIssuers: Record<string, string> = {
  google: "https://accounts.google.com",
  keycloak: "https://keycloak.example.test/realms/test",
  "microsoft-entra-id": "https://login.microsoftonline.com/test-tenant/v2.0",
  "custom-oauth": "https://identity.example.test",
};

const { privateKey, publicKey } = await generateKeyPair("RS256");
const jwk = { ...(await exportJWK(publicKey)), kid: "test-key" };

const signInWithSso = async (
  provider: string,
  profile: Record<string, unknown>,
  githubEmails?: Record<string, unknown>[],
) => {
  const issuer = oidcIssuers[provider];
  const respond = async (url: string) => {
    if (url.endsWith("/.well-known/openid-configuration"))
      return Response.json({
        issuer,
        authorization_endpoint: `${issuer}/authorize`,
        token_endpoint: `${issuer}/token`,
        jwks_uri: `${issuer}/jwks`,
        userinfo_endpoint: `${issuer}/userinfo`,
        id_token_signing_alg_values_supported: ["RS256"],
        code_challenge_methods_supported: ["S256"],
      });
    if (url.endsWith("/jwks")) return Response.json({ keys: [jwk] });
    if (url.endsWith("/token") || url.endsWith("/access_token"))
      return Response.json({
        access_token: "access-token",
        token_type: "Bearer",
        id_token: issuer
          ? await new SignJWT({ sub: "123", ...profile })
              .setProtectedHeader({ alg: "RS256", kid: "test-key" })
              .setIssuer(issuer)
              .setAudience("client-id")
              .setIssuedAt()
              .setExpirationTime("5m")
              .sign(privateKey)
          : undefined,
      });
    if (url.startsWith("https://api.github.com/user/emails?")) {
      if (!githubEmails) throw new TypeError("Network failure");
      return Response.json(githubEmails);
    }
    if (url.startsWith("https://graph.microsoft.com/v1.0/me/photos/"))
      return new Response(null, { status: 404 });
    if (
      url === "https://api.github.com/user" ||
      url === "https://gitlab.example.test/api/v4/user" ||
      url.startsWith("https://graph.facebook.com/me?")
    )
      return Response.json({ id: 123, name: "Someone", ...profile });
    throw new Error(`Unexpected request to ${url}`);
  };
  vi.stubGlobal("fetch", (input: RequestInfo | URL) =>
    respond(input instanceof Request ? input.url : String(input)),
  );

  const browse = createBrowser();
  const authorizationUrl = await startSignIn(browse, provider);
  const callbackParams = new URLSearchParams({ code: "code" });
  const state = authorizationUrl.searchParams.get("state");
  if (state) callbackParams.set("state", state);
  const response = await browse(
    `/api/auth/callback/${provider}?${callbackParams}`,
  );
  return response.headers.get("location");
};

const refusedUrl = `${origin}/signin?error=email-not-verified`;
const signedInUrl = `${origin}/typebots`;
const facebookProfile = {
  id: "123",
  email: invitedEmail,
  picture: { data: { url: "https://facebook.example.test/picture.png" } },
};

const unverifiedSignIns: [
  string,
  Record<string, unknown>,
  Record<string, unknown>[]?,
][] = [
  ["google", { email: invitedEmail, email_verified: false }],
  ["keycloak", { email: invitedEmail, email_verified: false }],
  ["custom-oauth", { email: invitedEmail, email_verified: false }],
  ["custom-oauth", { email: invitedEmail, email_verified: "false" }],
  ["microsoft-entra-id", { email: invitedEmail, xms_edov: false }],
  ["microsoft-entra-id", { email: invitedEmail, xms_edov: "0" }],
  [
    "microsoft-entra-id",
    { email: invitedEmail, xms_edov: true, email_verified: false },
  ],
  ["gitlab", { email: invitedEmail, confirmed_at: null }],
  [
    "github",
    { email: null },
    [{ email: invitedEmail, primary: true, verified: false }],
  ],
  [
    "github",
    { email: invitedEmail },
    [
      { email: "other@example.test", primary: true, verified: true },
      { email: invitedEmail, primary: false, verified: false },
    ],
  ],
  ["github", { email: invitedEmail }, undefined],
];

const verifiedSignIns: typeof unverifiedSignIns = [
  ["google", { email: invitedEmail, email_verified: true }],
  ["keycloak", { email: invitedEmail, email_verified: true }],
  ["custom-oauth", { email: invitedEmail, email_verified: "true" }],
  ["microsoft-entra-id", { email: invitedEmail, xms_edov: "1" }],
  ["gitlab", { email: invitedEmail, confirmed_at: "2026-01-01T00:00:00Z" }],
  [
    "github",
    { email: null },
    [
      { email: "other@example.test", primary: false, verified: true },
      { email: invitedEmail, primary: true, verified: true },
    ],
  ],
];

const silentSignIns: typeof unverifiedSignIns = [
  ["keycloak", { email: invitedEmail }],
  ["custom-oauth", { email: invitedEmail }],
  ["custom-oauth", { email: invitedEmail, email_verified: null }],
  ["microsoft-entra-id", { email: invitedEmail }],
  ["gitlab", { email: invitedEmail }],
  ["facebook", facebookProfile],
];

describe("SSO with an email the provider declares unverified", () => {
  it.each(
    unverifiedSignIns,
  )("leaves invitations pending with %s %j", async (...signIn) => {
    await inviteToWorkspaceAndTypebot();

    expect(await signInWithSso(...signIn)).toBe(refusedUrl);

    expect(await findInvitedUser()).toBeNull();
    expect(await countPendingInvitations()).toBe(2);
  });

  it.each(
    unverifiedSignIns,
  )("does not open an existing account with %s %j", async (...signIn) => {
    await createExistingUser();

    expect(await signInWithSso(...signIn)).toBe(refusedUrl);

    expect(await findInvitedUser()).toMatchObject({
      accounts: [],
      sessions: [],
    });
  });

  it("does not create an account that would hold the address", async () => {
    expect(
      await signInWithSso("keycloak", {
        email: invitedEmail,
        email_verified: false,
      }),
    ).toBe(refusedUrl);

    expect(await findInvitedUser()).toBeNull();
  });

  it("reads the verification claim next to a nested email", async () => {
    mocks.env.CUSTOM_OAUTH_USER_EMAIL_PATH = "account.email";
    await inviteToWorkspaceAndTypebot();

    expect(
      await signInWithSso("custom-oauth", {
        account: { email: invitedEmail, email_verified: false },
      }),
    ).toBe(refusedUrl);

    expect(await countPendingInvitations()).toBe(2);
  });

  it("gives the same answer when sign-up is disabled, invited or not", async () => {
    mocks.env.DISABLE_SIGNUP = true;
    const signIn = () =>
      signInWithSso("keycloak", { email: invitedEmail, email_verified: false });

    expect(await signIn()).toBe(refusedUrl);
    await inviteToWorkspaceAndTypebot();
    expect(await signIn()).toBe(refusedUrl);
  });

  it("keeps access for a user linked to GitHub when their emails can't be read", async () => {
    await createExistingUser("github");

    expect(await signInWithSso("github", { email: invitedEmail })).toBe(
      signedInUrl,
    );
  });

  it("keeps access for a user already linked to this provider account", async () => {
    await createExistingUser("keycloak");

    expect(
      await signInWithSso("keycloak", {
        email: invitedEmail,
        email_verified: false,
      }),
    ).toBe(signedInUrl);

    expect((await findInvitedUser())?.sessions).toHaveLength(1);
  });
});

describe("SSO with a trusted email", () => {
  it.each([
    ...verifiedSignIns,
    ...silentSignIns,
  ])("accepts invitations with %s %j", async (...signIn) => {
    await inviteToWorkspaceAndTypebot();

    expect(await signInWithSso(...signIn)).toBe(signedInUrl);

    const user = await findInvitedUser();
    expect(user?.sessions).toHaveLength(1);
    expect(user?.workspaces).toEqual(
      expect.arrayContaining([
        { workspaceId, role: WorkspaceRole.ADMIN },
        { workspaceId: typebotWorkspaceId, role: WorkspaceRole.GUEST },
      ]),
    );
    expect(user?.CollaboratorsOnTypebots).toEqual([
      { typebotId, type: CollaborationType.WRITE },
    ]);
    expect(await countPendingInvitations()).toBe(0);
  });

  it.each(
    verifiedSignIns.filter(([provider]) =>
      ["google", "github"].includes(provider),
    ),
  )("links an existing account with %s", async (...signIn) => {
    await createExistingUser();

    expect(await signInWithSso(...signIn)).toBe(signedInUrl);

    expect(await findInvitedUser()).toMatchObject({
      accounts: [{ provider: signIn[0] }],
      sessions: [{}],
    });
  });

  it.each(
    silentSignIns,
  )("does not open an existing account when %s does not vouch for %j", async (...signIn) => {
    await createExistingUser();

    expect(await signInWithSso(...signIn)).toBe(
      `${origin}/signin?error=OAuthAccountNotLinked`,
    );

    expect(await findInvitedUser()).toMatchObject({
      accounts: [],
      sessions: [],
    });
  });

  it("keeps access for a user already linked to Facebook", async () => {
    await createExistingUser("facebook");

    expect(await signInWithSso("facebook", facebookProfile)).toBe(signedInUrl);
  });
});

describe("email code", () => {
  const signInWithEmailCode = async () => {
    const browse = createBrowser();
    await startSignIn(browse, "nodemailer", { email: invitedEmail });
    const { url } = mocks.sendVerificationRequest.mock.lastCall?.[0] ?? {};
    const { pathname, search } = new URL(url);
    const response = await browse(`${pathname}${search}`);
    return response.headers.get("location");
  };

  it("accepts invitations", async () => {
    await inviteToWorkspaceAndTypebot();

    expect(await signInWithEmailCode()).toBe(signedInUrl);

    expect((await findInvitedUser())?.workspaces).toHaveLength(2);
    expect(await countPendingInvitations()).toBe(0);
  });

  it("signs in an existing user", async () => {
    await createExistingUser();

    expect(await signInWithEmailCode()).toBe(signedInUrl);

    expect((await findInvitedUser())?.sessions).toHaveLength(1);
  });
});
