import {
  resolveStoredUploadFileType,
  resolveUploadFileType,
} from "./createUploadFilePath";
import { resolveInlineFileType } from "./resolveInlineFileType";

export const resolveUploadContentHeaders = (fileType: string) => {
  const inlineFileType = resolveInlineFileType(fileType);
  if (inlineFileType) return { "Content-Type": inlineFileType };

  return {
    "Content-Type": resolveStoredUploadFileType(
      resolveUploadFileType(fileType),
    ),
    "Content-Disposition": "attachment",
  };
};
