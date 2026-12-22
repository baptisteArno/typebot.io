import { Database } from "bun:sqlite";
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  mock,
} from "bun:test";
import { type PendingWorkspaceCleanup, Prisma } from "@prisma/client";
import { Effect, Layer } from "effect";
import { TestClock } from "effect/testing";
import { WorkflowEngine } from "effect/unstable/workflow";

const env = {
  S3_FILE_DELETION_HOLD_WORKSPACE_IDS: "",
  STRIPE_SECRET_KEY: "test",
  STRIPE_WEBHOOK_SECRET: "test",
  S3_BUCKET: "test",
  S3_ENDPOINT: "test",
  S3_ACCESS_KEY: "test",
  S3_SECRET_KEY: "test",
};
const childTables = [
  "Answer",
  "AnswerV2",
  "Log",
  "VisitedEdge",
  "SetVariableHistoryItem",
];
let db: Database;
let pending: PendingWorkspaceCleanup | null;
let restricted: boolean;
let failBatch: number | undefined;
let batch: number;
let failScheduling: boolean;
let failingObject: string | undefined;
let failingPrefix: string | undefined;
let failingSubscription: string | undefined;
let deleteDuringPaymentLookup = false;
const subscriptions = new Set<string>();
const files = new Set<string>();

// Run the actual parameterized MySQL queries in memory. SQLite serializes
// writers at database level and doesn't accept the FOR UPDATE clause.
const query = (strings: TemplateStringsArray, ...args: unknown[]) => {
  const { sql, values } = Prisma.sql(strings, ...args);
  const statement = db.prepare(sql.replace("FOR UPDATE", ""));
  const bindings = values.map((value) => {
    if (typeof value === "number" || typeof value === "string") return value;
    throw new Error("Unexpected binding");
  });
  return { statement, bindings };
};

const prisma = {
  $transaction: async (run: (tx: typeof transaction) => Promise<unknown>) => {
    db.run("BEGIN");
    try {
      const result = await run(transaction);
      db.run("COMMIT");
      return result;
    } catch (error) {
      db.run("ROLLBACK");
      throw error;
    }
  },
  workspace: {
    findFirst: async ({ where }: { where: { id: string } }) =>
      transaction.workspace.findUnique({ where }),
    findUnique: ({
      where,
    }: {
      where: { stripeId: string } | { id: string };
    }) =>
      "id" in where
        ? db.query("SELECT id FROM Workspace WHERE id = ?").get(where.id)
        : db
            .query("SELECT id FROM Workspace WHERE stripeId = ?")
            .get(where.stripeId),
  },
  claimableCustomPlan: { findUnique: () => null },
  pendingWorkspaceCleanup: {
    findUnique: async ({
      where,
    }: {
      where: Prisma.PendingWorkspaceCleanupWhereUniqueInput;
    }) =>
      pending &&
      (where.workflowId === undefined ||
        pending.workflowId === where.workflowId) &&
      (pending.workspaceId === where.workspaceId ||
        pending.claimableCustomPlanId === where.claimableCustomPlanId)
        ? pending
        : null,
    findUniqueOrThrow: async () => {
      if (!pending) throw new Error("Missing cleanup");
      return pending;
    },
    findMany: async ({
      where,
    }: {
      where: Prisma.PendingWorkspaceCleanupWhereInput;
    }) =>
      pending?.claimedUntil &&
      pending.claimedUntil <= new Date() &&
      (where.workflowId === null) === (pending.workflowId === null)
        ? [pending]
        : [],
    create: ({ data }: { data: PendingWorkspaceCleanup }) => {
      if (failScheduling) throw new Error("Cannot persist cleanup");
      pending = data;
      return pending;
    },
    updateMany: async ({
      where,
      data,
    }: {
      where: Prisma.PendingWorkspaceCleanupWhereInput;
      data: Partial<PendingWorkspaceCleanup>;
    }) => {
      if (
        !pending ||
        where.workspaceId !== pending.workspaceId ||
        (where.workflowId !== undefined &&
          where.workflowId !== pending.workflowId)
      )
        return { count: 0 };
      if (
        data.claimedUntil &&
        pending.claimedUntil &&
        pending.claimedUntil > new Date() &&
        !(where.claimedUntil instanceof Date)
      )
        return { count: 0 };
      if (
        where.claimedUntil instanceof Date &&
        where.claimedUntil.getTime() !== pending.claimedUntil?.getTime()
      )
        return { count: 0 };
      if (
        where.stripeIds &&
        "equals" in where.stripeIds &&
        JSON.stringify(where.stripeIds.equals) !==
          JSON.stringify(pending.stripeIds)
      )
        return { count: 0 };
      pending = {
        ...pending,
        ...data,
        claimedUntil:
          data.claimedUntil === undefined
            ? pending.claimedUntil
            : data.claimedUntil,
        workflowId: data.workflowId ?? pending.workflowId,
      };
      return { count: 1 };
    },
    deleteMany: async ({
      where,
    }: {
      where: Prisma.PendingWorkspaceCleanupWhereInput;
    }) => {
      if (
        !pending ||
        where.workflowId !== pending.workflowId ||
        !Array.isArray(pending.stripeIds) ||
        pending.stripeIds.length ||
        pending.hasFilesToDelete
      )
        return { count: 0 };
      pending = null;
      return { count: 1 };
    },
  },
};

