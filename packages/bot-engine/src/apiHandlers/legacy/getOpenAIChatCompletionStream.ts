import { defaultOpenAIOptions } from "@typebot.io/blocks-integrations/openai/constants";
import type {
  ChatCompletionOpenAIOptions,
  OpenAICredentials,
} from "@typebot.io/blocks-integrations/openai/schema";
import type { SessionState } from "@typebot.io/chat-session/schemas";
import { decrypt } from "@typebot.io/credentials/decrypt";
import { getCredentials } from "@typebot.io/credentials/getCredentials";
import { OpenAIStream } from "@typebot.io/legacy/ai";
import { safeFetch } from "@typebot.io/lib/safeFetch";
import { isNotEmpty } from "@typebot.io/lib/utils";
import type { SessionStore } from "@typebot.io/runtime-session-store";
import { parseVariableNumber } from "@typebot.io/variables/parseVariableNumber";
import { type ClientOptions, OpenAI } from "openai";
export const getOpenAIChatCompletionStream = async (
  state: SessionState,
  options: ChatCompletionOpenAIOptions,
  messages: OpenAI.Chat.ChatCompletionMessageParam[],
  sessionStore: SessionStore,
) => {
  if (!options.credentialsId) return;
  const credentials = await getCredentials(
    options.credentialsId,
    state.workspaceId,
  );
  if (!credentials || credentials.type !== "openai") {
    console.error("Could not find credentials in database");
    return;
  }
  const { apiKey } = (await decrypt(
    credentials.data,
    credentials.iv,
  )) as OpenAICredentials["data"];

  const { typebot } = state.typebotsQueue[0];
  const temperature = parseVariableNumber(
    options.advancedSettings?.temperature,
    {
      variables: typebot.variables,
      sessionStore,
    },
  );

  const config = {
    apiKey,
    baseURL: options.baseUrl,
    fetch: safeFetch,
    defaultHeaders: {
      "api-key": apiKey,
    },
    defaultQuery: isNotEmpty(options.apiVersion)
      ? {
          "api-version": options.apiVersion,
        }
      : undefined,
  } satisfies ClientOptions;

  const openai = new OpenAI(config);

  const response = await openai.chat.completions.create({
    model: options.model ?? defaultOpenAIOptions.model,
    temperature,
    stream: true,
    messages,
  });

  return OpenAIStream(response);
};
