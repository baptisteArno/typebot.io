import { createPerplexity } from "@ai-sdk/perplexity";
import { safeFetch } from "@typebot.io/lib/safeFetch";
import { defaultBaseUrl } from "./constants";

export const createPerplexityChatLanguageModel = ({
  apiKey,
  baseUrl,
  modelName,
}: {
  apiKey: string;
  baseUrl: string | undefined;
  modelName: string;
}) =>
  createPerplexity({
    apiKey,
    baseURL: baseUrl || undefined,
    ...(isOfficialPerplexityOrigin(baseUrl)
      ? { headers: { "X-Pplx-Integration": "typebot" } }
      : {}),
    fetch: safeFetch,
  })(modelName);

const isOfficialPerplexityOrigin = (baseUrl: string | undefined) => {
  try {
    const url = new URL(baseUrl || defaultBaseUrl);
    return url.protocol === "https:" && url.origin === defaultBaseUrl;
  } catch {
    return false;
  }
};
