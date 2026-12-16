import { Effect } from "effect";
import * as Socket from "effect/unstable/socket/Socket";

export const makeOpenAIRealtimeSocket = ({
  apiKey,
  model,
}: {
  apiKey: string;
  model: string;
}) =>
  Socket.makeWebSocket(
    `${openAIRealtimeUrl}?${new URLSearchParams({ model })}`,
    {
      // A standard WebSocket can't send an Authorization header, so the key
      // goes in the subprotocol OpenAI reads instead. "Insecure" warns against
      // browsers, which would expose the key; this only runs on the server.
      protocols: ["realtime", `openai-insecure-api-key.${apiKey}`],
      openTimeout: "10 seconds",
      closeCodeIsError: (code) => code !== 1000,
    },
  ).pipe(Effect.provide(Socket.layerWebSocketConstructorGlobal));

// Fixed origin: a URL derived from a bot's options would bypass the SSRF
// policy, which only guards HTTP requests.
const openAIRealtimeUrl = "wss://api.openai.com/v1/realtime";
