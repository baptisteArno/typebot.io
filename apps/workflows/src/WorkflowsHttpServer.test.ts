import { expect, it } from "bun:test";
import { BunHttpServer } from "@effect/platform-bun";
import {
  WorkflowsRpcClientConfig,
  WorkflowsServerConfig,
} from "@typebot.io/config";
import { RPC_SECRET_HEADER_KEY } from "@typebot.io/config/constants";
import { RedisClient } from "@typebot.io/lib/redis/RedisClient";
import {
  EXPORT_PROGRESS_CHANNEL_PREFIX,
  ExportResultsWorkflow,
  SendExportToEmailWorkflow,
} from "@typebot.io/results/workflows/exportResultsWorkflow";
import {
  getExportResultsWorkflowStatusHandler,
  ResultsWorkflowsRpc,
  ResultsWorkflowsRpcClient,
  startExportResultsWorkflowHandler,
} from "@typebot.io/results/workflows/rpc";
import {
  UsersWorkflowsRpcClient,
  UsersWorkflowsRpcLayer,
} from "@typebot.io/user/workflows/rpc";
import { StartUserOnboardingWorkflow } from "@typebot.io/user/workflows/startUserOnboardingWorkflow";
import { DeleteWorkspaceWorkflow } from "@typebot.io/workspaces/workflows/deleteWorkspaceWorkflow";
import {
  sendDeleteWorkspaceRequest,
  WorkspacesWorkflowsRpcLayer,
} from "@typebot.io/workspaces/workflows/rpc";
import {
  ConfigProvider,
  Effect,
  Exit,
  Layer,
  Logger,
  References,
  Stream,
  Tracer,
} from "effect";
import { TestClock } from "effect/testing";
import { HttpServer } from "effect/unstable/http";
import { WorkflowEngine } from "effect/unstable/workflow";
import { WorkflowsHttpServer } from "./WorkflowsHttpServer";

const first = "synthetic-first";
const second = "synthetic-other";
const expiry = "2030-01-01T00:00:00.000Z";
const rotation = {
  WORKFLOWS_RPC_SECRET: first,
  WORKFLOWS_RPC_NEXT_SECRET: second,
  WORKFLOWS_RPC_SECRET_EXPIRES_AT: expiry,
};

