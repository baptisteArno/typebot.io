import { getGoogleSpreadsheet } from "@typebot.io/credentials/getGoogleSpreadsheet";
import {
  badRequest,
  methodNotAllowed,
  notAuthenticated,
} from "@typebot.io/lib/api/utils";
import { isDefined } from "@typebot.io/lib/utils";
import prisma from "@typebot.io/prisma";
import type { NextApiRequest, NextApiResponse } from "next";
import { getAuthenticatedUser } from "@/features/auth/helpers/getAuthenticatedUser";
import { isReadWorkspaceFobidden } from "@/features/workspace/helpers/isReadWorkspaceFobidden";

const handler = async (req: NextApiRequest, res: NextApiResponse) => {
  const user = await getAuthenticatedUser(req, res);
  if (!user) return notAuthenticated(res);

  if (req.method === "GET") {
    const { credentialsId, workspaceId, id: spreadsheetId } = req.query;
    if (
      typeof credentialsId !== "string" ||
      !credentialsId ||
      typeof workspaceId !== "string" ||
      !workspaceId ||
      typeof spreadsheetId !== "string" ||
      !spreadsheetId
    )
      return badRequest(res);
    const workspace = await prisma.workspace.findFirst({
      where: { id: workspaceId },
      select: { id: true, members: { select: { userId: true } } },
    });
    if (
      !workspace ||
      workspace.id !== workspaceId ||
      isReadWorkspaceFobidden(workspace, user)
    )
      return res.status(404).send({ message: "Workspace not found" });
    const docResponse = await getGoogleSpreadsheet({
      credentialsId,
      spreadsheetId,
      workspaceId,
    });
    if (docResponse.type === "error")
      return res.status(404).send({ message: docResponse.log.description });

    try {
      await docResponse.spreadsheet.loadInfo();
      return res.send({
        sheets: (
          await Promise.all(
            Array.from(Array(docResponse.spreadsheet.sheetCount)).map(
              async (_, idx) => {
                const sheet = docResponse.spreadsheet.sheetsByIndex[idx];
                try {
                  await sheet.loadHeaderRow();
                } catch {
                  return;
                }
                return {
                  id: sheet.sheetId.toString(),
                  name: sheet.title,
                  columns: sheet.headerValues,
                };
              },
            ),
          )
        ).filter(isDefined),
      });
    } catch {
      return res.status(404).send({
        message:
          "Couldn't find sheet, you maybe don't have permission to read it",
      });
    }
  }
  return methodNotAllowed(res);
};

export default handler;
