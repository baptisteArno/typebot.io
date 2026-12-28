import { timingSafeEqual } from "node:crypto";
import { WorkflowsServerConfig } from "@typebot.io/config";
import { RPC_SECRET_HEADER_KEY } from "@typebot.io/config/constants";
import { ResultsWorkflowsRpc } from "@typebot.io/results/workflows/rpc";
import { UsersWorkflowsRpc } from "@typebot.io/user/workflows/rpc";
import { WorkspacesWorkflowsRpc } from "@typebot.io/workspaces/workflows/rpc";
import { Clock, Effect, Layer, Redacted } from "effect";
import {
  Headers,
  HttpMiddleware,
  HttpRouter,
  HttpServerRequest,
  HttpServerResponse,
} from "effect/unstable/http";
import { RpcSerialization, RpcServer } from "effect/unstable/rpc";

const AuthMiddleware = HttpRouter.middleware(
  Effect.gen(function* () {
    const { rpcSecret, rotation } = yield* WorkflowsServerConfig;

    return Effect.fn(function* (httpEffect) {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const secret = request.headers[RPC_SECRET_HEADER_KEY];
      const now = yield* Clock.currentTimeMillis;
      const generation =
        rotation && matchesRpcSecret(secret, rotation.nextSecret)
          ? "next"
          : (!rotation || now < rotation.currentSecretExpiresAt) &&
              matchesRpcSecret(secret, rpcSecret)
            ? "current"
            : "rejected";

      yield* Effect.annotateCurrentSpan("rpc.secret.generation", generation);
      if (generation === "rejected")
        return yield* HttpServerResponse.json(
          {
            error: "Unauthorized",
            message: "Missing or invalid authorization header",
          },
          { status: 401 },
        );

      if (rotation)
        yield* Effect.logInfo("Workflows RPC authorized").pipe(
          Effect.annotateLogs({ "rpc.secret.generation": generation }),
        );

      // Effect RPC forwards HTTP headers to each handler in the batch.
      return yield* Effect.provideService(
        httpEffect,
        HttpServerRequest.HttpServerRequest,
        request.modify({
          headers: Headers.remove(request.headers, RPC_SECRET_HEADER_KEY),
        }),
      );
    });
  }),
).layer;

const RpcRoute = RpcServer.layerHttp({
  group: ResultsWorkflowsRpc.merge(UsersWorkflowsRpc).merge(
    WorkspacesWorkflowsRpc,
  ),
  path: "/rpc",
  protocol: "http",
}).pipe(
  Layer.provide(AuthMiddleware),
  Layer.provide(RpcSerialization.layerNdjson),
);

const HealthRoute = HttpRouter.add(
  "GET",
  "/healthz",
  HttpServerResponse.json({
    status: "ok",
    timestamp: new Date().toISOString(),
  }),
);

export const WorkflowsHttpServer = HttpRouter.serve(
  Layer.mergeAll(HealthRoute, RpcRoute),
  {
    disableLogger: true,
    // The Effect logger numbers its span names per application of the
    // middleware, and each new name becomes a new field in the log backend.
    middleware: (httpEffect) =>
      Effect.suspend(() => HttpMiddleware.logger(httpEffect)),
  },
).pipe(
  Layer.updateService(Headers.CurrentRedactedNames, (names) => [
    ...names,
    RPC_SECRET_HEADER_KEY,
  ]),
);

const matchesRpcSecret = (
  received: string | undefined,
  expected: Redacted.Redacted<string>,
) => {
  if (!received || received.includes(",")) return false;
  const receivedBytes = Buffer.from(received);
  const expectedBytes = Buffer.from(Redacted.value(expected));
  return (
    receivedBytes.length === expectedBytes.length &&
    timingSafeEqual(receivedBytes, expectedBytes)
  );
};
