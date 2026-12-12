import { safeKy } from "@typebot.io/lib/ky";
import { foxapisBaseUrl } from "../constants";

type Params = Record<string, string | number | undefined>;

export const callFoxApis = ({
  apiKey,
  method,
  path,
  json,
  searchParams,
}: {
  apiKey: string;
  method: "get" | "post";
  path: string;
  json?: Record<string, unknown>;
  searchParams?: Params;
}) =>
  safeKy(`${foxapisBaseUrl}${path}`, {
    method,
    headers: { Authorization: `Bearer ${apiKey}` },
    json,
    searchParams: removeEmptyValues(searchParams),
  }).json<unknown>();

const removeEmptyValues = (params: Params | undefined) => {
  if (!params) return undefined;
  const searchParams: Record<string, string | number> = {};
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== "") searchParams[key] = value;
  }
  return searchParams;
};
