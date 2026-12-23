import { defaultOpenAIOptions } from "@typebot.io/blocks-integrations/openai/constants";
import type {
  CreateSpeechOpenAIOptions,
  OpenAICredentials,
} from "@typebot.io/blocks-integrations/openai/schema";
import type { SessionState } from "@typebot.io/chat-session/schemas";
import { decrypt } from "@typebot.io/credentials/decrypt";
import { getCredentials } from "@typebot.io/credentials/getCredentials";
import { createOpenAISpeechUrl } from "@typebot.io/openai-block/shared/createOpenAISpeechUrl";
import { resolveSpeechBaseUrl } from "@typebot.io/openai-block/shared/resolveSpeechBaseUrl";
import type { SessionStore } from "@typebot.io/runtime-session-store";
import { parseVariables } from "@typebot.io/variables/parseVariables";
import { Effect, Result } from "effect";
import { uploadTemporaryFile } from "../../../../../forge/uploadTemporaryFile";
import type { ExecuteIntegrationResponse } from "../../../../../types";
import { updateVariablesInSession } from "../../../../../updateVariablesInSession";

export const createSpeechOpenAI = async (
  options: CreateSpeechOpenAIOptions,
  {
    state,
    outgoingEdgeId,
    sessionStore,
  }: {
    outgoingEdgeId?: string;
    state: SessionState;
    sessionStore: SessionStore;
  },
): Promise<ExecuteIntegrationResponse> => {
  const noCredentialsError = {
    status: "error",
    description: "Make sure to select an OpenAI account",
  };

  const variables = state.typebotsQueue[0].typebot.variables;
  const saveUrlInVariable = variables.find(
    (v) => v.id === options.saveUrlInVariableId,
  );

  if (!saveUrlInVariable) {
    return {
      outgoingEdgeId,
      logs: [
        {
          status: "error",
          description: "Could not find variable to save URL in",
        },
      ],
    };
  }

  const saveSpeechUrl = (url: string | null) =>
    updateVariablesInSession({
      newVariables: [{ ...saveUrlInVariable, value: url }],
      state,
      currentBlockId: undefined,
    }).updatedState;

  const input = parseVariables(options.input, { variables, sessionStore });
  if (!input || !options.voice) {
    return {
      outgoingEdgeId,
      newSessionState: saveSpeechUrl(null),
      logs: [
        {
          status: "error",
          description:
            "Make sure to enter an input, select a voice and select a variable to save the URL in",
        },
      ],
    };
  }

  if (!options.credentialsId) {
    return {
      outgoingEdgeId,
      newSessionState: saveSpeechUrl(null),
      logs: [noCredentialsError],
    };
  }
  const credentials = await getCredentials(
    options.credentialsId,
    state.workspaceId,
  );
  if (!credentials) {
    console.error("Could not find credentials in database");
    return {
      outgoingEdgeId,
      newSessionState: saveSpeechUrl(null),
      logs: [noCredentialsError],
    };
  }
  const { apiKey, baseUrl: credentialsBaseUrl } = (await decrypt(
    credentials.data,
    credentials.iv,
  )) as OpenAICredentials["data"];
  const { baseUrl, error } = resolveSpeechBaseUrl({
    credentialsBaseUrl,
    blockBaseUrl: options.baseUrl,
  });
  if (error)
    return {
      outgoingEdgeId,
      newSessionState: saveSpeechUrl(null),
      logs: [{ status: "error", description: error }],
    };

  const speechUrlResult = await Effect.runPromise(
    createOpenAISpeechUrl({
      uploadTemporaryFile: uploadTemporaryFile(state),
      apiKey,
      baseUrl: baseUrl ?? defaultOpenAIOptions.baseUrl,
      apiVersion: options.apiVersion,
      model: options.model,
      voice: options.voice,
      input,
    }).pipe(Effect.result),
  );

  if (Result.isFailure(speechUrlResult))
    return {
      outgoingEdgeId,
      newSessionState: saveSpeechUrl(null),
      logs: [
        {
          status: "error",
          context: "While generating speech",
          description: speechUrlResult.failure.message,
          details: speechUrlResult.failure.details,
        },
      ],
    };

  return {
    startTimeShouldBeUpdated: true,
    outgoingEdgeId,
    newSessionState: saveSpeechUrl(speechUrlResult.success),
  };
};
