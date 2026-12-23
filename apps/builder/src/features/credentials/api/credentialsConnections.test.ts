import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import { call } from "@orpc/server";
import ky from "ky";

process.env.SKIP_ENV_CHECK = "true";
process.env.ENCRYPTION_SECRET = "12345678901234567890123456789012";
process.env.NEXTAUTH_URL = "https://app.example.com";
process.env.WHATSAPP_CLOUD_API_URL = "https://meta.example.com";
const post = mock();
const get = mock();
const account = { sub: "subject", email: "owner@example.com" };
const tokenResponse = {
  access_token: "new",
  refresh_token: "replacement",
  expires_in: 3600,
  scope: "https://www.googleapis.com/auth/gmail.modify",
};
const createWorkspaceCredentials = mock();
const createPersonalCredentials = mock();
const workspace = {
  findFirst: mock(),
  updateMany: mock(),
  update: mock(),
  create: createWorkspaceCredentials,
};
const personal = {
  findFirst: mock(),
  updateMany: mock(),
  update: mock(),
  create: createPersonalCredentials,
};
const findWorkspace = mock();
mock.module("@sentry/nextjs", () => ({
  setUser: mock(),
  addBreadcrumb: mock(),
  captureException: mock(),
}));
mock.module("@typebot.io/lib/ky", () => ({ ky: { post, get } }));
const db = {
  credentials: workspace,
  userCredentials: personal,
  workspace: { findFirst: findWorkspace },
  $queryRaw: async () => [{ id: "row" }],
};
mock.module("@typebot.io/prisma", () => ({
  default: {
    ...db,
    $transaction: async (run: (tx: typeof db) => Promise<void>) => run(db),
  },
}));
const { getCredentialsVersion } = await import("./getCredentialsVersion");

const { credentialsRouter } = await import("./router");
const context = {
  authenticate: async () => ({
    id: "owner",
    email: "owner@example.com",
    groupTitlesAutoGeneration: null,
  }),
};
const read = (scope: "workspace" | "user") =>
  call(
    credentialsRouter.getCredentials,
    scope === "user"
      ? { scope, credentialsId: "row" }
      : { scope, credentialsId: "row", workspaceId: "ws" },
    { context },
  );
const reconnect = (
  scope: "workspace" | "user",
  version = "initial",
  confirmFirstLink = true,
) =>
  call(
    credentialsRouter.updateOAuthCredentials,
    {
      ...(scope === "user" ? { scope } : { workspaceId: "ws" }),
      blockType: "gmail",
      code: "code",
      expectedEmail: account.email,
      confirmFirstLink: confirmFirstLink ? true : undefined,
      version,
      name: "Gmail",
      credentialsId: "row",
    },
    { context },
  );

const { encrypt } = await import("@typebot.io/credentials/encrypt");
const { decrypt } = await import("@typebot.io/credentials/decrypt");
const { decryptAndRefreshCredentialsData: refresh } = await import(
  "@typebot.io/credentials/decryptAndRefreshCredentials"
);
const oldClient = { id: "platform", secret: "previous" };
const own = { id: "custom", secret: "own" };
const expired = {
  accessToken: "expired",
  refreshToken: "refresh",
  expiryDate: 1,
};
const userId = "owner";
const originalId = process.env.GMAIL_CLIENT_ID;
const originalSecret = process.env.GMAIL_CLIENT_SECRET;

beforeEach(() => {
  process.env.GMAIL_CLIENT_ID = oldClient.id;
  process.env.GMAIL_CLIENT_SECRET = "current";
  findWorkspace
    .mockReset()
    .mockResolvedValue({ id: "ws", members: [{ userId, role: "ADMIN" }] });
  for (const table of [workspace, personal]) {
    table.update.mockReset();
    table.findFirst.mockReset().mockResolvedValue(null);
    table.updateMany.mockReset().mockResolvedValue({ count: 1 });
    table.create.mockReset().mockResolvedValue({ id: "row" });
  }
  get.mockReset().mockReturnValue({
    json: async () => ({ ...account, email_verified: true }),
  });
  post.mockReset().mockReturnValue({
    json: async () => ({ access_token: "new", expires_in: 3600 }),
  });
});

