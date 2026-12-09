import { createPerplexity } from "@ai-sdk/perplexity";
import { safeFetch } from "@typebot.io/lib/safeFetch";

const isOfficialPerplexityHost = (baseUrl: string | undefined): boolean => {
  if (!baseUrl) return true;
  try {
    return new URL(baseUrl).hostname.toLowerCase() === "api.perplexity.ai";
  } catch {
    return false;
  }
};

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
    baseURL: baseUrl,
    ...(isOfficialPerplexityHost(baseUrl)
      ? { headers: { "X-Pplx-Integration": "typebot" } }
      : {}),
    fetch: safeFetch,
  })(modelName);