const transaction = {
  $queryRaw: (...args: Parameters<typeof query>) => {
    const { statement, bindings } = query(...args);
    const rows = statement.all(...bindings);
    if (rows.length > 100_000) throw new Error("Row count exceeded 100000");
    return rows;
  },
  $executeRaw: (...args: Parameters<typeof query>) => {
    const { statement, bindings } = query(...args);
    const { changes } = statement.run(...bindings);
    if (changes > 100_000) throw new Error("Row count exceeded 100000");
    if (
      statement.toString().includes("DELETE FROM Result") &&
      ++batch === failBatch
    )
      throw new Error("Interrupted batch");
    return changes;
  },
  bannedIp: { findFirst: () => (restricted ? { id: "ban" } : null) },
  memberInWorkspace: {
    deleteMany: ({
      where,
    }: {
      where: { workspaceId: string; userId?: string; role?: string };
    }) => ({
      count:
        !where.userId || !where.role
          ? db.run("DELETE FROM MemberInWorkspace WHERE workspaceId = ?", [
              where.workspaceId,
            ]).changes
          : db.run(
              "DELETE FROM MemberInWorkspace WHERE workspaceId = ? AND userId = ? AND role = ?",
              [where.workspaceId, where.userId, where.role],
            ).changes,
    }),
  },
  collaboratorsOnTypebots: { deleteMany: async () => {} },
  typebot: {
    updateMany: ({ where, data }: Prisma.TypebotUpdateManyArgs) => {
      if (typeof where?.workspaceId !== "string")
        throw new Error("Missing scope");
      return db.run("UPDATE Typebot SET publicId = ? WHERE workspaceId = ?", [
        data.publicId === null ? null : "public",
        where.workspaceId,
      ]);
    },
  },
  invitation: { deleteMany: async () => {} },
  dashboardFolder: {
    updateMany: ({ where }: { where: { workspaceId: string } }) =>
      db.run(
        "UPDATE DashboardFolder SET parentFolderId = NULL WHERE workspaceId = ?",
        [where.workspaceId],
      ),
  },
  workspace: {
    findUnique: ({ where }: { where: { id: string } }) => {
      const row = db
        .query<{ id: string; isSuspended: number }, [string]>(
          "SELECT * FROM Workspace WHERE id = ?",
        )
        .get(where.id);
      if (!row) return null;
      return {
        ...row,
        members: db
          .query(
            "SELECT userId,role FROM MemberInWorkspace WHERE workspaceId = ?",
          )
          .all(where.id),
      };
    },
    findUniqueOrThrow: ({ where }: { where: { id: string } }) => {
      const row = transaction.workspace.findUnique({ where });
      if (!row) throw new Error("Missing workspace");
      return row;
    },
    update: ({ where, data }: Prisma.WorkspaceUpdateArgs) => {
      if (!where.id) throw new Error("Missing workspace ID");
      if (data.members?.deleteMany)
        db.run("DELETE FROM MemberInWorkspace WHERE workspaceId = ?", [
          where.id,
        ]);
      if (data.isSuspended)
        db.run("UPDATE Workspace SET isSuspended = 1 WHERE id = ?", [where.id]);
      if (typeof data.stripeId === "string")
        db.run("UPDATE Workspace SET stripeId = ? WHERE id = ?", [
          data.stripeId,
          where.id,
        ]);
      return {
        ...transaction.workspace.findUnique({ where: { id: where.id } }),
        claimableCustomPlan: { id: "custom-plan" },
      };
    },
    delete: ({ where }: { where: { id: string } }) => {
      if (count("Result") > 100_000)
        throw new Error("Row count exceeded 100000");
      // Prisma 7.4 does this when it emulates the cascade on MySQL.
      const publications = db
        .query(
          "SELECT p.id FROM PublicTypebot p JOIN Typebot t ON t.id = p.typebotId WHERE t.workspaceId = ?",
        )
        .all(where.id).length;
      if (publications > 1)
        throw new Error(`Expected zero or one element, got ${publications}`);
      const subfolders = db
        .query(
          "SELECT id FROM DashboardFolder WHERE workspaceId = ? AND parentFolderId IS NOT NULL",
        )
        .all(where.id).length;
      if (subfolders > 0)
        throw new Error("The change would violate the relation 'ParentChild'");
      db.run("DELETE FROM Workspace WHERE id = ?", [where.id]);
    },
  },
  pendingWorkspaceCleanup: prisma.pendingWorkspaceCleanup,
};

mock.module("@typebot.io/prisma", () => ({ default: prisma }));
process.env.SKIP_ENV_CHECK = "true";
const { env: originalEnv } = await import("@typebot.io/env");
mock.module("@typebot.io/env", () => ({ env }));
mock.module("@typebot.io/lib/s3/isS3Configured", () => ({
  isS3Configured: () => Boolean(env.S3_ENDPOINT),
}));
afterAll(() => {
  mock.module("@typebot.io/env", () => ({ env: originalEnv }));
});
mock.module("@typebot.io/lib/s3/initClient", () => ({
  initClient: () => ({
    listObjectsV2: async function* (_: string, prefix: string) {
      if (prefix === failingPrefix) throw new Error("Failed listing files");
      for (const name of files) if (name.startsWith(prefix)) yield { name };
    },
    removeObject: async (_: string, name: string) => {
      if (name === failingObject) throw new Error("File unavailable");
      files.delete(name);
    },
  }),
}));
class Stripe {
  webhooks = {
    constructEvent: (body: string) => JSON.parse(body),
  };
  customers = {
    retrieve: async () => {
      if (deleteDuringPaymentLookup) await remove();
      return { invoice_settings: { default_payment_method: "payment" } };
    },
  };
  subscriptions = {
    list: ({ customer, status }: { customer: string; status?: string }) =>
      status === "active"
        ? { data: [] }
        : (async function* () {
            for (const id of subscriptions)
              if (id.startsWith(customer)) yield { id };
          })(),
    create: async ({ customer }: { customer: string }) => {
      if (!deleteDuringPaymentLookup) await remove();
      subscriptions.add(`${customer}-reactivated`);
    },
    cancel: async (id: string) => {
      if (id === failingSubscription) throw new Error("Cancellation failed");
      subscriptions.delete(id);
    },
  };
}
const reportedErrors: unknown[] = [];
mock.module("@sentry/bun", () => ({
  withScope: (run: (scope: object) => void) =>
    run({ setTags: () => {}, setExtras: () => {} }),
  captureException: (error: unknown) => reportedErrors.push(error),
}));
mock.module("stripe", () => ({ default: Stripe, Stripe }));
mock.module("@typebot.io/telemetry/trackEvents", () => ({
  trackEvents: async () => {},
}));

