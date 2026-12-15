import { safeKy } from "@typebot.io/lib/ky";
import { mentionfoxMcpUrl } from "../constants";
import { parseToolAnswer } from "./parseToolAnswer";

export const callMentionFox = async ({
  apiKey,
  tool,
  args,
}: {
  apiKey: string;
  tool: string;
  args: Record<string, unknown>;
}) => {
  const response = await safeKy(mentionfoxMcpUrl, {
    method: "post",
    headers: { Authorization: `Bearer ${apiKey}` },
    json: {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: tool, arguments: removeEmptyValues(args) },
    },
  }).json<unknown>();
  return parseToolAnswer(response);
};

const removeEmptyValues = (args: Record<string, unknown>) => {
  const cleaned: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(args)) {
    if (value !== undefined && value !== null && value !== "")
      cleaned[key] = value;
  }
  return cleaned;
};