it("keeps exports and onboarding working across the cutoff without forwarding or tracing credentials", async () => {
  const spans: Tracer.Span[] = [];
  const tracer = Effect.runSync(Effect.tracer);
  const workflowId = "bot:before";
  const jobs: string[] = [];
  const emails: string[] = [];
  const deletions: string[] = [];
  const worker = Layer.mergeAll(
    DeleteWorkspaceWorkflow.toLayer(({ workspaceId }) =>
      Effect.sync(() => {
        deletions.push(workspaceId);
      }),
    ),
    ExportResultsWorkflow.toLayer(({ id }) =>
      Effect.gen(function* () {
        jobs.push(id);
        yield* Effect.sleep("1 second");
        return {
          fileUrl: new URL("https://example.invalid/export.csv"),
          typebotName: "Local",
        };
      }),
    ),
    SendExportToEmailWorkflow.toLayer(({ exportResultsWorkflowId }) =>
      Effect.sync(() => {
        emails.push(exportResultsWorkflowId);
      }),
    ),
    StartUserOnboardingWorkflow.toLayer(({ userId }) =>
      Effect.sync(() => {
        emails.push(userId);
      }),
    ),
  ).pipe(Layer.provideMerge(WorkflowEngine.layerMemory));
  const results = ResultsWorkflowsRpc.toLayer(
    Effect.succeed({
      StartExportResultsWorkflow: (payload, { headers }) => {
        expect(headers[RPC_SECRET_HEADER_KEY]).toBeUndefined();
        return startExportResultsWorkflowHandler(payload);
      },
      GetExportResultsWorkflowStatus: getExportResultsWorkflowStatusHandler,
      SendExportToEmail: (payload) =>
        SendExportToEmailWorkflow.execute(payload, { discard: true }).pipe(
          Effect.asVoid,
        ),
    }),
  );
  const redis = Layer.succeed(RedisClient, {
    get: (key) =>
      Effect.succeed(
        key === `${EXPORT_PROGRESS_CHANNEL_PREFIX}${workflowId}` ? "25" : null,
      ),
    set: () => Effect.void,
    publish: () => Effect.void,
    subscribe: () => Stream.empty,
  });

  const withServer = <A, E>(
    env: Record<string, string>,
    run: (url: string) => Effect.Effect<A, E>,
  ) =>
    HttpServer.addressFormattedWith(run).pipe(
      Effect.provide(
        WorkflowsHttpServer.pipe(
          Layer.provide(results),
          Layer.provide(WorkspacesWorkflowsRpcLayer),
          Layer.provide(UsersWorkflowsRpcLayer),
          Layer.provide(redis),
          Layer.provide(serverConfig(env)),
          Layer.provideMerge(
            BunHttpServer.layer({ hostname: "127.0.0.1", port: 0 }),
          ),
        ),
      ),
    );

  const typebotId = "bot";
  const email = "test@example.invalid";
  const status = (url: string, key: string) =>
    Effect.gen(function* () {
      const client = yield* ResultsWorkflowsRpcClient;
      return yield* client.GetExportResultsWorkflowStatus({
        typebotId,
        workflowId,
      });
    }).pipe(Effect.provide(resultsClient(url, key)));

  const removeWorkspace = (url: string, key: string, workspaceId: string) =>
    sendDeleteWorkspaceRequest({ workspaceId, workflowId: "request" }).pipe(
      Effect.provide(clientConfig(url, key)),
    );
  const onboard = (url: string, key: string, userId: string) =>
    UsersWorkflowsRpcClient.use((client) =>
      client.SendUserOnboardingEmail({ userId, email }),
    ).pipe(
      Effect.provide(
        UsersWorkflowsRpcClient.layer.pipe(
          Layer.provide(clientConfig(url, key)),
        ),
      ),
    );

  const program = Effect.gen(function* () {
    yield* TestClock.setTime(Date.parse(expiry) - 1);
    yield* withServer({ WORKFLOWS_RPC_SECRET: first }, (url) =>
      Effect.gen(function* () {
        const client = yield* ResultsWorkflowsRpcClient;
        const result = yield* client.StartExportResultsWorkflow({
          typebotId,
          id: workflowId,
        });
        expect(result.workflowId).toBe(workflowId);
      }).pipe(Effect.provide(resultsClient(url, first))),
    );
    yield* withServer(rotation, (url) =>
      Effect.gen(function* () {
        expect(yield* status(url, first)).toEqual({
          status: "in_progress",
          progress: 25,
        });
        expect(yield* status(url, second)).toEqual({
          status: "in_progress",
          progress: 25,
        });
        yield* onboard(url, first, "during");
        const health = yield* Effect.promise(() => fetch(`${url}/healthz`));
        expect(health.status).toBe(200);
        yield* Effect.promise(() => health.text());
        for (const value of [
          undefined,
          "",
          "synthetic-wrong",
          `${first},${second}`,
          [first, second],
        ]) {
          yield* expectUnauthorized(url, value);
        }
        yield* TestClock.adjust("1 millis");
        yield* expectUnauthorized(url, first);
        expect(
          Exit.isFailure(yield* Effect.exit(onboard(url, first, "blocked"))),
        ).toBe(true);
        const refused = yield* Effect.exit(status(url, first));
        expect(Exit.isFailure(refused)).toBe(true);
        expect(JSON.stringify(refused)).not.toContain(first);
        expect(yield* status(url, second)).toEqual({
          status: "in_progress",
          progress: 25,
        });
      }),
    );
    yield* withServer({ WORKFLOWS_RPC_SECRET: second }, (url) =>
      Effect.gen(function* () {
        yield* expectUnauthorized(url, first);
        yield* TestClock.adjust("2 seconds");
        expect(yield* status(url, second)).toEqual({
          status: "completed",
          fileUrl: "https://example.invalid/export.csv",
        });
        yield* ResultsWorkflowsRpcClient.use((client) =>
          client.SendExportToEmail({
            exportResultsWorkflowId: workflowId,
            typebotId,
            email,
          }),
        ).pipe(Effect.provide(resultsClient(url, second)));
        expect(
          Exit.isFailure(
            yield* Effect.exit(removeWorkspace(url, first, "refused")),
          ),
        ).toBe(true);
        yield* removeWorkspace(url, second, "accepted");
        yield* removeWorkspace(url, second, "accepted");
        yield* onboard(url, second, "after");
        yield* TestClock.adjust("1 second");
      }),
    );
  });
  await Effect.runPromise(
    program.pipe(
      Effect.provide(worker),
      Effect.provide(TestClock.layer()),
      Effect.scoped,
      Effect.withTracer(
        Tracer.make({
          span(options) {
            const span = tracer.span(options);
            spans.push(span);
            return span;
          },
        }),
      ),
    ),
  );
  expect(jobs).toEqual([workflowId]);
  expect(deletions).toEqual(["accepted"]);
  expect(emails).toEqual(["during", workflowId, "after"]);
  const attributes = spans.map((span) => Object.fromEntries(span.attributes));
  expect(attributes.some((a) => a["rpc.secret.generation"] === "next")).toBe(
    true,
  );
  expect(
    attributes.some((a) => a["rpc.secret.generation"] === "rejected"),
  ).toBe(true);
  for (const value of [first, second, "synthetic-wrong"])
    expect(JSON.stringify(attributes)).not.toContain(value);
});