afterEach(() => {
  if (originalId === undefined) delete process.env.GMAIL_CLIENT_ID;
  else process.env.GMAIL_CLIENT_ID = originalId;
  if (originalSecret === undefined) delete process.env.GMAIL_CLIENT_SECRET;
  else process.env.GMAIL_CLIENT_SECRET = originalSecret;
});

const row = async (data: object) => {
  const { encryptedData, iv } = await encrypt(data);
  return { id: "row", type: "gmail", name: "Gmail", data: encryptedData, iv };
};

describe("Google OAuth connections", () => {
  for (const scope of ["user", "workspace"] as const) {
    const table = scope === "user" ? personal : workspace;
    const owner = scope === "user" ? { userId } : { workspaceId: "ws" };
    it(`rotates a cached default client in ${scope} without persisting or returning its secret`, async () => {
      const saved = await row({ ...expired, client: oldClient });
      table.findFirst.mockResolvedValue(saved);
      expect(await read(scope)).toEqual({
        name: "Gmail",
        data: { version: getCredentialsVersion(saved) },
      });
      expect(table.findFirst.mock.calls[0][0].where).toEqual({
        id: "row",
        ...owner,
      });
      expect(await refresh(saved, "gmail", owner)).toEqual({
        accessToken: "new",
      });
      expect(post.mock.calls[0][1].json).toMatchObject({
        client_id: "platform",
        client_secret: "current",
      });
      const { where, data } = table.updateMany.mock.calls[1][0];
      expect(where).toEqual({
        id: "row",
        type: "gmail",
        iv: saved.iv,
        data: saved.data,
        refreshReservationId: expect.any(String),
        ...owner,
      });
      expect(await decrypt(data.data, data.iv)).toEqual({
        accessToken: "new",
        refreshToken: "refresh",
        expiryDate: expect.any(Number),
      });
    });
    it(`keeps Sheets tokens out of the ${scope} editor`, async () => {
      table.findFirst.mockResolvedValue({
        type: "google sheets",
        name: "Sheets",
        data: "not needed",
        iv: "unused",
      });
      expect(await read(scope)).toEqual({ name: "Sheets", data: {} });
    });
    it(`refuses an unavailable ${scope} connection before exchanging the code`, async () => {
      await expect(reconnect(scope)).rejects.toMatchObject({
        code: "NOT_FOUND",
      });
      expect(post.mock.calls).toHaveLength(0);
    });
    it(`preserves the ${scope} connection when Gmail access is denied`, async () => {
      const saved = { ...(await row(expired)), ...owner };
      table.findFirst.mockResolvedValue(saved);
      post.mockReturnValue({
        json: async () => ({
          access_token: "new",
          refresh_token: "replacement",
          expires_in: 3600,
          scope: "openid https://www.googleapis.com/auth/userinfo.email",
        }),
      });
      await expect(
        reconnect(scope, getCredentialsVersion(saved)),
      ).rejects.toMatchObject({
        code: "BAD_REQUEST",
      });
      expect(table.update.mock.calls).toHaveLength(0);
    });
    it(`reconnects a ${scope} account without switching owners`, async () => {
      const saved = { ...(await row(expired)), ...owner };
      table.findFirst.mockResolvedValue(saved);
      post.mockReturnValue({
        json: async () => ({
          access_token: "new",
          scope: "openid https://www.googleapis.com/auth/gmail.modify",
          refresh_token: "replacement",
          expires_in: 3600,
        }),
      });
      expect(await reconnect(scope, getCredentialsVersion(saved))).toEqual({
        credentialsId: "row",
      });
      const { where, data } = table.update.mock.calls[0][0];
      expect(where).toEqual({
        id: "row",
        type: "gmail",
        ...owner,
      });
      expect(await decrypt(data.data, data.iv)).toEqual({
        accessToken: "new",
        googleAccount: account,
        refreshToken: "replacement",
        expiryDate: expect.any(Number),
      });
    });
  }
  for (const [format, saved] of Object.entries({
    client: { ...expired, client: own },
    customClient: { ...expired, customClient: own },
    nested: { credentials: expired, customClient: own },
  })) {
    it(`keeps the ${format} app through two refreshes without a platform client`, async () => {
      delete process.env.GMAIL_CLIENT_ID;
      delete process.env.GMAIL_CLIENT_SECRET;
      const record = await row(saved);
      personal.findFirst.mockResolvedValue(record);
      expect(await read("user")).toEqual({
        name: "Gmail",
        data: {
          version: getCredentialsVersion(record),
          client: { id: "custom" },
        },
      });
      for (let i = 0; i < 2; i++) {
        expect(await refresh(record, "gmail", { userId })).toEqual({
          accessToken: "new",
        });
        expect(post.mock.calls[i][1].json).toMatchObject({
          client_id: "custom",
          client_secret: "own",
        });
        const { data } = personal.updateMany.mock.calls[i * 2 + 1][0];
        const stored = await decrypt(data.data, data.iv);
        expect(stored).toMatchObject({
          customClient: own,
          refreshToken: "refresh",
        });
        Object.assign(record, await row({ ...stored, expiryDate: 1 }));
      }
    });
  }
  it("returns only the access token on a cache hit", async () => {
    const cached = await row({
      ...expired,
      expiryDate: Date.now() + 60000,
      client: oldClient,
    });
    expect(await refresh(cached, "gmail", { userId })).toEqual({
      accessToken: "expired",
    });
    expect(post.mock.calls).toHaveLength(0);
  });
  it("does not use a conflicting or mismatched connection", async () => {
    const record = await row({
      ...expired,
      client: own,
      customClient: oldClient,
    });
    expect(await refresh(record, "gmail", { userId })).toBeUndefined();
    expect(
      await refresh({ ...record, type: "smtp" }, "gmail", { userId }),
    ).toBeUndefined();
    expect(post.mock.calls).toHaveLength(0);
  });
  it("uses a concurrent refresh only for the same grant", async () => {
    personal.updateMany.mockResolvedValue({ count: 0 });
    const winner = {
      ...expired,
      accessToken: "concurrent",
      expiryDate: Date.now() + 60000,
    };
    personal.findFirst
      .mockResolvedValueOnce({ refreshReservationId: "pending" })
      .mockResolvedValue(await row(winner));
    expect(await refresh(await row(expired), "gmail", { userId })).toEqual({
      accessToken: "concurrent",
    });
    personal.findFirst.mockResolvedValue(
      await row({ ...winner, customClient: own }),
    );
    expect(
      await refresh(await row(expired), "gmail", { userId }),
    ).toBeUndefined();
    personal.findFirst.mockResolvedValue(
      await row({ ...winner, refreshToken: "different" }),
    );
    expect(
      await refresh(await row(expired), "gmail", { userId }),
    ).toBeUndefined();
    expect(post.mock.calls).toHaveLength(0);
  });

  it("persists a rotated refresh token from Google", async () => {
    post.mockReturnValue({
      json: async () => ({
        access_token: "new",
        refresh_token: "rotated",
        expires_in: 3600,
      }),
    });
    await refresh(await row({ ...expired, googleAccount: account }), "gmail", {
      userId,
    });
    const { data } = personal.updateMany.mock.calls[1][0];
    expect(await decrypt(data.data, data.iv)).toMatchObject({
      googleAccount: account,
      refreshToken: "rotated",
    });
  });
  it("does not use stale tokens if another account replaced the row", async () => {
    personal.updateMany.mockResolvedValue({ count: 0 });
    expect(
      await refresh(await row(expired), "gmail", { userId }),
    ).toBeUndefined();
  });
  it("preserves the current account when Google rejects a refresh", async () => {
    post.mockReturnValue({ json: async () => ({ error: "invalid_grant" }) });
    expect(
      await refresh(await row(expired), "gmail", { userId }),
    ).toBeUndefined();
    expect(personal.updateMany.mock.calls).toHaveLength(1);
    expect(personal.updateMany.mock.calls[0][0].data).toEqual({
      refreshReservationId: expect.any(String),
    });
  });
  it("refuses a guest before reading, creating or reconnecting credentials", async () => {
    findWorkspace.mockResolvedValue({
      id: "ws",
      members: [{ userId, role: "GUEST" }],
    });
    await expect(read("workspace")).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    await expect(reconnect("workspace")).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    await expect(
      call(
        credentialsRouter.createOAuthCredentials,
        {
          scope: "workspace",
          workspaceId: "ws",
          blockType: "gmail",
          code: "code",
          name: "Gmail",
        },
        { context },
      ),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(post.mock.calls).toHaveLength(0);
    expect(workspace.findFirst.mock.calls).toHaveLength(0);
  });
});

describe("Connection replacement", () => {
  for (const [reason, identity] of Object.entries({
    unverified: { ...account, email_verified: false },
    differentAddress: {
      ...account,
      email: "other@example.com",
      email_verified: true,
    },
    differentSubject: { ...account, sub: "reassigned", email_verified: true },
  })) {
    it(`rejects a Google account that is ${reason}`, async () => {
      const saved = {
        ...(await row({ ...expired, googleAccount: account })),
        userId,
      };
      personal.findFirst.mockResolvedValue(saved);
      post.mockReturnValue({ json: async () => tokenResponse });
      get.mockReturnValue({ json: async () => identity });
      await expect(
        reconnect("user", getCredentialsVersion(saved)),
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });
      expect(personal.update.mock.calls).toHaveLength(0);
    });
  }
  it("requires explicit first-link confirmation before exchanging a historical Gmail code", async () => {
    const saved = { ...(await row(expired)), userId };
    personal.findFirst.mockResolvedValue(saved);
    await expect(
      reconnect("user", getCredentialsVersion(saved), false),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(post.mock.calls).toHaveLength(0);
    expect(personal.update.mock.calls).toHaveLength(0);
  });
  it("requires the address the owner entered for a historical Gmail connection", async () => {
    const saved = { ...(await row(expired)), userId };
    personal.findFirst.mockResolvedValue(saved);
    post.mockReturnValue({ json: async () => tokenResponse });
    get.mockReturnValue({
      json: async () => ({
        ...account,
        email: "another@example.com",
        email_verified: true,
      }),
    });
    await expect(
      reconnect("user", getCredentialsVersion(saved)),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(personal.update.mock.calls).toHaveLength(0);
  });
  it("cannot overwrite Gmail with a direct personal credentials update", async () => {
    await expect(
      call(
        credentialsRouter.updateCredentials,
        {
          scope: "user",
          credentialsId: "row",
          credentials: {
            type: "gmail",
            name: "Gmail",
            data: { customClient: own, credentials: expired },
          },
        },
        { context },
      ),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(personal.updateMany.mock.calls).toHaveLength(0);
  });
  it("keeps the verified Gmail address out of a non-admin workspace member's editor", async () => {
    findWorkspace.mockResolvedValue({
      id: "ws",
      members: [{ userId, role: "MEMBER" }],
    });
    workspace.findFirst.mockResolvedValue(
      await row({ ...expired, googleAccount: account }),
    );
    await expect(read("workspace")).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });
  it("refuses a workspace member before validating a new WhatsApp token", async () => {
    findWorkspace.mockResolvedValue({
      id: "ws",
      members: [{ userId, role: "MEMBER" }],
    });
    await expect(
      call(
        credentialsRouter.updateWhatsAppCredentials,
        {
          scope: "workspace",
          workspaceId: "ws",
          credentialsId: "row",
          version: "initial",
          changes: { provider: "meta", systemUserAccessToken: "candidate" },
        },
        { context },
      ),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(get.mock.calls).toHaveLength(0);
  });
  it("checks admin permission again after consent", async () => {
    const saved = { ...(await row(expired)), workspaceId: "ws" };
    workspace.findFirst.mockResolvedValue(saved);
    post.mockReturnValue({
      json: async () => {
        findWorkspace.mockResolvedValue({
          id: "ws",
          members: [{ userId, role: "MEMBER" }],
        });
        return tokenResponse;
      },
    });
    await expect(
      reconnect("workspace", getCredentialsVersion(saved)),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(workspace.update.mock.calls).toHaveLength(0);
  });
  it("preserves a concurrent replacement during consent", async () => {
    const saved = { ...(await row(expired)), userId };
    personal.findFirst
      .mockResolvedValueOnce(saved)
      .mockResolvedValue({ ...saved, iv: "changed" });
    post.mockReturnValue({ json: async () => tokenResponse });
    await expect(
      reconnect("user", getCredentialsVersion(saved)),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(personal.update.mock.calls).toHaveLength(0);
  });
  const name = "+15550102030";
  const meta = {
    systemUserAccessToken: "previous",
    phoneNumberId: "123",
    appSecret: "secret",
    wabaId: "1234",
  };
  const dialog = {
    provider: "360dialog" as const,
    apiKey: "previous",
    webhookSecret: "secret",
  };
  const setup = async (data: object) => {
    const saved = { ...(await row(data)), type: "whatsApp", name, userId };
    personal.findFirst.mockResolvedValue(saved);
    return getCredentialsVersion(saved);
  };
  const rotate = (
    version: string,
    changes:
      | {
          provider: "meta";
          systemUserAccessToken?: string;
          appSecret?: string;
        }
      | { provider: "360dialog"; apiKey?: string; webhookSecret?: string },
  ) =>
    call(
      credentialsRouter.updateWhatsAppCredentials,
      { scope: "user", credentialsId: "row", version, changes },
      { context },
    );
  const result = async () => {
    const { data } = personal.update.mock.calls[0][0];
    return decrypt(data.data, data.iv);
  };
  for (const [provider, data] of Object.entries({ meta, dialog })) {
    it(`does not expose any ${provider} secrets or allow a generic overwrite`, async () => {
      const version = await setup(data);
      expect(await read("user")).toEqual({
        name,
        data: {
          provider: provider === "meta" ? "meta" : "360dialog",
          version,
          hasSecret: true,
          ...("wabaId" in data ? { wabaId: data.wabaId } : {}),
        },
      });
      await expect(
        call(
          credentialsRouter.updateCredentials,
          {
            scope: "user",
            credentialsId: "row",
            credentials: { type: "whatsApp", name, data },
          },
          { context },
        ),
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });
      expect(personal.updateMany.mock.calls).toHaveLength(0);
    });
  }
  const metaResponse = (id: string, subscribed = true) => {
    const phone = { id, display_phone_number: "+1 555 010 2030" };
    get.mockImplementation((url) => ({
      json: async () => {
        const path = new URL(url).pathname;
        if (path.endsWith("debug_token"))
          return {
            data: {
              app_id: "app",
              is_valid: true,
              expires_at: 0,
              scopes: [
                "whatsapp_business_messaging",
                "whatsapp_business_management",
              ],
            },
          };
        if (path.endsWith("phone_numbers")) return { data: [phone] };
        if (path.endsWith("subscribed_apps"))
          return { data: subscribed ? [{ id: "app" }] : [] };
        return phone;
      },
    }));
  };
  for (const change of ["permissions", "version", "none"] as const) {
    it(`only subscribes a new WABA after the locked check, concurrent change: ${change}`, async () => {
      metaResponse("123", false);
      const saved = {
        ...(await row(meta)),
        type: "whatsApp",
        name,
        workspaceId: "ws",
      };
      workspace.findFirst
        .mockResolvedValueOnce(saved)
        .mockResolvedValue(
          change === "version" ? { ...saved, iv: "changed" } : saved,
        );
      if (change === "permissions")
        findWorkspace
          .mockResolvedValueOnce({
            id: "ws",
            members: [{ userId, role: "ADMIN" }],
          })
          .mockResolvedValue({
            id: "ws",
            members: [{ userId, role: "MEMBER" }],
          });
      const update = call(
        credentialsRouter.updateWhatsAppCredentials,
        {
          scope: "workspace",
          workspaceId: "ws",
          credentialsId: "row",
          version: getCredentialsVersion(saved),
          changes: { provider: "meta", wabaId: "12345" },
        },
        { context },
      );
      if (change === "none") {
        await expect(update).resolves.toEqual({ credentialsId: "row" });
        expect(post.mock.calls).toHaveLength(1);
        expect(post.mock.calls[0][0].pathname).toEndWith(
          "/12345/subscribed_apps",
        );
      } else {
        await expect(update).rejects.toMatchObject({
          code: change === "permissions" ? "NOT_FOUND" : "CONFLICT",
        });
        expect(post.mock.calls).toHaveLength(0);
        expect(workspace.update.mock.calls).toHaveLength(0);
      }
    });
  }
  it("keeps the Meta webhook and rotates only the token for the same number", async () => {
    metaResponse("123");
    await rotate(await setup(meta), {
      provider: "meta",
      systemUserAccessToken: "candidate",
    });
    expect(await result()).toEqual({
      ...meta,
      systemUserAccessToken: "candidate",
    });
    expect(post.mock.calls).toHaveLength(0);
  });
  it("refuses a different Meta number even if the display number matches", async () => {
    metaResponse("234");
    await expect(
      rotate(await setup(meta), {
        provider: "meta",
        systemUserAccessToken: "candidate",
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(personal.update.mock.calls).toHaveLength(0);
  });
  const dialogResponse = (status: string, displayNumber?: string) =>
    get.mockImplementation((url, options) =>
      ky.get(url, {
        ...options,
        fetch: async (request: Request) => {
          const { pathname, searchParams } = new URL(request.url);
          if (pathname !== "/health_status")
            return new Response(null, { status: 500 });
          return Response.json({
            display_phone_number:
              searchParams.get("fields") === "display_phone_number"
                ? displayNumber
                : undefined,
            health_status: {
              entities: [
                {
                  entity_type: "PHONE_NUMBER",
                  id: "123",
                  can_send_message: status,
                },
                {
                  entity_type: "WABA",
                  id: "456",
                  can_send_message: "AVAILABLE",
                },
              ],
            },
          });
        },
      }),
    );
  const boundDialog = { ...dialog, dialogPhoneNumberId: "123" };
  const rotateDialog = async (saved: object) =>
    rotate(await setup(saved), { provider: "360dialog", apiKey: "candidate" });

  for (const [status, saved] of [
    ["AVAILABLE", dialog],
    ["LIMITED", dialog],
    ["LIMITED", boundDialog],
  ] as const) {
    it(`rotates the key for a 360dialog number with status ${status} using its ${saved === dialog ? "display number" : "saved ID"} and keeps the secret`, async () => {
      dialogResponse(
        status,
        saved === dialog ? "+1 (555) 010-2030" : undefined,
      );
      await rotateDialog(saved);
      expect(await result()).toEqual({ ...boundDialog, apiKey: "candidate" });
    });
  }
  it("preserves the key and number when editing only the webhook secret", async () => {
    await rotate(await setup(boundDialog), {
      provider: "360dialog",
      webhookSecret: "replacement",
    });
    expect(await result()).toEqual({
      ...boundDialog,
      webhookSecret: "replacement",
    });
    expect(get.mock.calls).toHaveLength(0);
  });
  for (const [provider, data, secretKey] of [
    ["meta", meta, "appSecret"],
    ["360dialog", dialog, "webhookSecret"],
  ] as const) {
    for (const scope of ["workspace", "user"] as const) {
      const create = (secret: string | undefined) =>
        call(
          credentialsRouter.createCredentials,
          {
            ...(scope === "user" ? { scope } : { scope, workspaceId: "ws" }),
            credentials: {
              type: "whatsApp",
              name,
              // @ts-expect-error older builder tabs can still omit the secret
              data: { ...data, provider, [secretKey]: secret },
            },
          },
          { context },
        );
      it(`refuses a new ${provider} ${scope} connection without a secret`, async () => {
        for (const secret of [undefined, "", "  "])
          await expect(create(secret)).rejects.toMatchObject({
            code: "BAD_REQUEST",
          });
        expect(createWorkspaceCredentials.mock.calls).toHaveLength(0);
        expect(createPersonalCredentials.mock.calls).toHaveLength(0);
      });
      it(`saves the secret of a new ${provider} ${scope} connection`, async () => {
        await create(" secret ");
        const { data: saved } = (
          scope === "user"
            ? createPersonalCredentials
            : createWorkspaceCredentials
        ).mock.calls[0][0];
        expect(await decrypt(saved.data, saved.iv)).toEqual({
          ...data,
          provider,
          [secretKey]: "secret",
        });
      });
    }
    it(`refuses to remove the secret of a ${provider} connection`, async () => {
      await expect(
        rotate(await setup(data), {
          provider,
          // @ts-expect-error older builder tabs can still send null
          [secretKey]: null,
        }),
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });
      expect(personal.update.mock.calls).toHaveLength(0);
    });
    it(`adds a secret to a ${provider} connection saved without one`, async () => {
      metaResponse("123");
      const saved = { ...data, [secretKey]: undefined };
      await rotate(await setup(saved), { provider, [secretKey]: "added" });
      expect(await result()).toEqual({ ...data, [secretKey]: "added" });
    });
  }
  const mismatch = "Use a 360dialog API key for the original phone number.";
  const unavailable =
    "We couldn't verify the phone number with 360dialog. Try again later.";
  for (const [reason, displayNumber, saved] of [
    ["different display number", "15550102031", dialog],
    ["different ID", name, { ...dialog, dialogPhoneNumberId: "other" }],
  ] as const) {
    it(`refuses a LIMITED 360dialog key with a ${reason}`, async () => {
      dialogResponse("LIMITED", displayNumber);
      await expect(rotateDialog(saved)).rejects.toMatchObject({
        code: "BAD_REQUEST",
        message: mismatch,
      });
      expect(personal.update.mock.calls).toHaveLength(0);
    });
  }
  it("does not bind a 360dialog ID without the original display number", async () => {
    dialogResponse("LIMITED");
    await expect(rotateDialog(dialog)).rejects.toMatchObject({
      code: "BAD_GATEWAY",
      message: unavailable,
    });
    expect(personal.update.mock.calls).toHaveLength(0);
  });
  it("refuses ambiguous 360dialog phone IDs even when the display number matches", async () => {
    get.mockReturnValueOnce({
      json: async () => ({
        display_phone_number: name,
        health_status: {
          entities: ["123", "456"].map((id) => ({
            entity_type: "PHONE_NUMBER",
            id,
            can_send_message: "LIMITED",
          })),
        },
      }),
    });
    await expect(rotateDialog(dialog)).rejects.toMatchObject({
      code: "BAD_GATEWAY",
      message: unavailable,
    });
    expect(personal.update.mock.calls).toHaveLength(0);
  });
  for (const [status, code, message] of [
    [
      "BLOCKED",
      "BAD_REQUEST",
      "Messaging is blocked for this number. Check its status in 360dialog Hub.",
    ],
    ["UNKNOWN", "BAD_GATEWAY", unavailable],
  ] as const) {
    it(`refuses a 360dialog number with status ${status}`, async () => {
      dialogResponse(status);
      await expect(rotateDialog(boundDialog)).rejects.toMatchObject({
        code,
        message,
      });
      expect(personal.update.mock.calls).toHaveLength(0);
    });
  }
  for (const [status, code, message] of [
    [
      401,
      "BAD_REQUEST",
      "360dialog rejected the API key. Check that it is active and belongs to this number.",
    ],
    [
      403,
      "BAD_REQUEST",
      "360dialog blocked access to phone number verification. Contact 360dialog support.",
    ],
    [500, "BAD_GATEWAY", unavailable],
    [200, "BAD_GATEWAY", unavailable],
  ] as const) {
    it(`handles a 360dialog HTTP ${status} response with no health data`, async () => {
      get.mockImplementation((url, options) =>
        ky.get(url, {
          ...options,
          fetch: async () => Response.json({}, { status }),
        }),
      );
      await expect(rotateDialog(dialog)).rejects.toMatchObject({
        code,
        message,
      });
      expect(personal.update.mock.calls).toHaveLength(0);
    });
  }
  it("reports a network failure during the health check without blaming the key", async () => {
    get.mockReturnValueOnce({
      json: async () => {
        throw new TypeError("fetch failed");
      },
    });
    await expect(rotateDialog(dialog)).rejects.toMatchObject({
      code: "BAD_GATEWAY",
      message: unavailable,
    });
    expect(personal.update.mock.calls).toHaveLength(0);
  });
});
