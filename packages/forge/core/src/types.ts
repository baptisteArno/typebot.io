import type { SessionStore } from "@typebot.io/runtime-session-store";
import type { ParseVariablesOptions } from "@typebot.io/variables/parseVariables";
import type { WithoutVariables } from "@typebot.io/variables/types";
import type { JSX, SVGProps } from "react";
import type { z } from "zod";

export type UploadTemporaryFile = (
  file: Uint8Array,
  mimeType: "image/png" | "audio/mpeg",
) => Promise<string>;

export type VariableStore = {
  get: (variableId: string) => string | (string | null)[] | null | undefined;
  set: (variables: { id: string; value: unknown }[]) => void;
  parse: (value: string, options?: ParseVariablesOptions) => string;
  list: () => {
    id: string;
    name: string;
    value?: string | (string | null)[] | null | undefined;
  }[];
};

export type AsyncVariableStore = Omit<VariableStore, "set"> & {
  set: (variables: { id: string; value: unknown }[]) => Promise<void>;
};

export type LogsStore = {
  add: (
    log:
      | string
      | {
          status?: "error" | "success" | "info";
          description: string;
          details?: string;
          context?: string;
        },
  ) => void;
};

export type FunctionToExecute = {
  args: Record<string, string | number | object | null>;
  content: string;
};

type BivariantCallback<TArg, TResult> = {
  bivarianceHack(arg: TArg): TResult;
}["bivarianceHack"];

export type TurnableIntoParam<T = Record<never, never>> = {
  blockId: string;
  /**
   * If defined will be used to convert the existing block options into the new block options.
   */
  transform?: BivariantCallback<T, unknown>;
};

export type ActionHandler<
  Auth extends AuthDefinition<any> = AuthDefinition<any>,
  BaseOptions extends z.ZodObject<z.ZodRawShape> = z.ZodObject<
    Record<never, z.ZodTypeAny>
  >,
  Options extends z.ZodObject<z.ZodRawShape> = z.ZodObject<
    Record<never, z.ZodTypeAny>
  >,
> = {
  actionName: string;
  type: "action";
  server?: (params: {
    credentials: CredentialsFromAuthDef<Auth>;
    options: WithoutVariables<z.infer<BaseOptions> & z.infer<Options>>;
    variables: VariableStore;
    logs: LogsStore;
    sessionStore: SessionStore;
    uploadTemporaryFile?: UploadTemporaryFile;
  }) => Promise<void> | void;
  /**
   * Used to stream a text bubble. Will only be used if the block following the integration block is a text bubble containing the variable returned by `getStreamVariableId`.
   */
  stream?: {
    /**
     * When it returns false, `server` runs instead, so that it can log the reason and let the chat continue.
     */
    canRun?: (params: {
      credentials: CredentialsFromAuthDef<Auth>;
      options: z.infer<BaseOptions> & z.infer<Options>;
    }) => boolean;
    run: (params: {
      credentials: CredentialsFromAuthDef<Auth>;
      options: WithoutVariables<z.infer<BaseOptions> & z.infer<Options>>;
      variables: AsyncVariableStore;
      sessionStore: SessionStore;
    }) => Promise<{
      stream?: ReadableStream<any>;
      error?: {
        description: string;
        details?: string;
        context?: string;
      };
    }>;
  };
  web?: {
    displayEmbedBubble?: {
      /**
       * Used to determine the URL to be displayed as a text bubble in runtimes where the code can't be executed. (i.e. WhatsApp)
       */
      parseUrl: (params: {
        credentials: CredentialsFromAuthDef<Auth>;
        options: WithoutVariables<z.infer<BaseOptions> & z.infer<Options>>;
        variables: VariableStore;
        logs: LogsStore;
      }) => string | undefined;
      waitForEvent?: {
        parseFunction: (params: {
          credentials: CredentialsFromAuthDef<Auth>;
          options: WithoutVariables<z.infer<BaseOptions> & z.infer<Options>>;
          variables: VariableStore;
          logs: LogsStore;
        }) => FunctionToExecute;
      };
      parseInitFunction: (params: {
        credentials: CredentialsFromAuthDef<Auth>;
        options: WithoutVariables<z.infer<BaseOptions> & z.infer<Options>>;
        variables: VariableStore;
        logs: LogsStore;
      }) => FunctionToExecute;
    };
    parseFunction?: (params: {
      credentials: CredentialsFromAuthDef<Auth>;
      options: WithoutVariables<z.infer<BaseOptions> & z.infer<Options>>;
      variables: VariableStore;
      logs: LogsStore;
    }) => FunctionToExecute | undefined;
  };
};

