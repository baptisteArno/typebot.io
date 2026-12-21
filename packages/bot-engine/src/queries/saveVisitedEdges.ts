import type { Prisma } from "@typebot.io/prisma/types";
import { withResultWrite } from "./withResultWrite";

export const saveVisitedEdges = (visitedEdges: Prisma.VisitedEdge[]) => {
  const resultId = visitedEdges[0]?.resultId;
  if (!resultId) return;
  if (visitedEdges.some((item) => item.resultId !== resultId))
    throw new Error("Cannot mix chat results");
  return withResultWrite({ resultId }, (tx) =>
    tx.visitedEdge.createMany({
      data: visitedEdges,
      skipDuplicates: true,
    }),
  );
};