const { handleStripeWebhook } = await import(
  "@typebot.io/billing/api/handleStripeWebhook"
);
const checkout = (customer: string, workspaceId = "target", custom = false) =>
  handleStripeWebhook({
    input: {
      headers: { "stripe-signature": "test" },
      body: JSON.stringify({
        type: "checkout.session.completed",
        data: {
          object: {
            customer,
            metadata: custom
              ? { claimableCustomPlanId: "custom-plan" }
              : { workspaceId, plan: "PRO" },
          },
        },
      }),
    },
  });

const { handleDeleteWorkspace } = await import("./handleDeleteWorkspace");
const { retryWorkspaceCleanups } = await import(
  "@typebot.io/workspaces/application/retryWorkspaceCleanups"
);
const { cancelDeletedWorkspaceSubscriptions } = await import(
  "@typebot.io/billing/helpers/cancelDeletedWorkspaceSubscriptions"
);
const { removeWorkspaceObjectsOrThrow } = await import(
  "@typebot.io/lib/s3/removeObjectsRecursively"
);
const retry = () =>
  retryWorkspaceCleanups({
    cancelSubscriptions: cancelDeletedWorkspaceSubscriptions,
    removeObjects: removeWorkspaceObjectsOrThrow,
  });
const remove = (id = "admin", workspaceId = "target") =>
  handleDeleteWorkspace({
    input: { workspaceId },
    context: { user: { id, email: "admin@example.com" } },
  });

const count = (table: string) =>
  db
    .query<{ total: number }, []>(`SELECT COUNT(*) AS total FROM ${table}`)
    .get()?.total ?? 0;
const databaseUrl = process.env.DATABASE_URL;
const rpcSecret = process.env.WORKFLOWS_RPC_SECRET;
const rpcUrl = process.env.WORKFLOWS_RPC_URL;
const builderUrl = process.env.NEXTAUTH_URL;
const { POST: cancelSubscriptions } = await import(
  "@/app/api/internal/workspaces/cancel-subscriptions/route"
);
const { requestSubscriptionCancellation } = await import(
  "@typebot.io/workspaces/workflows/requestSubscriptionCancellation"
);
const { WorkflowSentryConfig } = await import(
  "@typebot.io/telemetry/reportWorkflowFailureToSentry"
);
const { DeleteWorkspaceWorkflow } = await import(
  "@typebot.io/workspaces/workflows/deleteWorkspaceWorkflow"
);
const { deleteWorkspaceWorkflowLayer } = await import(
  "@typebot.io/workspaces/workflows/deleteWorkspaceWorkflowLayer"
);
const { dispatchPendingWorkspaceDeletions } = await import(
  "@typebot.io/workspaces/workflows/dispatchPendingWorkspaceDeletions"
);

const expectPendingCheckoutWindow = () => {
  expect(pending).toMatchObject({
    requestedById: null,
    stripeIds: [],
    hasFilesToDelete: false,
  });
  expect(pending?.claimedUntil?.getTime()).toBeGreaterThan(Date.now());
};

