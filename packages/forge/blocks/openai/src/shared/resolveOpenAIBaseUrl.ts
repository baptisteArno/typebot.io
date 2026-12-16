// Same fallback as the OpenAI SDK: a self-hosted instance may set
// OPENAI_BASE_URL to reach OpenAI through its own proxy, while an empty base
// URL still means OpenAI's own origin.
export const resolveOpenAIBaseUrl = (baseUrl: string | undefined) =>
  baseUrl ?? process.env.OPENAI_BASE_URL?.trim();
