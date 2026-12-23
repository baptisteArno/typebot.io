import { isOpenAIApiBaseUrl } from "./isOpenAIApiBaseUrl";

// An API key belongs to the provider its account names, so it only goes to the
// base URL saved with it. A block that still names another provider is refused
// instead of sending that provider's key to OpenAI.
export const resolveCredentialsBaseUrl = ({
  credentialsBaseUrl,
  blockBaseUrl,
}: {
  credentialsBaseUrl: string | undefined;
  blockBaseUrl: string | undefined;
}) =>
  !credentialsBaseUrl && !isOpenAIApiBaseUrl(blockBaseUrl)
    ? { baseUrl: undefined, error: blockBaseUrlError }
    : { baseUrl: credentialsBaseUrl || undefined, error: undefined };

export const blockBaseUrlError =
  "The base URL set on this block is no longer used. Set your provider's base URL on the OpenAI account in your workspace settings, such as https://api.openai.com/v1 for OpenAI.";
