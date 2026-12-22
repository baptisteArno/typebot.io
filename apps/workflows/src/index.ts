import "./sentry";
import {
  BunClusterSocket,
  BunHttpServer,
  BunRuntime,
} from "@effect/platform-bun";
import { PgClient } from "@effect/sql-pg";
import {
  NextAuthConfig,
  WorkflowsDatabaseConfig,
  WorkflowsServerConfig,
} from "@typebot.io/config";
import { NodemailerClientLayer } from "@typebot.io/lib/nodemailer/NodemailerClient";
import { RedisClientLayer } from "@typebot.io/lib/redis/RedisClient";
import { removeWorkspaceObjectsOrThrow } from "@typebot.io/lib/s3/removeObjectsRecursively";
import { S3UploadClientLayer } from "@typebot.io/lib/s3/S3UploadClient";
import prisma from "@typebot.io/prisma";
import { PrismaClientService, PrismaService } from "@typebot.io/prisma/effect";
import { retryFileDeletions } from "@typebot.io/results/retryFileDeletions";
import { ResultsServiceLayer } from "@typebot.io/results/services/ResultsService";
import {
  ExportResultsWorkflowLayer,
  SendExportToEmailWorkflow,
  SendExportToEmailWorkflowLayer,
} from "@typebot.io/results/workflows/exportResultsWorkflow";
import {
  getExportResultsWorkflowStatusHandler,
  ResultsWorkflowsRpc,
  startExportResultsWorkflowHandler,
} from "@typebot.io/results/workflows/rpc";
import { createTelemetryLayer } from "@typebot.io/telemetry/createTelemetryLayer";
import {
  reportWorkflowFailureToSentry,
  WorkflowSentryConfig,
} from "@typebot.io/telemetry/reportWorkflowFailureToSentry";
import { TypebotServiceLayer } from "@typebot.io/typebot/services/TypebotService";
import { UsersWorkflowsRpc } from "@typebot.io/user/workflows/rpc";
import {
  StartUserOnboardingWorkflow,
  StartUserOnboardingWorkflowLayer,
} from "@typebot.io/user/workflows/startUserOnboardingWorkflow";
import { deleteWorkspaceWorkflowLayer } from "@typebot.io/workspaces/workflows/deleteWorkspaceWorkflowLayer";
import { WorkspaceDeletionDispatcher } from "@typebot.io/workspaces/workflows/dispatchPendingWorkspaceDeletions";
import { requestSubscriptionCancellation } from "@typebot.io/workspaces/workflows/requestSubscriptionCancellation";
import { WorkspacesWorkflowsRpcLayer } from "@typebot.io/workspaces/workflows/rpc";
import { Effect, Layer, Schedule } from "effect";
import { ClusterWorkflowEngine, Singleton } from "effect/unstable/cluster";
import { reportFatalCauseToSentry } from "./reportFatalCauseToSentry";
import { WorkflowsHttpServer } from "./WorkflowsHttpServer";

const WorkflowEngineLayer = ClusterWorkflowEngine.layer.pipe(
  Layer.provideMerge(BunClusterSocket.layer()),
  Layer.provideMerge(
    Layer.unwrap(
      Effect.gen(function* () {
        const config = yield* WorkflowsDatabaseConfig;
        return PgClient.layer({
          url: config.databaseUrl,
        });
      }),
    ),
  ),
);

const WorkflowLayer = Layer.mergeAll(
  deleteWorkspaceWorkflowLayer({
    cancelSubscriptions: requestSubscriptionCancellation,
    removeObjects: removeWorkspaceObjectsOrThrow,
  }),
  ExportResultsWorkflowLayer,
  SendExportToEmailWorkflowLayer,
  StartUserOnboardingWorkflowLayer,
).pipe(Layer.provideMerge(WorkflowEngineLayer));

const PrismaLayer = Layer.provide(
  PrismaService.layer,
  Layer.succeed(PrismaClientService, prisma),
);

const ResultsWorkflowsRpcLayer = ResultsWorkflowsRpc.toLayer(
  Effect.succeed({
    StartExportResultsWorkflow: (payload) =>
      startExportResultsWorkflowHandler(payload).pipe(
        Effect.tapError((error) =>
          reportWorkflowFailureToSentry(error, {
            rpc: "StartExportResultsWorkflow",
            workflow: "ExportResultsWorkflow",
            workflowId: payload.id,
            typebotId: payload.typebotId,
          }),
        ),
      ),
    GetExportResultsWorkflowStatus: getExportResultsWorkflowStatusHandler,
    SendExportToEmail: (payload) =>
      SendExportToEmailWorkflow.execute(payload, {
        discard: true,
      }).pipe(
        Effect.tapError((error) =>
          reportWorkflowFailureToSentry(error, {
            rpc: "SendExportToEmail",
            workflow: "SendExportToEmail",
            workflowId: payload.exportResultsWorkflowId,
            typebotId: payload.typebotId,
          }),
        ),
        Effect.asVoid,
      ),
  }),
);

const UsersWorkflowsRpcLayer = UsersWorkflowsRpc.toLayer(
  Effect.succeed({
    SendUserOnboardingEmail: (payload) =>
      StartUserOnboardingWorkflow.execute(payload, {
        discard: true,
      }).pipe(
        Effect.tapError((error) =>
          reportWorkflowFailureToSentry(error, {
            rpc: "SendUserOnboardingEmail",
            workflow: "StartUserOnboardingWorkflow",
            userId: payload.userId,
          }),
        ),
        Effect.asVoid,
      ),
  }),
);

const fileDeletionDispatcher = Singleton.make(
  "RetryFileDeletions",
  Effect.tryPromise(() => retryFileDeletions()).pipe(
    Effect.catchCause(() => Effect.logError("File deletion retry failed")),
    Effect.repeat(Schedule.spaced("1 minute")),
    Effect.asVoid,
  ),
);

const Main = Layer.mergeAll(
  WorkflowsHttpServer,
  WorkspaceDeletionDispatcher,
  fileDeletionDispatcher,
).pipe(
  Layer.provide(WorkspacesWorkflowsRpcLayer),
  Layer.provide(ResultsWorkflowsRpcLayer),
  Layer.provide(UsersWorkflowsRpcLayer),
  Layer.provide(WorkflowLayer),
  Layer.provide(ResultsServiceLayer),
  Layer.provide(TypebotServiceLayer),
  Layer.provide(PrismaLayer),
  Layer.provide(S3UploadClientLayer),
  Layer.provide(NodemailerClientLayer),
  Layer.provide(RedisClientLayer),
  Layer.provide(
    Layer.unwrap(
      Effect.gen(function* () {
        const config = yield* WorkflowsServerConfig;
        return BunHttpServer.layer({
          port: config.port,
          hostname: "0.0.0.0",
        });
      }),
    ),
  ),
  Layer.provide(WorkflowsDatabaseConfig.layer),
  Layer.provide(WorkflowsServerConfig.layer),
  Layer.provide(WorkflowSentryConfig.layer),
  Layer.provide(NextAuthConfig.layer),
  Layer.provide(createTelemetryLayer("workflows")),
);

const MainProgram = Layer.launch(Main).pipe(
  Effect.tapCause(reportFatalCauseToSentry),
  Effect.provide(WorkflowSentryConfig.layer),
);

BunRuntime.runMain(MainProgram);
