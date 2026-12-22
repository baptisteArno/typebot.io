import type { SessionState } from "@typebot.io/chat-session/schemas";
import type { UploadTemporaryFile } from "@typebot.io/forge/types";
import {
  createUploadFileName,
  parseUploadPathSegment,
} from "@typebot.io/lib/s3/createUploadFilePath";
import { isS3Configured } from "@typebot.io/lib/s3/isS3Configured";
import { uploadFileToBucket } from "@typebot.io/lib/s3/uploadFileToBucket";
import { withUploadOwner } from "@typebot.io/typebot/helpers/withUploadOwner";
import { createResultIfNotExist } from "../queries/createResultIfNotExist";

export const uploadTemporaryFile = (
  state: SessionState,
): UploadTemporaryFile | undefined => {
  if (!isS3Configured()) return;
  return async (file, mimeType) => {
    const { resultId } = state.typebotsQueue[0];
    const owner = resultId
      ? (state.typebotsQueue.findLast((entry) => entry.resultId === resultId) ??
        state.typebotsQueue[0])
      : state.typebotsQueue[0];
    const bot = parseUploadPathSegment(owner.typebot.id);
    // A generator can be the first block in a chat, before its first save.
    if (resultId)
      await createResultIfNotExist({
        typebot: owner.typebot,
        resultId,
        hasStarted: owner.answers.length > 0,
        isCompleted: false,
      });
    const prefix = resultId
      ? `tmp/workspaces/${parseUploadPathSegment(state.workspaceId)}/typebots/${bot}/results/${parseUploadPathSegment(resultId)}`
      : `tmp/${state.isTemplatePreview ? "templates" : "typebots"}/${bot}`;
    const key = `${prefix}/generated/${createUploadFileName(mimeType)}`;
    return withUploadOwner(`public/${key}`, () =>
      uploadFileToBucket({ file: Buffer.from(file), key, mimeType }),
    );
  };
};
