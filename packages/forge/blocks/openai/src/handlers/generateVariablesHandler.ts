import { createOpenAI } from "@ai-sdk/openai";
import { runGenerateVariables } from "@typebot.io/ai/runGenerateVariables";
import { createActionHandler } from "@typebot.io/forge";
import { safeFetch } from "@typebot.io/lib/safeFetch";
import { generateVariables } from "../actions/generateVariables";
import { clearSavedVariables } from "../shared/clearSavedVariables";
import { resolveCredentialsBaseUrl } from "../shared/resolveCredentialsBaseUrl";

export const generateVariablesHandler = createActionHandler(generateVariables, {
  server: ({ credentials, options, variables, logs }) => {
    if (credentials?.apiKey === undefined)
      return logs.add("No API key provided");

    if (options.model === undefined) return logs.add("No model provided");

    const { baseUrl, error } = resolveCredentialsBaseUrl({
      credentialsBaseUrl: credentials.baseUrl,
      blockBaseUrl: options.baseUrl,
    });
    if (error) {
      clearSavedVariables(
        variables,
        generateVariables.getSetVariableIds?.(options),
      );
      return logs.add(error);
    }

    return runGenerateVariables({
      model: createOpenAI({
        apiKey: credentials.apiKey,
        baseURL: baseUrl,
        fetch: safeFetch,
      })(options.model),
      prompt: options.prompt,
      variablesToExtract: options.variablesToExtract,
      variables,
      logs,
    });
  },
});