export type ActionDefinition<
  A extends AuthDefinition<any>,
  BaseOptions extends z.ZodObject<z.ZodRawShape> = z.ZodObject<
    Record<never, z.ZodTypeAny>
  >,
  Options extends z.ZodObject<z.ZodRawShape> = z.ZodObject<
    Record<never, z.ZodTypeAny>
  >,
> = {
  name: string;
  isHidden?: boolean;
  parseBlockNodeLabel?: BivariantCallback<
    WithoutVariables<z.infer<BaseOptions> & z.infer<Options>>,
    string
  >;
  fetchers?: FetcherDefinition[];
  options?: Options;
  turnableInto?: TurnableIntoParam<z.infer<Options>>[];
  getSetVariableIds?: BivariantCallback<z.infer<Options>, string[]>;
  getStreamVariableId?: BivariantCallback<z.infer<Options>, string | undefined>;
  getEmbedSaveVariableId?: BivariantCallback<
    WithoutVariables<z.infer<BaseOptions> & z.infer<Options>>,
    string | undefined
  >;
  /**
   * Used for AI generation in the builder if enabled by the user.
   */
  aiGenerate?: {
    models:
      | {
          type: "static";
          items: string[];
        }
      | {
          type: "dynamic";
          fetcherId: string;
        };
    getModel: (params: {
      credentials: CredentialsFromAuthDef<A>;
      model: string;
    }) => any;
  };
};

type BackendFuncReturnType<T> = {
  data?: T;
  error?: {
    /**
     * Context of the error. i.e. "Fetching models", "Creating chat completion"
     */
    context?: string;
    /**
     * Description of the error. i.e. "No API key provided", "No model provided"
     */
    description: string;
    /**
     * Details of the error, is often a JSON stringified object.
     */
    details?: string;
  };
};

export type FetcherDefinition = {
  id: string;
  /**
   * List of option keys to determine if the fetcher should be re-executed whenever these options are updated.
   */
  dependencies?: string[];
};

export type FetcherHandler<
  A extends AuthDefinition<any> = AuthDefinition<any>,
  T extends object = any,
> = {
  id: string;
  type: "fetcher";
  fetch: (params: {
    credentials: CredentialsFromAuthDef<A> | undefined;
    options: T;
  }) => Promise<
    BackendFuncReturnType<(string | { label: string; value: string })[]>
  >;
};

export type OAuthDefinition = {
  type: "oauth";
  name: string;
  defaultClient?: {
    id: string;
    secret: string;
  };
  authUrl: string;
  tokenUrl: string;
  scopes: readonly string[];
  extraAuthParams?: Record<string, string>;
  defaultClientEnvKeys?: {
    id: string;
    secret: string;
  };
};

export type AuthDefinition<T extends z.ZodObject<z.ZodRawShape>> =
  | {
      type: "encryptedCredentials";
      name: string;
      schema: T;
    }
  | OAuthDefinition;

export type CredentialsFromAuthDef<A extends AuthDefinition<any>> = A extends {
  schema: infer S extends z.ZodObject<any>;
}
  ? z.infer<S>
  : {
      accessToken: string;
    };

export type BlockDefinition<
  Id extends string,
  Auth extends AuthDefinition<any>,
  BaseOptions extends z.ZodObject<any>,
> = {
  id: Id;
  name: string;
  fullName?: string;
  /**
   * Keywords used when searching for a block.
   */
  tags?: string[];
  LightLogo: (props: SVGProps<SVGSVGElement>) => JSX.Element;
  DarkLogo?: (props: SVGProps<SVGSVGElement>) => JSX.Element;
  docsUrl?: string;
  onboarding?: {
    deployedAt: Date;
    youtubeId: string;
  };
  badge?: "beta";
  auth?: Auth;
  options?: BaseOptions | undefined;
  fetchers?: FetcherDefinition[];
  actions: ActionDefinition<Auth, BaseOptions, z.ZodObject<z.ZodRawShape>>[];
};

export type FetchItemsParams<T> =
  T extends ActionDefinition<infer A, infer BaseOptions, infer Options>
    ? {
        credentials: CredentialsFromAuthDef<A>;
        options: BaseOptions & Options;
      }
    : never;
