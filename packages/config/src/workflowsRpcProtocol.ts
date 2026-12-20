import { Effect, Layer, Option, Redacted, Schedule } from "effect";
import { FetchHttpClient, HttpClient } from "effect/unstable/http";
import { RpcClient, RpcSerialization } from "effect/unstable/rpc";
import { RPC_SECRET_HEADER_KEY } from "./constants";
import { WorkflowsRpcClientConfig } from "./index";

const workflowsRpcRetrySchedule = Schedule.exponential("200 millis").pipe(
  Schedule.jittered,
);

export const WorkflowsRpcClientProtocolLayer = Effect.gen(function* () {
  const { rpcSecret, rpcUrl } = yield* WorkflowsRpcClientConfig;
  const client = yield* HttpClient.HttpClient;
  const rpcClient = client.pipe(
    // Inject at fetch time so Effect traces and HTTP errors never carry the secret.
    HttpClient.transformResponse(
      Effect.provideService(FetchHttpClient.RequestInit, {
        headers: { [RPC_SECRET_HEADER_KEY]: Redacted.value(rpcSecret) },
        redirect: "error",
      }),
    ),
    HttpClient.retry({
      schedule: workflowsRpcRetrySchedule,
      times: 2,
    }),
    HttpClient.filterStatusOk,
  );
  return RpcClient.layerProtocolHttp({
    url: Option.getOrElse(
      rpcUrl,
      () => new URL("http://localhost:3007/rpc"),
    ).toString(),
  }).pipe(Layer.provide(Layer.succeed(HttpClient.HttpClient, rpcClient)));
}).pipe(
  Layer.unwrap,
  Layer.provide(FetchHttpClient.layer),
  Layer.provide(RpcSerialization.layerNdjson),
);
