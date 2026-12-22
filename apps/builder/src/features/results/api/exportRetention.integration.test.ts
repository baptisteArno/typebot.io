import { expect, it, mock } from "bun:test";
import { randomUUID } from "node:crypto";
import { Effect, Exit, Layer, Stream } from "effect";
import { WorkflowEngine } from "effect/unstable/workflow";

// Same disposable Postgres database as deleteTypebotData.integration.test.ts.
const ports = process.env.FILE_DELETION_TEST_PORTS?.match(/^(\d+),(\d+)$/);
it.skipIf(!ports || process.env.FILE_DELETION_PRE_MIGRATION === "1")(
  "withholds invalidated exports and preserves their files only while held",
  async () => {
    if (!ports) throw new Error("Missing test ports");
    process.env.DATABASE_URL = `postgresql://postgres@127.0.0.1:${ports[1]}/testfiles`;
    process.env.DATABASE_URL_REPLICA = process.env.DATABASE_URL;
    const env = { S3_FILE_DELETION_HOLD_WORKSPACE_IDS: "" };
    mock.module("@typebot.io/env", () => ({ env }));
    mock.module("@typebot.io/telemetry/reportWorkflowFailureToSentry", () => ({
      reportWorkflowFailureToSentry: () => Effect.void,
    }));
    const { default: prisma } = await import("@typebot.io/prisma");
    const { PrismaLayer } = await import("@typebot.io/prisma/layer");
    const { NextAuthConfig } = await import("@typebot.io/config");
    const { RedisClient } = await import("@typebot.io/lib/redis/RedisClient");
    const { S3UploadClient } = await import(
      "@typebot.io/lib/s3/S3UploadClient"
    );
    const { TypebotService } = await import(
      "@typebot.io/typebot/services/TypebotService"
    );
    const { ResultsService } = await import(
      "@typebot.io/results/services/ResultsService"
    );
    const { ExportResultsWorkflow, ExportResultsWorkflowLayer } = await import(
      "@typebot.io/results/workflows/exportResultsWorkflow"
    );
    const bot = await prisma.typebot.create({
      data: {
        name: "Test",
        version: "6",
        groups: [],
        edges: [],
        variables: [],
        theme: {},
        settings: {},
        workspace: { create: { name: "Test" } },
      },
    });
    for (const held of [true, false]) {
      env.S3_FILE_DELETION_HOLD_WORKSPACE_IDS = held
        ? bot.workspaceId
        : "other";
      const stored = new Set<string>();
      const uploads: string[] = [];
      const services = Layer.mergeAll(
        WorkflowEngine.layerMemory,
        TypebotService.layer.pipe(Layer.provide(PrismaLayer)),
        ResultsService.layer.pipe(Layer.provide(PrismaLayer)),
        Layer.succeed(NextAuthConfig, {
          nextAuthUrl: new URL("http://localhost:3000"),
        }),
        Layer.succeed(RedisClient, {
          get: () => Effect.succeed(null),
          set: () => Effect.void,
          publish: () => Effect.void,
          subscribe: () => Stream.empty,
        }),
        Layer.succeed(S3UploadClient, {
          uploadObject: ({ key }) =>
            Effect.promise(async () => {
              stored.add(key);
              uploads.push(key);
              await prisma.typebot.update({
                where: { id: bot.id },
                data: { resultsExportVersion: randomUUID() },
              });
            }),
          removeObject: (key) =>
            Effect.sync(() => {
              stored.delete(key);
            }),
        }),
      );
      const result = await ExportResultsWorkflow.execute({
        id: randomUUID(),
        typebotId: bot.id,
      }).pipe(
        Effect.provide(
          ExportResultsWorkflowLayer.pipe(Layer.provideMerge(services)),
        ),
        Effect.runPromiseExit,
      );
      expect(Exit.isFailure(result)).toBe(true);
      expect(uploads).toHaveLength(1);
      expect([...stored]).toEqual(held ? uploads : []);
    }
    await prisma.$disconnect();
  },
  30000,
);