describe("workspace deletion", () => {
  beforeEach(() => {
    env.S3_FILE_DELETION_HOLD_WORKSPACE_IDS = "";
    process.env.DATABASE_URL = "mysql://local";
    delete process.env.WORKFLOWS_RPC_SECRET;
    delete process.env.WORKFLOWS_RPC_URL;
    pending = null;
    restricted = false;
    failBatch = undefined;
    batch = 0;
    failScheduling = false;
    deleteDuringPaymentLookup = false;
    failingObject = undefined;
    failingPrefix = undefined;
    failingSubscription = undefined;
    env.STRIPE_SECRET_KEY = env.S3_ENDPOINT = "test";
    reportedErrors.length = 0;
    subscriptions.clear();
    files.clear();
    for (const id of ["target", "other"]) {
      subscriptions.add(`${id}-sub`);
      files.add(`public/workspaces/${id}/asset`);
      files.add(`private/workspaces/${id}/asset`);
    }
    db = new Database(":memory:");
    db.exec(`
      CREATE TABLE Workspace(id TEXT PRIMARY KEY, stripeId TEXT, isSuspended INTEGER DEFAULT 0);
      CREATE TABLE MemberInWorkspace(workspaceId TEXT, userId TEXT, role TEXT);
      CREATE TABLE Typebot(id TEXT PRIMARY KEY, workspaceId TEXT, isArchived INTEGER);
      CREATE TABLE Result(id TEXT PRIMARY KEY, typebotId TEXT, isArchived INTEGER);
      CREATE INDEX byBot ON Result(typebotId);
      INSERT INTO Workspace(id,stripeId) VALUES ('target', 'target'), ('other', 'other');
      INSERT INTO MemberInWorkspace VALUES ('target','admin','ADMIN'), ('target','member','MEMBER'), ('target','guest','GUEST');
      INSERT INTO Typebot VALUES ('safe','other',0);
      INSERT INTO Result VALUES ('safe','safe',0);
      WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i+1 FROM n WHERE i<204)
        INSERT INTO Typebot SELECT i,'target',i%2 FROM n;
      ALTER TABLE Typebot ADD COLUMN publicId TEXT DEFAULT 'public';
      CREATE TABLE PublicTypebot(id TEXT PRIMARY KEY, typebotId TEXT);
      CREATE TABLE DashboardFolder(id TEXT PRIMARY KEY, workspaceId TEXT, parentFolderId TEXT);
      INSERT INTO DashboardFolder VALUES ('safe-parent','other',NULL),('safe-child','other','safe-parent');
      CREATE TABLE RuntimeMediaIdCache(publicTypebotId TEXT);
      CREATE INDEX media ON RuntimeMediaIdCache(publicTypebotId);
      INSERT INTO PublicTypebot VALUES ('target-public','0'),('safe-public','safe');
      INSERT INTO RuntimeMediaIdCache VALUES ('safe-public');
    `);
    for (const table of childTables)
      db.exec(`CREATE TABLE ${table}(resultId TEXT);
        CREATE INDEX ix${table} ON ${table}(resultId);
        INSERT INTO ${table} VALUES ('safe');`);
  });
  afterEach(() => {
    db.close();
    if (builderUrl) process.env.NEXTAUTH_URL = builderUrl;
    else delete process.env.NEXTAUTH_URL;
    if (rpcSecret) process.env.WORKFLOWS_RPC_SECRET = rpcSecret;
    else delete process.env.WORKFLOWS_RPC_SECRET;
    if (rpcUrl) process.env.WORKFLOWS_RPC_URL = rpcUrl;
    else delete process.env.WORKFLOWS_RPC_URL;
    if (databaseUrl) process.env.DATABASE_URL = databaseUrl;
    else delete process.env.DATABASE_URL;
  });

  it("authorizes only the current workflow's pending customer after purging the workspace", async () => {
    process.env.WORKFLOWS_RPC_SECRET = "synthetic";
    process.env.WORKFLOWS_RPC_URL = "http://127.0.0.1:1/rpc";
    await remove();
    if (!pending?.workflowId) throw new Error("Missing durable request");
    const request = { workspaceId: "target", workflowId: pending.workflowId };
    let tamper = false;
    using server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: async (req) => {
        if (!tamper) return cancelSubscriptions(req);
        return cancelSubscriptions(
          new Request(req.url, {
            method: "POST",
            headers: req.headers,
            body: (await req.text()) + " ",
          }),
        );
      },
    });
    process.env.NEXTAUTH_URL = server.url.origin;
    await expect(
      requestSubscriptionCancellation("target", request),
    ).rejects.toThrow("409");
    db.run("DELETE FROM Workspace WHERE id = 'target'");
    const unsigned = await fetch(server.url, {
      method: "POST",
      body: JSON.stringify({
        ...request,
        stripeId: "target",
        issuedAt: Date.now(),
      }),
    });
    expect(unsigned.status).toBe(401);
    tamper = true;
    await expect(
      requestSubscriptionCancellation("target", request),
    ).rejects.toThrow("401");
    tamper = false;
    await expect(
      requestSubscriptionCancellation("target", {
        ...request,
        workflowId: "stale",
      }),
    ).rejects.toThrow("409");
    subscriptions.add("unrelated-sub");
    await expect(
      requestSubscriptionCancellation("unrelated", request),
    ).rejects.toThrow("409");
    expect([...subscriptions]).toEqual([
      "target-sub",
      "other-sub",
      "unrelated-sub",
    ]);
    await requestSubscriptionCancellation("target", request);
    expect([...subscriptions]).toEqual(["other-sub", "unrelated-sub"]);
  });

  it("keeps billing pending across an unavailable Builder and retries the signed callback", async () => {
    process.env.WORKFLOWS_RPC_SECRET = "synthetic";
    process.env.WORKFLOWS_RPC_URL = "http://127.0.0.1:1/rpc";
    await remove();
    if (!pending) throw new Error("Missing durable request");
    let available = false;
    using builder = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: (req) => {
        if (!available) return new Response("Old Builder");
        if (
          new URL(req.url).pathname !==
          "/api/internal/workspaces/cancel-subscriptions"
        )
          return new Response(null, { status: 404 });
        return cancelSubscriptions(req);
      },
    });
    process.env.NEXTAUTH_URL = builder.url.origin;
    const { purgeWorkspace } = await import(
      "@typebot.io/workspaces/infrastructure/purgeWorkspace"
    );
    const { finishWorkspaceCleanup } = await import(
      "@typebot.io/workspaces/application/finishWorkspaceCleanup"
    );
    await purgeWorkspace(pending);
    const finish = async () => {
      if (!pending) throw new Error("Missing cleanup");
      return Effect.runPromise(
        finishWorkspaceCleanup(pending, {
          cancelSubscriptions: requestSubscriptionCancellation,
          removeObjects: removeWorkspaceObjectsOrThrow,
        }),
      );
    };
    await expect(finish()).rejects.toThrow("Workspace cleanup failed");
    expect(pending).toMatchObject({
      stripeIds: ["target"],
      hasFilesToDelete: false,
    });
    expect([...subscriptions]).toEqual(["target-sub", "other-sub"]);
    available = true;
    await finish();
    expect(pending).toMatchObject({ stripeIds: [], hasFilesToDelete: false });
    expect([...subscriptions]).toEqual(["other-sub"]);
    subscriptions.add("target-reactivated");
    pending.stripeRecheckAt = new Date(0);
    await finish();
    expect([...subscriptions]).toEqual(["other-sub"]);
    expect(pending.stripeIdToRecheck).toBeNull();
  });

  it("recovers a lost RPC, resumes each failed activity and handles late checkouts", async () => {
    process.env.WORKFLOWS_RPC_SECRET = "synthetic";
    process.env.WORKFLOWS_RPC_URL = "http://127.0.0.1:1/rpc";
    db.run("INSERT INTO Result VALUES ('mine','0',0)");
    await expect(remove("member")).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(pending).toBeNull();
    await expect(remove()).resolves.toEqual({
      message: "Workspace deletion scheduled",
    });
    const workflowId = pending?.workflowId;
    if (!workflowId) throw new Error("Missing durable request");
    await expect(remove("member")).rejects.toMatchObject({ code: "NOT_FOUND" });
    await retry();
    expect(count("MemberInWorkspace")).toBe(0);
    expect(
      db.query("SELECT id FROM Typebot WHERE publicId IS NOT NULL").all(),
    ).toEqual([{ id: "safe" }]);
    expect(count("Result")).toBe(2);
    expect(subscriptions.size).toBe(2);
    failBatch = 1;
    failingPrefix = "private/workspaces/target/";
    const worker = deleteWorkspaceWorkflowLayer({
      cancelSubscriptions: cancelDeletedWorkspaceSubscriptions,
      removeObjects: removeWorkspaceObjectsOrThrow,
    }).pipe(
      Layer.provideMerge(WorkflowEngine.layerMemory),
      Layer.provide(Layer.succeed(WorkflowSentryConfig, { isEnabled: false })),
    );
    await Effect.runPromise(
      Effect.gen(function* () {
        yield* TestClock.setTime(Date.now());
        yield* DeleteWorkspaceWorkflow.execute({
          workspaceId: "target",
          workflowId: "stale",
        });
        expect(batch).toBe(0);
        db.run(
          "INSERT INTO MemberInWorkspace VALUES ('target','late','MEMBER')",
        );
        yield* dispatchPendingWorkspaceDeletions;
        yield* TestClock.adjust("1 second");
        expect(pending?.claimedUntil).toBeNull();
        expect(count("Result")).toBe(2);
        expect(batch).toBe(1);
        expect(subscriptions.size).toBe(2);
        yield* TestClock.adjust("2 minutes");
        expect(count("Result")).toBe(1);
        expect(count("MemberInWorkspace")).toBe(0);
        expect(pending).toMatchObject({
          stripeIds: [],
          hasFilesToDelete: true,
        });
        expect([...subscriptions]).toEqual(["other-sub"]);
        subscriptions.add("target-late");
        failingPrefix = undefined;
        yield* TestClock.adjust("2 minutes");
        expect(pending).toMatchObject({
          requestedById: null,
          hasFilesToDelete: false,
        });
        expect([...subscriptions]).toEqual(["other-sub", "target-late"]);
        yield* Effect.promise(() => checkout("target"));
        expect(pending?.workflowId).not.toEqual(workflowId);
        yield* dispatchPendingWorkspaceDeletions;
        yield* TestClock.adjust("1 second");
        expect([...subscriptions]).toEqual(["other-sub"]);
        subscriptions.add("target-no-webhook");
        yield* TestClock.adjust("2 minutes");
        expect([...subscriptions]).toEqual(["other-sub"]);
        expect(pending).toMatchObject({
          stripeIdToRecheck: null,
          stripeRecheckAt: null,
        });
        yield* TestClock.adjust("8 days");
        expect(pending).toBeNull();
      }).pipe(
        Effect.provide(worker),
        Effect.provide(TestClock.layer()),
        Effect.scoped,
      ),
    );
  }, 15000);

  it("resumes a failed batch across 205 bots, 100001 results and 100001 logs on one result", async () => {
    db.exec(`WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i+1 FROM n WHERE i<100000)
      INSERT INTO Result SELECT i,i%205,i%2 FROM n;`);
    for (const table of childTables)
      db.exec(
        `INSERT INTO ${table} SELECT ${table === "Log" ? "'0'" : "id"} FROM Result WHERE id != 'safe'`,
      );
    db.run(
      "INSERT INTO RuntimeMediaIdCache SELECT 'target-public' FROM Result WHERE id != 'safe'",
    );
    failBatch = 2;
    await expect(remove()).rejects.toMatchObject({
      code: "INTERNAL_SERVER_ERROR",
    });
    expect(count("Workspace")).toBe(2);
    expect(count("Result")).toBeGreaterThan(1);
    expect(count("Result")).toBeLessThan(100002);
    expect(files.size).toBe(4);
    expect(subscriptions.size).toBe(2);
    expect(pending).toMatchObject({
      workspaceId: "target",
      stripeIds: ["target"],
    });
    expect(count("MemberInWorkspace")).toBe(0);
    expect(
      db.query("SELECT isSuspended FROM Workspace WHERE id='target'").get(),
    ).toEqual({ isSuspended: 1 });

    await retry();
    expect(db.query("SELECT id FROM Workspace").all()).toEqual([
      { id: "other" },
    ]);
    expect(db.query("SELECT id FROM Result").all()).toEqual([{ id: "safe" }]);
    expect(
      db.query("SELECT publicTypebotId FROM RuntimeMediaIdCache").all(),
    ).toEqual([{ publicTypebotId: "safe-public" }]);
    for (const table of childTables)
      expect(db.query(`SELECT resultId FROM ${table}`).all()).toEqual([
        { resultId: "safe" },
      ]);
    expect([...subscriptions]).toEqual(["other-sub"]);
    expect([...files]).toEqual([
      "public/workspaces/other/asset",
      "private/workspaces/other/asset",
    ]);
    expectPendingCheckoutWindow();
  }, 15000);

  it("deletes a workspace with several published bots and keeps the publications of others", async () => {
    db.run(
      "INSERT INTO PublicTypebot VALUES ('target-public-2','1'),('target-public-3','2')",
    );
    db.run("INSERT INTO RuntimeMediaIdCache VALUES ('target-public-2')");
    expect(await remove()).toEqual({ message: "Workspace deleted" });
    expect(db.query("SELECT id FROM Workspace").all()).toEqual([
      { id: "other" },
    ]);
    expect(db.query("SELECT id FROM PublicTypebot").all()).toEqual([
      { id: "safe-public" },
    ]);
    expect(
      db.query("SELECT publicTypebotId FROM RuntimeMediaIdCache").all(),
    ).toEqual([{ publicTypebotId: "safe-public" }]);
  });

  it("deletes a workspace with nested folders and keeps the folders of others nested", async () => {
    db.run(
      "INSERT INTO DashboardFolder VALUES ('parent','target',NULL),('child','target','parent')",
    );
    expect(await remove()).toEqual({ message: "Workspace deleted" });
    expect(db.query("SELECT id FROM Workspace").all()).toEqual([
      { id: "other" },
    ]);
    expect(
      db
        .query(
          "SELECT parentFolderId FROM DashboardFolder WHERE id = 'safe-child'",
        )
        .get(),
    ).toEqual({ parentFolderId: "safe-parent" });
  });

  it("reports a deletion to Sentry once when its quick retries are exhausted", async () => {
    process.env.WORKFLOWS_RPC_SECRET = "synthetic";
    process.env.WORKFLOWS_RPC_URL = "http://127.0.0.1:1/rpc";
    await remove();
    failingPrefix = "private/workspaces/target/";
    const worker = deleteWorkspaceWorkflowLayer({
      cancelSubscriptions: cancelDeletedWorkspaceSubscriptions,
      removeObjects: removeWorkspaceObjectsOrThrow,
    }).pipe(
      Layer.provideMerge(WorkflowEngine.layerMemory),
      Layer.provide(Layer.succeed(WorkflowSentryConfig, { isEnabled: true })),
    );
    await Effect.runPromise(
      Effect.gen(function* () {
        yield* TestClock.setTime(Date.now());
        yield* dispatchPendingWorkspaceDeletions;
        yield* TestClock.adjust("1 second");
        yield* TestClock.adjust("2 minutes");
        yield* TestClock.adjust("2 minutes");
        expect(reportedErrors).toEqual([]);
        yield* TestClock.adjust("2 minutes");
        expect(reportedErrors).toHaveLength(1);
        yield* TestClock.adjust("3 hours");
        expect(reportedErrors).toHaveLength(1);
        failingPrefix = undefined;
        yield* TestClock.adjust("1 hour");
        expect(pending?.hasFilesToDelete).toBe(false);
      }).pipe(
        Effect.provide(worker),
        Effect.provide(TestClock.layer()),
        Effect.scoped,
      ),
    );
  }, 15000);

  it.each([
    "member",
    "guest",
    "stranger",
  ])("hides the workspace from %s", async (user) => {
    db.run("INSERT INTO Result VALUES ('mine','0',0)");
    await expect(remove(user)).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(count("Result")).toBe(2);
    expect(count("Workspace")).toBe(2);
    expect(count("MemberInWorkspace")).toBe(3);
    expect(files.size).toBe(4);
    expect(subscriptions.size).toBe(2);
  });

  it.each([
    "other, target ",
    "*",
  ])("keeps access and files intact during a retention hold (%s)", async (hold) => {
    env.S3_FILE_DELETION_HOLD_WORKSPACE_IDS = hold;
    await expect(remove("member")).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(remove()).rejects.toMatchObject({ code: "CONFLICT" });
    expect(count("MemberInWorkspace")).toBe(3);
    expect(count("Workspace")).toBe(2);
    expect(files.size).toBe(4);
    expect(pending).toBeNull();
  });

  it("preserves files on a retry after the workspace itself is gone", async () => {
    failingPrefix = "public/workspaces/target/";
    await expect(remove()).rejects.toMatchObject({
      code: "INTERNAL_SERVER_ERROR",
    });
    expect(count("Workspace")).toBe(1);
    failingPrefix = undefined;
    env.S3_FILE_DELETION_HOLD_WORKSPACE_IDS = "target";
    await expect(retry()).rejects.toThrow("Workspace cleanup failed for 1");
    expect(files.has("public/workspaces/target/asset")).toBe(true);
    expect(pending).toMatchObject({ hasFilesToDelete: true });
    env.S3_FILE_DELETION_HOLD_WORKSPACE_IDS = "target-other";
    await retry();
    expect(files.has("public/workspaces/target/asset")).toBe(false);
    expectPendingCheckoutWindow();
  });

  it("checks deletion restrictions before destroying any results", async () => {
    restricted = true;
    db.run("INSERT INTO Result VALUES ('mine','0',0)");
    await expect(remove()).rejects.toMatchObject({ code: "CONFLICT" });
    expect(count("Result")).toBe(2);
  });

  it("rolls back access revocation if cleanup cannot be recorded", async () => {
    failScheduling = true;
    await expect(remove()).rejects.toThrow("Cannot persist cleanup");
    expect(count("Workspace")).toBe(2);
    expect(count("MemberInWorkspace")).toBe(3);
    expect(files.size).toBe(4);
    expect(subscriptions.size).toBe(2);
    expect(pending).toBeNull();
  });

  it("persists a checkout completed between batches before deleting the workspace", async () => {
    db.run("UPDATE Workspace SET stripeId = NULL WHERE id = 'target'");
    db.run("INSERT INTO Result VALUES ('mine','0',0)");
    failBatch = 1;
    await expect(remove()).rejects.toMatchObject({
      code: "INTERNAL_SERVER_ERROR",
    });
    expect(pending).toMatchObject({ stripeIds: [] });
    db.run("UPDATE Workspace SET stripeId = 'target' WHERE id = 'target'");
    failingSubscription = "target-sub";
    await expect(remove()).rejects.toMatchObject({
      code: "INTERNAL_SERVER_ERROR",
    });
    expect(count("Workspace")).toBe(1);
    expect(pending).toMatchObject({
      stripeIds: ["target"],
      hasFilesToDelete: false,
    });
    failingSubscription = undefined;
    await retry();
    expect([...subscriptions]).toEqual(["other-sub"]);
    expectPendingCheckoutWindow();
  });

  it("retains a customer attached by an older builder when the job has no Stripe key", async () => {
    db.run("UPDATE Workspace SET stripeId = NULL WHERE id = 'target'");
    db.run("INSERT INTO Result VALUES ('mine','0',0)");
    failBatch = 1;
    await expect(remove()).rejects.toMatchObject({
      code: "INTERNAL_SERVER_ERROR",
    });
    db.run("UPDATE Workspace SET stripeId = 'target' WHERE id = 'target'");
    env.STRIPE_SECRET_KEY = "";
    await expect(retry()).rejects.toThrow("Workspace cleanup failed for 1");
    expect(pending).toMatchObject({
      stripeIds: ["target"],
      hasFilesToDelete: false,
    });
    expect(count("Workspace")).toBe(1);
    env.STRIPE_SECRET_KEY = "test";
    await retry();
    expect([...subscriptions]).toEqual(["other-sub"]);
    expectPendingCheckoutWindow();
  });

  it("recovers both standard and custom checkouts after physical deletion and expires the references", async () => {
    await remove();
    expect(count("Workspace")).toBe(1);
    expectPendingCheckoutWindow();
    await expect(checkout("unknown", "unknown")).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    subscriptions.add("new-sub");
    subscriptions.add("custom-sub");
    failingSubscription = "new-sub";
    await expect(checkout("new")).rejects.toThrow("Workspace cleanup failed");
    expect(pending).toMatchObject({ stripeIds: ["new"] });
    await expect(checkout("custom", "target", true)).rejects.toThrow(
      "Workspace cleanup failed",
    );
    expect([...subscriptions]).toEqual(["other-sub", "new-sub"]);
    failingSubscription = undefined;
    await checkout("new");
    expect([...subscriptions]).toEqual(["other-sub"]);
    expectPendingCheckoutWindow();
    await checkout("new");
    await retry();
    expect([...subscriptions]).toEqual(["other-sub"]);
    if (!pending) throw new Error("Missing checkout references");
    pending.checkoutExpiresAt = pending.claimedUntil = new Date(0);
    await retry();
    expect(pending).toBeNull();
    await expect(checkout("new")).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("does not acknowledge an old listing after a late checkout for the same customer", async () => {
    await remove();
    failingSubscription = "late-sub";
    subscriptions.add("late-sub");
    await expect(checkout("late")).rejects.toThrow("Workspace cleanup failed");
    failingSubscription = undefined;
    await expect(
      retryWorkspaceCleanups({
        cancelSubscriptions: async () => {
          subscriptions.add("late-new");
          await checkout("late");
        },
        removeObjects: removeWorkspaceObjectsOrThrow,
      }),
    ).rejects.toThrow("Workspace cleanup failed for 1");
    expect([...subscriptions]).toEqual(["other-sub"]);
    expectPendingCheckoutWindow();
  });

  it("keeps every checkout customer and retries only failed cancellations", async () => {
    db.run("INSERT INTO Result VALUES ('mine','0',0)");
    failBatch = 1;
    await expect(remove()).rejects.toMatchObject({
      code: "INTERNAL_SERVER_ERROR",
    });
    subscriptions.add("second-sub");
    subscriptions.add("third-sub");
    await checkout("second");
    await checkout("second");
    await checkout("third");
    db.run("UPDATE Workspace SET stripeId = NULL WHERE id = 'other'");
    await checkout("other", "other");
    expect(
      db.query("SELECT stripeId FROM Workspace WHERE id = 'other'").get(),
    ).toEqual({ stripeId: "other" });
    expect(pending).toMatchObject({ stripeIds: ["target", "second", "third"] });
    failingSubscription = "second-sub";
    await expect(remove()).rejects.toMatchObject({
      code: "INTERNAL_SERVER_ERROR",
    });
    expect([...subscriptions]).toEqual(["other-sub", "second-sub"]);
    expect(pending).toMatchObject({
      stripeIds: ["second"],
      hasFilesToDelete: false,
    });
    failingSubscription = undefined;
    await retry();
    expect([...subscriptions]).toEqual(["other-sub"]);
    expectPendingCheckoutWindow();
  });

  it("keeps individual file failures retryable even when billing fails too", async () => {
    failingObject = "private/workspaces/target/asset";
    failingSubscription = "target-sub";
    await expect(remove()).rejects.toMatchObject({
      code: "INTERNAL_SERVER_ERROR",
    });
    expect(pending).toMatchObject({
      hasFilesToDelete: true,
      stripeIds: ["target"],
    });
    expect(files.size).toBe(3);
    failingObject = undefined;
    failingSubscription = undefined;
    expect(await remove()).toEqual({ message: "Workspace deleted" });
    expectPendingCheckoutWindow();
    expect(files.size).toBe(2);
    expect([...subscriptions]).toEqual(["other-sub"]);
  });

  it("retries storage alone on a standalone installation after canceling subscriptions", async () => {
    failingPrefix = "public/workspaces/target/";
    await expect(remove()).rejects.toMatchObject({
      code: "INTERNAL_SERVER_ERROR",
    });
    expect([...subscriptions]).toEqual(["other-sub"]);
    expect(files.has("private/workspaces/target/asset")).toBe(false);
    expect(pending).toMatchObject({ hasFilesToDelete: true, stripeIds: [] });
    await expect(retry()).rejects.toThrow("Workspace cleanup failed for 1");
    expect(pending).toMatchObject({ hasFilesToDelete: true, stripeIds: [] });
    await expect(remove("member")).rejects.toMatchObject({ code: "NOT_FOUND" });
    failingPrefix = undefined;
    await retry();
    expect(files.size).toBe(2);
    expectPendingCheckoutWindow();
    await expect(remove()).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("finishes file cleanup and other cancellations while retaining the failed customer", async () => {
    failingSubscription = "target-sub";
    for (let i = 0; i < 101; i++) subscriptions.add(`target-${i}`);
    await expect(remove()).rejects.toMatchObject({
      code: "INTERNAL_SERVER_ERROR",
    });
    expect([...subscriptions]).toEqual(["target-sub", "other-sub"]);
    expect(files.size).toBe(2);
    expect(pending).toMatchObject({
      hasFilesToDelete: false,
      stripeIds: ["target"],
    });
    failingSubscription = undefined;
    expect(await remove()).toEqual({ message: "Workspace deleted" });
    expect([...subscriptions]).toEqual(["other-sub"]);
    expectPendingCheckoutWindow();
  });

  it("does not cancel a customer now attached to a different workspace", async () => {
    failingSubscription = "target-sub";
    await expect(remove()).rejects.toMatchObject({
      code: "INTERNAL_SERVER_ERROR",
    });
    failingSubscription = undefined;
    db.run("UPDATE Workspace SET stripeId = 'target' WHERE id = 'other'");
    await expect(remove()).rejects.toMatchObject({
      code: "INTERNAL_SERVER_ERROR",
    });
    expect(subscriptions.has("target-sub")).toBe(true);
    expect(pending).toMatchObject({ stripeIds: ["target"] });
  });

  it("reclaims interrupted storage cleanup only after its claim expires", async () => {
    pending = {
      workspaceId: "target",
      requestedById: "admin",
      workflowId: null,
      claimableCustomPlanId: null,
      checkoutExpiresAt: new Date(0),
      stripeIds: [],
      stripeIdToRecheck: null,
      stripeRecheckAt: null,
      hasFilesToDelete: true,
      claimedUntil: new Date(Date.now() + 60_000),
    };
    db.run("DELETE FROM Workspace WHERE id = 'target'");
    await retry();
    expect(files.size).toBe(4);
    pending.claimedUntil = new Date(0);
    await retry();
    expect(files.size).toBe(2);
    expect(pending).toBeNull();
  });

  it("keeps the first checkout recoverable when deletion starts without a Stripe key", async () => {
    db.run("UPDATE Workspace SET stripeId = NULL WHERE id = 'target'");
    subscriptions.delete("target-sub");
    env.STRIPE_SECRET_KEY = "";
    expect(await remove()).toEqual({ message: "Workspace deleted" });
    expect(count("Workspace")).toBe(1);
    expectPendingCheckoutWindow();
    expect(pending?.claimableCustomPlanId).toBe("custom-plan");
    env.STRIPE_SECRET_KEY = "test";
    subscriptions.add("first-sub");
    subscriptions.add("custom-sub");
    await checkout("first");
    await checkout("custom", "target", true);
    expect([...subscriptions]).toEqual(["other-sub"]);
    expectPendingCheckoutWindow();
  });

  it.each([
    true,
    false,
  ])("prevents a charge surviving deletion during reactivation (deleted during lookup: %s)", async (duringLookup) => {
    deleteDuringPaymentLookup = duringLookup;
    if (duringLookup) failingSubscription = "target-reactivated";
    subscriptions.delete("target-sub");
    const { handleUpdateSubscription } = await import(
      "@typebot.io/billing/api/handleUpdateSubscription"
    );
    await expect(
      handleUpdateSubscription({
        input: {
          workspaceId: "target",
          plan: "PRO",
          returnUrl: "https://example.invalid",
        },
        context: { user: { id: "admin", email: "admin@example.com" } },
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(count("Workspace")).toBe(1);
    expect([...subscriptions]).toEqual(["other-sub"]);
    expectPendingCheckoutWindow();
  });

  it("recovers an interrupted reactivation from the Stripe creation event", async () => {
    await remove();
    subscriptions.add("target-reactivated");
    await handleStripeWebhook({
      input: {
        headers: { "stripe-signature": "test" },
        body: JSON.stringify({
          type: "customer.subscription.created",
          data: {
            object: {
              customer: "target",
              metadata: { reactivatedWorkspaceId: "target" },
            },
          },
        }),
      },
    });
    expect([...subscriptions]).toEqual(["other-sub"]);
    expectPendingCheckoutWindow();
  });

  it("reconciles an unreported reactivation on standalone installations", async () => {
    await remove();
    subscriptions.add("target-without-event");
    if (!pending?.stripeRecheckAt)
      throw new Error("Missing billing reconciliation");
    expect(pending.claimedUntil).toEqual(pending.stripeRecheckAt);
    await retry();
    expect(subscriptions.has("target-without-event")).toBe(true);
    pending.stripeRecheckAt = pending.claimedUntil = new Date(0);
    failingSubscription = "target-without-event";
    await expect(retry()).rejects.toThrow("Workspace cleanup failed for 1");
    expect(pending.stripeIds).toEqual(["target"]);
    failingSubscription = undefined;
    await retry();
    expect([...subscriptions]).toEqual(["other-sub"]);
    expect(pending.stripeIdToRecheck).toBeNull();
    expect(pending.claimedUntil).toEqual(pending.checkoutExpiresAt);
  });

  it("works without Stripe or S3", async () => {
    db.run("UPDATE Workspace SET stripeId = NULL WHERE id = 'target'");
    env.STRIPE_SECRET_KEY = env.S3_ENDPOINT = "";
    expect(await remove()).toEqual({ message: "Workspace deleted" });
    expect(count("Workspace")).toBe(1);
    expectPendingCheckoutWindow();
    expect(files.size).toBe(4);
    expect(subscriptions.size).toBe(2);
  });
});
