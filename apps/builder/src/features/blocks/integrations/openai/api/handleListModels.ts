import { ORPCError } from "@orpc/server";
import { defaultOpenAIOptions } from "@typebot.io/blocks-integrations/openai/constants";
import type { OpenAICredentials } from "@typebot.io/blocks-integrations/openai/schema";
import { RejectedRequestORPCError } from "@typebot.io/config/orpc/RejectedRequestORPCError";
import { decrypt } from "@typebot.io/credentials/decrypt";
import { safeFetch } from "@typebot.io/lib/safeFetch";
import { isNotEmpty } from "@typebot.io/lib/utils";
import { resolveCredentialsBaseUrl } from "@typebot.io/openai-block/shared/resolveCredentialsBaseUrl";
import { resolveSpeechBaseUrl } from "@typebot.io/openai-block/shared/resolveSpeechBaseUrl";
import prisma from "@typebot.io/prisma";
import type { User } from "@typebot.io/user/schemas";
import {
  APIConnectionError,
  APIError,
  type ClientOptions,
  OpenAI,
} from "openai";
import { z } from "zod";
import { isWriteWorkspaceForbidden } from "@/features/workspace/helpers/isWriteWorkspaceForbidden";

export const listModelsInputSchema = z.object({
  credentialsId: z.string(),
  workspaceId: z.string(),
  baseUrl: z.string().optional(),
  apiVersion: z.string().optional(),
  type: z.enum(["gpt", "tts"]),
});

export const handleListModels = async ({
  input: {
    credentialsId,
    workspaceId,
    baseUrl: blockBaseUrl,
    apiVersion,
    type,
  },
  context: { user },
}: {
  input: z.infer<typeof listModelsInputSchema>;
  context: { user: Pick<User, "id" | "email"> };
}) => {
  const workspace = await prisma.workspace.findFirst({
    where: { id: workspaceId },
    select: {
      members: {
        select: {
          userId: true,
          role: true,
        },
      },
      credentials: {
        where: {
          id: credentialsId,
        },
        select: {
          id: true,
          data: true,
          iv: true,
        },
      },
    },
  });

  if (!workspace || isWriteWorkspaceForbidden(workspace, user))
    throw new ORPCError("NOT_FOUND", { message: "No workspace found" });

  const credentials = workspace.credentials.at(0);

  if (!credentials)
    throw new ORPCError("NOT_FOUND", { message: "No credentials found" });

  const data = (await decrypt(
    credentials.data,
    credentials.iv,
  )) as OpenAICredentials["data"];

  const resolvedBaseUrl = (
    type === "tts" ? resolveSpeechBaseUrl : resolveCredentialsBaseUrl
  )({
    credentialsBaseUrl: data.baseUrl,
    blockBaseUrl,
  });
  if (resolvedBaseUrl.error)
    throw new RejectedRequestORPCError("BAD_REQUEST", {
      message: resolvedBaseUrl.error,
    });
  const baseUrl = resolvedBaseUrl.baseUrl || defaultOpenAIOptions.baseUrl;

  const parsedBaseUrl = URL.canParse(baseUrl) ? new URL(baseUrl) : undefined;
  if (!parsedBaseUrl || !["http:", "https:"].includes(parsedBaseUrl.protocol))
    throw new RejectedRequestORPCError("BAD_REQUEST", {
      message: `Invalid base URL. Use a full URL such as ${defaultOpenAIOptions.baseUrl}.`,
    });

  const config = {
    apiKey: data.apiKey,
    baseURL: baseUrl,
    fetch: safeFetch,
    defaultHeaders: {
      "api-key": data.apiKey,
    },
    defaultQuery: isNotEmpty(apiVersion)
      ? {
          "api-version": apiVersion,
        }
      : undefined,
  } satisfies ClientOptions;

  const openai = new OpenAI(config);

  const models = await openai.models.list().catch((err) => {
    throw createProviderRejectionORPCError(err, parsedBaseUrl) ?? err;
  });

  return {
    models:
      models.data
        .filter((model) => model.id.includes(type))
        .sort((a, b) => b.created - a.created)
        .map((model) => model.id) ?? [],
  };
};

// The API key and base URL are the user's own: a 4xx answer, or a custom base
// URL that can't be reached or is blocked by the SSRF guard, is about their
// configuration. Failing to reach the default OpenAI API stays a server error.
const createProviderRejectionORPCError = (err: unknown, baseUrl: URL) => {
  if (err instanceof APIConnectionError) {
    if (baseUrl.origin === new URL(defaultOpenAIOptions.baseUrl).origin) return;
    // Only the host: the full URL may carry credentials in its query or user info.
    return new RejectedRequestORPCError("BAD_REQUEST", {
      message: `Couldn't reach ${baseUrl.host}. Check the base URL.`,
      cause: err,
    });
  }
  if (
    err instanceof APIError &&
    err.status !== undefined &&
    err.status >= 400 &&
    err.status < 500
  )
    return new RejectedRequestORPCError("BAD_REQUEST", {
      message: `The API rejected the request: ${err.message}`,
      cause: err,
    });
};
