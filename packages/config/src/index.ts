import {
  Config,
  ConfigProvider,
  DateTime,
  Effect,
  Layer,
  Option,
  Redacted,
  ServiceMap,
} from "effect";

// Validate after redaction so serialized schema errors cannot include the raw header.
const rpcSecretConfig = (name: string) =>
  Config.redacted(name).pipe(
    Config.mapOrFail((secret) => {
      const value = Redacted.value(secret);
      if (
        !/^[ -~]+$/.test(value) ||
        value.trim() !== value ||
        value.includes(",")
      )
        return invalidRpcConfig(
          `Invalid ${name}: expected a single printable ASCII header value`,
        );
      return Effect.succeed(secret);
    }),
  );

const WorkflowsRpcClientConfigSchema = Config.all({
  rpcUrl: Config.url("WORKFLOWS_RPC_URL").pipe(Config.option),
  rpcSecret: rpcSecretConfig("WORKFLOWS_RPC_SECRET"),
});

type WorkflowsRpcClientConfigService = {
  rpcUrl: Option.Option<URL>;
  rpcSecret: Redacted.Redacted<string>;
};

export class WorkflowsRpcClientConfig extends ServiceMap.Service<
  WorkflowsRpcClientConfig,
  WorkflowsRpcClientConfigService
>()("@typebot/WorkflowsRpcClientConfig") {
  static readonly layer = Layer.effect(
    WorkflowsRpcClientConfig,
    Effect.gen(function* () {
      return WorkflowsRpcClientConfig.of(yield* WorkflowsRpcClientConfigSchema);
    }),
  );
}

const loadWorkflowsServerConfig = Effect.gen(function* () {
  const { port, rpcSecret, nextSecret, expiresAt } = yield* Config.all({
    port: Config.number("WORKFLOWS_SERVER_PORT").pipe(Config.withDefault(3000)),
    rpcSecret: rpcSecretConfig("WORKFLOWS_RPC_SECRET"),
    nextSecret: rpcSecretConfig("WORKFLOWS_RPC_NEXT_SECRET").pipe(
      Config.option,
    ),
    expiresAt: Config.string("WORKFLOWS_RPC_SECRET_EXPIRES_AT").pipe(
      Config.option,
    ),
  });

  if (Option.isNone(nextSecret) && Option.isNone(expiresAt))
    return { port, rpcSecret, rotation: undefined };

  if (
    Option.isNone(nextSecret) ||
    Option.isNone(expiresAt) ||
    Redacted.value(nextSecret.value) === Redacted.value(rpcSecret)
  )
    return yield* invalidRpcConfig(
      "RPC rotation requires a distinct WORKFLOWS_RPC_NEXT_SECRET and WORKFLOWS_RPC_SECRET_EXPIRES_AT",
    );

  const currentSecretExpiresAt = DateTime.make(expiresAt.value);
  if (
    Option.isNone(currentSecretExpiresAt) ||
    DateTime.formatIso(currentSecretExpiresAt.value) !== expiresAt.value
  )
    return yield* invalidRpcConfig(
      "WORKFLOWS_RPC_SECRET_EXPIRES_AT must use YYYY-MM-DDTHH:mm:ss.sssZ",
    );

  return {
    port,
    rpcSecret,
    rotation: {
      nextSecret: nextSecret.value,
      currentSecretExpiresAt: DateTime.toEpochMillis(
        currentSecretExpiresAt.value,
      ),
    },
  };
});

export class WorkflowsServerConfig extends ServiceMap.Service<
  WorkflowsServerConfig,
  Effect.Success<typeof loadWorkflowsServerConfig>
>()("@typebot/WorkflowsServerConfig") {
  static readonly layer = Layer.effect(
    WorkflowsServerConfig,
    loadWorkflowsServerConfig,
  );
}

const WorkflowsDatabaseConfigSchema = Config.all({
  databaseUrl: Config.redacted("WORKFLOWS_DATABASE_URL"),
});

type WorkflowsDatabaseConfigService = {
  databaseUrl: Redacted.Redacted<string>;
};

export class WorkflowsDatabaseConfig extends ServiceMap.Service<
  WorkflowsDatabaseConfig,
  WorkflowsDatabaseConfigService
>()("@typebot/WorkflowsDatabaseConfig") {
  static readonly layer = Layer.effect(
    WorkflowsDatabaseConfig,
    Effect.gen(function* () {
      return WorkflowsDatabaseConfig.of(yield* WorkflowsDatabaseConfigSchema);
    }),
  );
}

const NextAuthConfigSchema = Config.all({
  nextAuthUrl: Config.url("NEXTAUTH_URL"),
});

export class NextAuthConfig extends ServiceMap.Service<
  NextAuthConfig,
  {
    nextAuthUrl: URL;
  }
>()("@typebot/NextAuthConfig") {
  static readonly layer = Layer.effect(
    NextAuthConfig,
    Effect.gen(function* () {
      return NextAuthConfig.of(yield* NextAuthConfigSchema);
    }),
  );
}

const invalidRpcConfig = (message: string) =>
  Effect.fail(
    new Config.ConfigError(new ConfigProvider.SourceError({ message })),
  );