it("logs every request under the same span name", async () => {
  const requestSpanNames: string[][] = [];
  const logger = Logger.make(({ fiber, message }) => {
    if (String(message) !== "Sent HTTP response") return;
    requestSpanNames.push(
      fiber.getRef(References.CurrentLogSpans).map(([name]) => name),
    );
  });
  const unusedResults = ResultsWorkflowsRpc.toLayer({
    StartExportResultsWorkflow: () => Effect.die("unused"),
    GetExportResultsWorkflowStatus: () => Stream.die("unused"),
    SendExportToEmail: () => Effect.die("unused"),
  });

  await Effect.runPromise(
    HttpServer.addressFormattedWith((url) =>
      Effect.promise(async () => {
        await fetch(`${url}/healthz`);
        await fetch(`${url}/healthz`);
      }),
    ).pipe(
      Effect.provide(
        WorkflowsHttpServer.pipe(
          Layer.provide(unusedResults),
          Layer.provide(WorkspacesWorkflowsRpcLayer),
          Layer.provide(UsersWorkflowsRpcLayer),
          Layer.provide(WorkflowEngine.layerMemory),
          Layer.provide(serverConfig({ WORKFLOWS_RPC_SECRET: first })),
          Layer.provideMerge(
            BunHttpServer.layer({ hostname: "127.0.0.1", port: 0 }),
          ),
          Layer.provideMerge(Logger.layer([logger])),
        ),
      ),
      Effect.scoped,
    ),
  );

  expect(requestSpanNames).toEqual([["http.span.1"], ["http.span.1"]]);
});

const serverConfig = (env: Record<string, string | undefined>) =>
  WorkflowsServerConfig.layer.pipe(
    Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown(env))),
  );

const resultsClient = (url: string, key: string) =>
  ResultsWorkflowsRpcClient.layer.pipe(Layer.provide(clientConfig(url, key)));
const clientConfig = (url: string, key: string) =>
  WorkflowsRpcClientConfig.layer.pipe(
    Layer.provide(
      ConfigProvider.layer(
        ConfigProvider.fromUnknown({
          WORKFLOWS_RPC_URL: `${url}/rpc`,
          WORKFLOWS_RPC_SECRET: key,
        }),
      ),
    ),
  );

const expectUnauthorized = (url: string, secret?: string | string[]) =>
  Effect.promise(async () => {
    const headers = new Headers();
    for (const value of [secret].flat()) {
      if (value !== undefined) headers.append(RPC_SECRET_HEADER_KEY, value);
    }
    const response = await fetch(`${url}/rpc`, {
      method: "POST",
      headers,
    });
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({
      error: "Unauthorized",
      message: "Missing or invalid authorization header",
    });
  });
