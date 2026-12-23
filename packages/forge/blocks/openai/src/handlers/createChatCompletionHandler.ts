import { runChatCompletion } from "@typebot.io/ai/runChatCompletion";
import { runChatCompletionStream } from "@typebot.io/ai/runChatCompletionStream";
import { createActionHandler } from "@typebot.io/forge";
import { createChatCompletion } from "../actions/createChatCompletion";
import { isModelCompatibleWithVision } from "../helpers/isModelCompatibleWithVision";
import { clearSavedVariables } from "../shared/clearSavedVariables";
import { resolveCredentialsBaseUrl } from "../shared/resolveCredentialsBaseUrl";
import { createOpenAIChatLanguageModel } from "./createOpenAIChatLanguageModel";

export const createChatCompletionHandler = createActionHandler(
  createChatCompletion,
  {
    server: async ({
      credentials: { apiKey, baseUrl: credentialsBaseUrl },
      options,
      variables,
      logs,
      sessionStore,
    }) => {
      if (!apiKey) return logs.add("No API key provided");
      const modelName = options.model?.trim();
      if (!modelName) return logs.add("No model provided");
      if (!options.messages) return logs.add("No messages provided");
      const { baseUrl, error } = resolveCredentialsBaseUrl({
        credentialsBaseUrl,
        blockBaseUrl: options.baseUrl,
      });
      if (error) {
        clearSavedVariables(
          variables,
          createChatCompletion.getSetVariableIds?.(options),
        );
        return logs.add(error);
      }

      await runChatCompletion({
        model: createOpenAIChatLanguageModel({
          apiKey,
          baseUrl,
          modelName,
        }),
        variables,
        messages: options.messages,
        tools: options.tools,
        isVisionEnabled: isModelCompatibleWithVision(modelName),
        temperature: options.temperature,
        responseMapping: options.responseMapping,
        logs,
        sessionStore,
      });
    },
    stream: {
      canRun: ({ credentials, options }) =>
        !resolveCredentialsBaseUrl({
          credentialsBaseUrl: credentials.baseUrl,
          blockBaseUrl: options.baseUrl,
        }).error,
      run: async ({
        credentials: { apiKey, baseUrl: credentialsBaseUrl },
        options,
        variables,
        sessionStore,
      }) => {
        const context = "While streaming OpenAI chat completion";
        if (!apiKey)
          return {
            error: {
              description: "No API key provided",
              context,
            },
          };
        const modelName = options.model?.trim();
        if (!modelName)
          return {
            error: {
              description: "No model provided",
              context,
            },
          };
        if (!options.messages)
          return {
            error: {
              description: "No messages provided",
              context,
            },
          };
        const { baseUrl, error } = resolveCredentialsBaseUrl({
          credentialsBaseUrl,
          blockBaseUrl: options.baseUrl,
        });
        if (error) return { error: { description: error, context } };

        return runChatCompletionStream({
          model: createOpenAIChatLanguageModel({
            apiKey,
            baseUrl,
            modelName,
          }),
          variables,
          messages: options.messages,
          isVisionEnabled: isModelCompatibleWithVision(modelName),
          tools: options.tools,
          temperature: options.temperature,
          responseMapping: options.responseMapping,
          sessionStore,
        });
      },
    },
  },
);
