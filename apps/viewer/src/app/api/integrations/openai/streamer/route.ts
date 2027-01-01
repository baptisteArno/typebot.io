import { isForgedBlockType } from "@typebot.io/blocks-core/helpers";
import { IntegrationBlockType } from "@typebot.io/blocks-integrations/constants";
import type { ChatCompletionOpenAIOptions } from "@typebot.io/blocks-integrations/openai/schema";
import { getOpenAIChatCompletionStream } from "@typebot.io/bot-engine/apiHandlers/legacy/getOpenAIChatCompletionStream";
import { parseForgedBlockOptions } from "@typebot.io/bot-engine/forge/parseForgedBlockOptions";
import { isPreviewedWithoutEditAccess } from "@typebot.io/bot-engine/helpers/isPreviewedWithoutEditAccess";
import { getSession } from "@typebot.io/chat-session/queries/getSession";
import { decrypt } from "@typebot.io/credentials/decrypt";
import { getCredentials } from "@typebot.io/credentials/getCredentials";
import type { AsyncVariableStore } from "@typebot.io/forge/types";
import { forgedBlocks } from "@typebot.io/forge-repository/definitions";
import { getBlockById } from "@typebot.io/groups/helpers/getBlockById";
import { StreamingTextResponse } from "@typebot.io/legacy/ai";
import {
  deleteSessionStore,
  getSessionStore,
} from "@typebot.io/runtime-session-store";
import { NextResponse } from "next/dist/server/web/spec-extension/response";
import OpenAI from "openai";

export const preferredRegion = "lhr1";
export const dynamic = "force-dynamic";

const responseHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate",
  Pragma: "no-cache",
};

export async function OPTIONS() {
  return new Response("ok", {
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "POST",
      "Access-Control-Expose-Headers": "Content-Length, X-JSON",
      "Access-Control-Allow-Headers": "*",
    },
  });
}

// Deprecated in favor of `/api/v1/sessions/:sessionId/streamMessage`.
export async function POST(req: Request) {
  const { sessionId, messages } = (await req.json()) as {
    messages: OpenAI.Chat.ChatCompletionMessage[] | undefined;
    sessionId: string;
  };

  if (typeof sessionId !== "string" || !sessionId)
    return NextResponse.json(
      { message: "No session ID provided" },
      { status: 400, headers: responseHeaders },
    );

  const state = (await getSession(sessionId))?.state;

  if (!state || state.whatsApp || !state.currentBlockId)
    return NextResponse.json(
      { message: "No state found" },
      { status: 400, headers: responseHeaders },
    );

  const { group, block } = getBlockById(
    state.currentBlockId,
    state.typebotsQueue[0].typebot.groups,
  );
  if (!block || !group)
    return NextResponse.json(
      { message: "Current block not found" },
      { status: 400, headers: responseHeaders },
    );

  if (!("options" in block))
    return NextResponse.json(
      { message: "Current block does not have options" },
      { status: 400, headers: responseHeaders },
    );

  if (await isPreviewedWithoutEditAccess(state))
    return NextResponse.json(
      {
        message: "This block is skipped when you preview a bot you can't edit",
      },
      { status: 403, headers: responseHeaders },
    );

  const sessionStore = getSessionStore(sessionId);
  if (block.type === IntegrationBlockType.OPEN_AI && messages) {
    try {
      const stream = await getOpenAIChatCompletionStream(
        state,
        block.options as ChatCompletionOpenAIOptions,
        messages,
        sessionStore,
      );
      deleteSessionStore(sessionId);
      if (!stream)
        return NextResponse.json(
          { message: "Could not create stream" },
          { status: 400, headers: responseHeaders },
        );

      return new StreamingTextResponse(stream, {
        headers: responseHeaders,
      });
    } catch (error) {
      if (error instanceof OpenAI.APIError) {
        const { name, status, message } = error;
        return NextResponse.json(
          { name, status, message },
          { status, headers: responseHeaders },
        );
      } else {
        throw error;
      }
    }
  }
  if (!isForgedBlockType(block.type))
    return NextResponse.json(
      { message: "Invalid forged block id" },
      { status: 400, headers: responseHeaders },
    );

  const blockDef = forgedBlocks[block.type];
  const action = blockDef?.actions.find(
    (a) => a.name === block.options?.action,
  );

  if (!action || !action.run?.stream)
    return NextResponse.json(
      { message: "This action does not have a stream function" },
      { status: 400, headers: responseHeaders },
    );

  try {
    const credentials = block.options.credentialsId
      ? await getCredentials(block.options.credentialsId, state.workspaceId)
      : null;
    if (!credentials || credentials.type !== block.type)
      return NextResponse.json(
        { message: "Could not find credentials" },
        { status: 404, headers: responseHeaders },
      );
    const decryptedCredentials = await decrypt(
      credentials.data,
      credentials.iv,
    );
    const variables: AsyncVariableStore = {
      list: () => state.typebotsQueue[0].typebot.variables,
      get: (id: string) => {
        const variable = state.typebotsQueue[0].typebot.variables.find(
          (variable) => variable.id === id,
        );
        return variable?.value;
      },
      set: async (_) => {},
    };
    const { stream } = await action.run.stream.run({
      credentials: decryptedCredentials as any,
      options: parseForgedBlockOptions(block.options, {
        variables: state.typebotsQueue[0].typebot.variables,
        sessionStore,
      }),
      variables,
      sessionStore,
    });
    deleteSessionStore(sessionId);
    if (!stream)
      return NextResponse.json(
        { message: "Could not create stream" },
        { status: 400, headers: responseHeaders },
      );

    return new StreamingTextResponse(stream, {
      headers: responseHeaders,
    });
  } catch (error) {
    if (error instanceof OpenAI.APIError) {
      const { name, status, message } = error;
      return NextResponse.json(
        { name, status, message },
        { status, headers: responseHeaders },
      );
    } else {
      throw error;
    }
  }
}
