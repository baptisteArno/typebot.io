import { expect, it } from "bun:test";
import { ConfigProvider, Effect, Exit, Layer } from "effect";
import { WorkflowsRpcClientConfig, WorkflowsServerConfig } from "./index";

const first = "synthetic-first";
const second = "synthetic-other";
const expiry = "2030-01-01T00:00:00.000Z";
const rotation = {
  WORKFLOWS_RPC_SECRET: first,
  WORKFLOWS_RPC_NEXT_SECRET: second,
  WORKFLOWS_RPC_SECRET_EXPIRES_AT: expiry,
};

it("rejects invalid HTTP secrets before the builder can expose them in fetch errors", async () => {
  for (const value of [
    "",
    " ",
    `${first}\nother`,
    `${first}🔒`,
    `${first},other`,
  ]) {
    const config = ConfigProvider.layer(
      ConfigProvider.fromUnknown({ WORKFLOWS_RPC_SECRET: value }),
    );
    const exit = await Effect.runPromiseExit(
      WorkflowsRpcClientConfig.asEffect().pipe(
        Effect.provide(WorkflowsRpcClientConfig.layer),
        Effect.provide(config),
      ),
    );
    expect(Exit.isFailure(exit)).toBe(true);
    expect(JSON.stringify(exit)).not.toContain(first);
  }
});

it("rejects missing, empty, ambiguous and incomplete credentials at startup", async () => {
  for (const env of [
    {},
    { WORKFLOWS_RPC_SECRET: "" },
    { WORKFLOWS_RPC_SECRET: "   " },
    { WORKFLOWS_RPC_SECRET: first, WORKFLOWS_RPC_NEXT_SECRET: second },
    { WORKFLOWS_RPC_SECRET: first, WORKFLOWS_RPC_SECRET_EXPIRES_AT: expiry },
    { ...rotation, WORKFLOWS_RPC_NEXT_SECRET: "" },
    { ...rotation, WORKFLOWS_RPC_NEXT_SECRET: " " },
    { ...rotation, WORKFLOWS_RPC_NEXT_SECRET: first },
    { ...rotation, WORKFLOWS_RPC_NEXT_SECRET: "one,two" },
    { ...rotation, WORKFLOWS_RPC_NEXT_SECRET: `${first}🔒` },
    { ...rotation, WORKFLOWS_RPC_SECRET: `${first}\nother` },
    { ...rotation, WORKFLOWS_RPC_SECRET_EXPIRES_AT: "invalid" },
    {
      ...rotation,
      WORKFLOWS_RPC_SECRET_EXPIRES_AT: "2030-02-31T00:00:00.000Z",
    },
    { ...rotation, WORKFLOWS_RPC_SECRET_EXPIRES_AT: "2030-01-01T00:00:00" },
    { WORKFLOWS_RPC_SECRET: first, WORKFLOWS_RPC_NEXT_SECRET: "" },
  ]) {
    const exit = await Effect.runPromiseExit(
      WorkflowsServerConfig.asEffect().pipe(Effect.provide(serverConfig(env))),
    );
    expect(Exit.isFailure(exit)).toBe(true);
    expect(JSON.stringify(exit)).not.toContain(first);
    expect(JSON.stringify(exit)).not.toContain(second);
  }
});

const serverConfig = (env: Record<string, string | undefined>) =>
  WorkflowsServerConfig.layer.pipe(
    Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown(env))),
  );
