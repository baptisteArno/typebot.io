import { decrypt } from "@typebot.io/credentials/decrypt";
import { whatsAppCredentialsDataSchema } from "@typebot.io/credentials/schemas";
import prisma from "@typebot.io/prisma/withReadReplica";
import { settingsSchema } from "@typebot.io/settings/schemas";
import { assertProductionEnvironment, runScript } from "./cli";

const RECENT_ACTIVITY_MS = 30 * 24 * 60 * 60 * 1000;
const WORKSPACES_PER_QUERY = 100;

const auditWhatsAppConnectionsWithoutSecret = async () => {
  assertProductionEnvironment();

  const replica = prisma.$replica();
  const connections = await replica.credentials.findMany({
    where: { type: "whatsApp" },
    select: { id: true, workspaceId: true, data: true, iv: true },
  });

  let unreadableConnections = 0;
  const connectionsWithoutSecret = new Map<
    string,
    { workspaceId: string; provider: "meta" | "360dialog" }
  >();
  const workspaceIds = new Set<string>();
  for (const { id, workspaceId, data, iv } of connections) {
    const parsedData = whatsAppCredentialsDataSchema.safeParse(
      await decrypt(data, iv).catch(() => undefined),
    );
    if (!parsedData.success) {
      unreadableConnections += 1;
      continue;
    }
    const secret =
      parsedData.data.provider === "360dialog"
        ? parsedData.data.webhookSecret
        : parsedData.data.appSecret;
    if (secret) continue;
    connectionsWithoutSecret.set(id, {
      workspaceId,
      provider: parsedData.data.provider ?? "meta",
    });
    workspaceIds.add(workspaceId);
  }

  const liveConnections = new Map<
    string,
    { workspaceId: string; hasRecentActivity: boolean }
  >();
  const pendingWorkspaceIds = [...workspaceIds];
  while (pendingWorkspaceIds.length > 0) {
    const typebots = await replica.typebot.findMany({
      where: {
        workspaceId: {
          in: pendingWorkspaceIds.splice(0, WORKSPACES_PER_QUERY),
        },
        whatsAppCredentialsId: { not: null },
        publicId: { not: null },
        isArchived: false,
        isClosed: false,
        workspace: { isSuspended: false, isQuarantined: false },
      },
      select: {
        workspaceId: true,
        whatsAppCredentialsId: true,
        publishedTypebot: { select: { settings: true, lastActivityAt: true } },
      },
    });
    for (const {
      workspaceId,
      whatsAppCredentialsId,
      publishedTypebot,
    } of typebots) {
      if (
        !whatsAppCredentialsId ||
        connectionsWithoutSecret.get(whatsAppCredentialsId)?.workspaceId !==
          workspaceId ||
        !publishedTypebot ||
        !settingsSchema.safeParse(publishedTypebot.settings).data?.whatsApp
          ?.isEnabled
      )
        continue;
      const isRecent =
        (publishedTypebot.lastActivityAt?.getTime() ?? 0) >
        Date.now() - RECENT_ACTIVITY_MS;
      liveConnections.set(whatsAppCredentialsId, {
        workspaceId,
        hasRecentActivity:
          isRecent ||
          (liveConnections.get(whatsAppCredentialsId)?.hasRecentActivity ??
            false),
      });
    }
  }

  const countByProvider = (provider: "meta" | "360dialog") => {
    const ids = [...connectionsWithoutSecret]
      .filter(([, connection]) => connection.provider === provider)
      .map(([id]) => id);
    return {
      withoutSecret: ids.length,
      withLiveBot: ids.filter((id) => liveConnections.has(id)).length,
      withLiveBotActiveLast30Days: ids.filter(
        (id) => liveConnections.get(id)?.hasRecentActivity,
      ).length,
    };
  };

  console.log(
    JSON.stringify(
      {
        connections: connections.length,
        unreadableConnections,
        meta: countByProvider("meta"),
        dialog360: countByProvider("360dialog"),
        workspacesToContact: [
          ...new Set(
            [...liveConnections.values()].map(({ workspaceId }) => workspaceId),
          ),
        ],
      },
      null,
      2,
    ),
  );
};

runScript(auditWhatsAppConnectionsWithoutSecret);
