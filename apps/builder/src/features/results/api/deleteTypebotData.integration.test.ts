import { expect, it, mock } from "bun:test";
import { randomUUID } from "node:crypto";

// Only ever use disposable, loopback-only Postgres and MinIO instances.
// Run this file separately, after applying migrations to the testfiles DB.
// Repeat with FILE_DELETION_PRE_MIGRATION=1 and the preceding schema in precleanup.
const beforeMigration = process.env.FILE_DELETION_PRE_MIGRATION === "1";
const ports = process.env.FILE_DELETION_TEST_PORTS?.match(/^(\d+),(\d+)$/);
it.skipIf(!ports)(
  beforeMigration
    ? "keeps implicit reads, writes and public cleanup working before migration"
    : "deletes only archived owners' files, including retries and concurrent uploads",
  async () => {
    if (!ports) throw new Error("Missing test ports");
    process.env.DATABASE_URL = `postgresql://postgres@127.0.0.1:${ports[1]}/${beforeMigration ? "precleanup" : "testfiles"}`;
    process.env.DATABASE_URL_REPLICA = process.env.DATABASE_URL;
    const bucket = `primary-${randomUUID()}`;
    const secondary = `secondary-${randomUUID()}`;
    const env = {
      S3_FILE_DELETION_HOLD_WORKSPACE_IDS: "",
      S3_ENDPOINT: "127.0.0.1",
      S3_PORT: Number(ports[2]),
      S3_SSL: false,
      S3_ACCESS_KEY: "minioadmin",
      S3_SECRET_KEY: "minioadmin",
      S3_BUCKET: bucket,
      S3_REGION: "us-east-1",
    };
    mock.module("@typebot.io/env", () => ({ env }));
    const { fileDeletionStores } = await import(
      "@typebot.io/lib/s3/fileDeletionStores"
    );
    expect(fileDeletionStores().map((s) => s.id)).toEqual([
      `http://127.0.0.1:${ports[2]}/${bucket}`,
    ]);
    expect(() => fileDeletionStores({ requireBoth: true })).toThrow(
      "Both S3 and EU R2",
    );
    Object.assign(env, { NEXTAUTH_URL: "https://app.typebot.com" });
    expect(() => fileDeletionStores()).toThrow("Both S3 and EU R2");
    Object.assign(env, { NEXTAUTH_URL: undefined });
    Object.assign(env, { S3_SSL: "false", S3_PORT: ports[2] });
    expect(fileDeletionStores().map((s) => s.id)).toEqual([
      `http://127.0.0.1:${ports[2]}/${bucket}`,
    ]);
    Object.assign(env, {
      S3_SSL: undefined,
      S3_PORT: undefined,
      S3_CLEANUP_BUCKET: secondary,
    });
    expect(() => fileDeletionStores()).toThrow("Incomplete secondary storage");
    Object.assign(env, {
      S3_CLEANUP_REGION: "auto",
      S3_CLEANUP_ENDPOINT: "test.eu.r2.cloudflarestorage.com",
      S3_CLEANUP_ACCESS_KEY: "test",
      S3_CLEANUP_SECRET_KEY: "test",
    });
    expect(fileDeletionStores({ requireBoth: true }).map((s) => s.id)).toEqual([
      `https://127.0.0.1:443/${bucket}`,
      `https://test.eu.r2.cloudflarestorage.com:443/${secondary}`,
    ]);
    Object.assign(env, {
      S3_CLEANUP_ENDPOINT: "test.r2.cloudflarestorage.com",
    });
    expect(() => fileDeletionStores({ requireBoth: true })).toThrow(
      "Both S3 and EU R2",
    );
    Object.assign(env, {
      S3_ENDPOINT: "test.R2.CLOUDFLARESTORAGE.COM",
      S3_CLEANUP_ENDPOINT: "test.eu.r2.cloudflarestorage.com",
    });
    expect(() => fileDeletionStores({ requireBoth: true })).toThrow(
      "Both S3 and EU R2",
    );
    Object.assign(env, {
      S3_ENDPOINT: "127.0.0.1",
      S3_SSL: false,
      S3_PORT: Number(ports[2]),
      S3_CLEANUP_ACCESS_KEY: undefined,
      S3_CLEANUP_SECRET_KEY: undefined,
      S3_CLEANUP_ENDPOINT: undefined,
      S3_CLEANUP_BUCKET: undefined,
      S3_CLEANUP_REGION: undefined,
    });
    const { initClient } = await import("@typebot.io/lib/s3/initClient");
    const client = initClient();
    const buckets = [bucket, secondary];
    let isStorageInvalid = false;
    mock.module("@typebot.io/lib/s3/fileDeletionStores", () => ({
      fileDeletionStores: () => {
        if (isStorageInvalid) throw new Error("Invalid storage");
        return buckets.map((bucket) => ({ id: bucket, client, bucket }));
      },
    }));
    const { default: prisma } = await import("@typebot.io/prisma");
    const { handleDeleteResults } = await import("./handleDeleteResults");
    const { handleDeleteTypebot } = await import(
      "@/features/typebot/api/handleDeleteTypebot"
    );
    const { getResultFilePrefix } = await import("./getResultFilePrefix");
    const { retryFileDeletions } = await import(
      "@typebot.io/results/retryFileDeletions"
    );
    const { recordFileDeletionAttempt } = await import(
      "@typebot.io/results/recordFileDeletionAttempt"
    );
    const { withUploadOwner } = await import(
      "@typebot.io/typebot/helpers/withUploadOwner"
    );

    const user = await prisma.user.create({
      data: { onboardingCategories: [] },
    });
    const workspace = await prisma.workspace.create({
      data: {
        name: "Test",
        members: { create: { userId: user.id, role: "ADMIN" } },
      },
    });
    const createBot = () =>
      prisma.typebot.create({
        data: {
          name: "Test",
          workspaceId: workspace.id,
          groups: [],
          edges: [],
          variables: [],
          theme: {},
          settings: {},
        },
      });
    const { id: typebotId } = await createBot();
    const { id: otherBotId } = await createBot();
    const makeResult = (bot: string) =>
      prisma.result.create({
        data: {
          typebotId: bot,
          variables: [],
          isArchived: null,
          isCompleted: false,
        },
      });
    const { id: resultId } = await makeResult(typebotId);
    const { id: thirdParty } = await makeResult(otherBotId);
    const session = await prisma.chatSession.create({
      data: { state: { typebotsQueue: [{ resultId: thirdParty }] } },
    });
    await prisma.result.update({
      where: { id: resultId },
      data: { lastChatSessionId: session.id },
    });
    const root = `workspaces/${workspace.id}/typebots/${typebotId}/`;
    const selected = `${root}results/${resultId}/`;
    const stale = [
      `private/${selected}pièce jointe.pdf`,
      `public/${selected}blocks/b/image`,
      `public/tmp/${selected}generated/audio`,
      `private/tmp/${root}results-exports/typebot-test.csv`,
    ];
    const assets = [
      `public/${root}logo`,
      `private/${root}asset`,
      `public/tmp/typebots/${typebotId}/blocks/b/preview`,
    ];
    const other = [
      `private/${root}results/${thirdParty}/attachment`,
      `public/${root}results/${thirdParty}/attachment`,
      `public/${root}results/${resultId}extra/file`,
      `public/tmp/typebots/${typebotId}extra/file`,
    ];
    const put = async (bucket: string, keys: string[]) => {
      for (const key of keys)
        await client.putObject(bucket, key, Buffer.from("test"));
    };
    const names = async (bucket: string) => {
      const keys: string[] = [];
      for await (const obj of client.listObjectsV2(bucket, "", true))
        keys.push(obj.name);
      return keys.sort();
    };
    const context = { user };
    const input = { typebotId, resultIds: [resultId, thirdParty] };
    await client.makeBucket(bucket, "us-east-1");
    await put(bucket, [...stale, ...assets, ...other]);
    await expect(
      handleDeleteResults({ input, context: { user: { id: "outsider" } } }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(
      handleDeleteTypebot({ input, context: { user: { id: "outsider" } } }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await names(bucket)).toEqual([...stale, ...assets, ...other].sort());
    expect(
      await getResultFilePrefix(user, typebotId, resultId, "pièce jointe.pdf"),
    ).toBe(`private/${selected}`);
    await expect(
      getResultFilePrefix(user, typebotId, thirdParty, "file"),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(
      getResultFilePrefix(user, typebotId, resultId, "../other"),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    env.S3_FILE_DELETION_HOLD_WORKSPACE_IDS = workspace.id;
    await expect(handleDeleteResults({ input, context })).rejects.toThrow(
      "paused for retention",
    );
    await expect(handleDeleteTypebot({ input, context })).rejects.toThrow(
      "paused for retention",
    );
    env.S3_FILE_DELETION_HOLD_WORKSPACE_IDS = "*";
    await expect(handleDeleteResults({ input, context })).rejects.toThrow(
      "paused for retention",
    );
    env.S3_FILE_DELETION_HOLD_WORKSPACE_IDS = workspace.id;
    for (const key of [stale[1], assets[2]]) {
      await expect(
        withUploadOwner(key, async () => {
          await prisma.workspace.update({
            where: { id: workspace.id },
            data: { isSuspended: true },
          });
          await put(bucket, [key]);
        }),
      ).rejects.toMatchObject({ statusCode: 403 });
      await prisma.workspace.update({
        where: { id: workspace.id },
        data: { isSuspended: false },
      });
    }
    expect(await names(bucket)).toEqual([...stale, ...assets, ...other].sort());
    env.S3_FILE_DELETION_HOLD_WORKSPACE_IDS = "";
    const { handleGetPrivateFile } = await import(
      "@typebot.io/file-input-block/api/handleGetPrivateFile"
    );
    const exportLink = () =>
      handleGetPrivateFile({
        input: { rest: stale[3].slice("private/".length) },
        context,
      });
    expect((await exportLink()).headers.location).toContain("typebot-test.csv");
    if (beforeMigration) {
      const updated = await prisma.typebot.update({
        where: { id: typebotId },
        data: { name: "Updated" },
      });
      expect(updated.name).toBe("Updated");
      const { default: read } = await import(
        "@typebot.io/prisma/withReadReplica"
      );
      const readBack = await read.workspace.findUniqueOrThrow({
        where: { id: workspace.id },
        include: { typebots: true },
      });
      expect(readBack.typebots.map((b) => b.id).sort()).toEqual(
        [typebotId, otherBotId].sort(),
      );
      await read.$disconnect();
      expect(await retryFileDeletions()).toBe(0);
      env.S3_BUCKET = secondary;
      await expect(handleDeleteResults({ input, context })).rejects.toThrow(
        "Retry this request",
      );
      env.S3_BUCKET = bucket;
      await handleDeleteResults({ input, context });
      const retained = [
        ...stale.filter((k) => !k.startsWith("public/workspaces/")),
        ...other,
      ];
      expect(await names(bucket)).toEqual([...retained, ...assets].sort());
      const ids = Array.from({ length: 1001 }, () => randomUUID()).sort();
      await prisma.result.createMany({
        data: ids.map((id) => ({
          id,
          typebotId,
          variables: [],
          isCompleted: false,
        })),
      });
      await put(bucket, [
        `public/${root}results/${ids[0]}/file`,
        `public/${root}results/${ids.at(-1)}/file`,
      ]);
      env.S3_BUCKET = secondary;
      await expect(
        handleDeleteTypebot({ input: { typebotId }, context }),
      ).rejects.toThrow("Retry this request");
      expect(
        await prisma.typebot.count({
          where: { id: typebotId, isArchived: true },
        }),
      ).toBe(1);
      env.S3_BUCKET = bucket;
      env.S3_FILE_DELETION_HOLD_WORKSPACE_IDS = workspace.id;
      await expect(
        handleDeleteTypebot({ input: { typebotId }, context }),
      ).rejects.toThrow("paused for retention");
      env.S3_FILE_DELETION_HOLD_WORKSPACE_IDS = "";
      await handleDeleteTypebot({ input: { typebotId }, context });
      expect(await names(bucket)).toEqual(
        [...retained, ...assets.slice(1)].sort(),
      );
      await expect(exportLink()).rejects.toMatchObject({ code: "FORBIDDEN" });
      await prisma.$disconnect();
      return;
    }
    // Enough rows for the deletion to need several transactions.
    await prisma.log.createMany({
      data: Array.from({ length: 5000 }, () => ({
        resultId,
        status: "error",
        description: "Test",
      })),
    });
    isStorageInvalid = true;
    await expect(handleDeleteResults({ input, context })).rejects.toThrow(
      "Invalid storage",
    );
    expect(await prisma.log.count({ where: { resultId } })).toBe(5000);
    isStorageInvalid = false;
    // Simulate an unavailable second store, then retry after the SQL commit.
    await expect(handleDeleteResults({ input, context })).rejects.toThrow(
      "File cleanup is pending",
    );
    await expect(exportLink()).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(await names(bucket)).toEqual([...assets, ...other].sort());
    expect(await prisma.chatSession.count({ where: { id: session.id } })).toBe(
      1,
    );
    expect(
      await prisma.pendingFileDeletion.count({
        where: { typebotId, recheck: false },
      }),
    ).toBe(1);
    await expect(
      getResultFilePrefix(user, typebotId, resultId, "file"),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(
      withUploadOwner(stale[1], () => put(bucket, stale)),
    ).rejects.toMatchObject({ statusCode: 403 });
    await client.makeBucket(secondary, "us-east-1");
    await put(secondary, [...stale, ...assets, ...other]);
    env.S3_FILE_DELETION_HOLD_WORKSPACE_IDS = workspace.id;
    await expect(
      retryFileDeletions({ workspaceId: workspace.id, typebotId }),
    ).rejects.toThrow("File deletion pending");
    expect(await names(secondary)).toEqual(
      [...stale, ...assets, ...other].sort(),
    );
    env.S3_FILE_DELETION_HOLD_WORKSPACE_IDS = "";
    const { id: next } = await makeResult(typebotId);
    const { resultsExportVersion } = await prisma.typebot.findUniqueOrThrow({
      where: { id: typebotId },
      select: { resultsExportVersion: true },
    });
    const current = [
      `private/${root}results/${next}/file`,
      `private/tmp/${root}results-exports/${resultsExportVersion}--typebot-test.csv`,
    ];
    for (const b of buckets) await put(b, current);
    const pending = () =>
      prisma.pendingFileDeletion.findFirstOrThrow({ where: { typebotId } });
    const firstAttempt = await pending();
    expect(firstAttempt.recheck).toBe(false);
    const beforeSuccess = Date.now();
    await handleDeleteResults({ input, context });
    for (const b of buckets)
      expect(await names(b)).toEqual([...assets, ...other, ...current].sort());

    // Both workers saw the initial attempt. A stale completion must not
    // shorten the hour allowed for in-flight uploads or consume the recheck.
    const scheduled = await pending();
    expect(scheduled.recheck).toBe(true);
    expect(scheduled.nextAttemptAt.getTime()).toBeGreaterThanOrEqual(
      beforeSuccess + 60 * 60_000,
    );
    await recordFileDeletionAttempt([firstAttempt], "failure");
    await recordFileDeletionAttempt([firstAttempt], "success");
    expect(await pending()).toEqual(scheduled);
    await put(bucket, stale);
    expect(await retryFileDeletions()).toBe(0);
    expect(await names(bucket)).toContain(stale[0]);
    await prisma.pendingFileDeletion.updateMany({
      where: { typebotId, recheck: true },
      data: { nextAttemptAt: new Date(0) },
    });
    const due = await pending();
    await recordFileDeletionAttempt([due], "failure");
    const postponed = await pending();
    await recordFileDeletionAttempt([due], "success");
    expect(await pending()).toEqual(postponed);
    await prisma.pendingFileDeletion.updateMany({
      where: { typebotId, recheck: true },
      data: { nextAttemptAt: new Date(0) },
    });
    await retryFileDeletions();
    await recordFileDeletionAttempt([due], "failure");
    expect(await names(bucket)).toEqual(
      [...assets, ...other, ...current].sort(),
    );
    expect(
      await prisma.pendingFileDeletion.count({ where: { typebotId } }),
    ).toBe(0);
    await prisma.result.createMany({
      data: Array.from({ length: 101 }, () => ({
        typebotId,
        variables: [],
        isCompleted: false,
      })),
    });
    const future = await prisma.result.create({
      data: {
        typebotId,
        variables: [],
        isCompleted: false,
        createdAt: new Date(Date.now() + 60000),
      },
    });
    const futureFile = `private/${root}results/${future.id}/file`;
    for (const b of buckets) await put(b, [futureFile]);
    await expect(
      withUploadOwner(current[0], async () => {
        await handleDeleteResults({
          input: { typebotId, deleteAll: true },
          context,
        });
        await put(bucket, [current[0]]);
      }),
    ).rejects.toMatchObject({ statusCode: 403 });
    expect(
      await prisma.result.count({ where: { typebotId, isArchived: true } }),
    ).toBe(103);
    for (const b of buckets)
      expect(await names(b)).toEqual([...assets, ...other, futureFile].sort());
    await handleDeleteTypebot({ input: { typebotId }, context });
    for (const b of buckets) expect(await names(b)).toEqual([...other].sort());
    expect(
      await prisma.result.count({
        where: { id: thirdParty, isArchived: null },
      }),
    ).toBe(1);
    expect(
      await prisma.typebot.count({
        where: { id: typebotId, isArchived: true },
      }),
    ).toBe(1);
    await prisma.$disconnect();
  },
  30000,
);
