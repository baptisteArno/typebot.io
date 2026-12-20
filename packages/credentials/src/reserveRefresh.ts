import { env } from "@typebot.io/env";
import prisma from "@typebot.io/prisma";

export class RefreshConflict extends Error {}

// Age only changes the recovery message. Never reuse a possibly consumed token.
export const needsReconnection = (reservation: string | null) => {
  if (!reservation) return false;
  const startedAt = Number(reservation.split(":")[0]);
  return !Number.isFinite(startedAt) || Date.now() - startedAt > 60_000;
};

type Owner = { userId: string } | { workspaceId: string };

export const reserveRefresh = async ({
  id,
  type,
  iv,
  data,
  owner,
}: {
  id: string;
  type: string;
  iv: string;
  data: string;
  owner: Owner;
}) => {
  const match = { id, type, iv, data };
  const reservation = `${Date.now()}:${crypto.randomUUID()}`;
  const update = async (
    refreshReservationId: string | null,
    change: { refreshReservationId: string | null; iv?: string; data?: string },
  ) => {
    // With relationMode = "prisma", updateMany can select matching IDs before
    // updating by ID alone. The comparison and update must be one statement.
    if (env.DATABASE_URL?.startsWith("mysql://")) {
      const updated =
        "userId" in owner
          ? await prisma.$executeRaw`UPDATE UserCredentials
            SET refreshReservationId=${change.refreshReservationId}, iv=${change.iv ?? iv}, data=${change.data ?? data}
            WHERE id=${id} AND BINARY id=${id} AND BINARY userId=${owner.userId}
              AND BINARY type=${type} AND BINARY data=${data} AND BINARY iv=${iv}
              AND BINARY refreshReservationId <=> ${refreshReservationId}`
          : await prisma.$executeRaw`UPDATE Credentials
            SET refreshReservationId=${change.refreshReservationId}, iv=${change.iv ?? iv}, data=${change.data ?? data}
            WHERE id=${id} AND BINARY id=${id} AND BINARY workspaceId=${owner.workspaceId}
              AND BINARY type=${type} AND BINARY data=${data} AND BINARY iv=${iv}
              AND BINARY refreshReservationId <=> ${refreshReservationId}`;
      if (updated !== 1)
        throw new RefreshConflict("Credentials changed or refresh pending");
      return;
    }
    const where = { ...match, refreshReservationId };
    const result =
      "userId" in owner
        ? await prisma.userCredentials.updateMany({
            where: { ...where, userId: owner.userId },
            data: change,
          })
        : await prisma.credentials.updateMany({
            where: { ...where, workspaceId: owner.workspaceId },
            data: change,
          });
    if (result.count !== 1)
      throw new RefreshConflict("Credentials changed or refresh pending");
  };
  // An interrupted exchange may have consumed a one-time token. Never release it on a timeout.
  await update(null, { refreshReservationId: reservation });
  return (result: { encryptedData: string; iv: string } | "reconnect") =>
    update(
      reservation,
      result === "reconnect"
        ? { refreshReservationId: "reconnect" }
        : {
            refreshReservationId: null,
            data: result.encryptedData,
            iv: result.iv,
          },
    );
};
