import { env } from "@typebot.io/env";
import { parseUnknownError } from "@typebot.io/lib/parseUnknownError";
import { getSafeDispatcher } from "@typebot.io/lib/ssrf/createSafeDispatcher";
import {
  validateHttpReqHeaders,
  validateHttpReqUrl,
} from "@typebot.io/lib/ssrf/validateHttpReqUrl";
import { isDefined } from "@typebot.io/lib/utils";
import type { SessionStore } from "@typebot.io/runtime-session-store";
import { Reference } from "isolated-vm";
import { parseTransferrableValue } from "./codeRunners";
import { extractVariablesFromText } from "./extractVariablesFromText";
import { parseGuessedValueType } from "./parseGuessedValueType";
import { parseVariables, parseVariableValuesInCode } from "./parseVariables";
import type { Variable } from "./schemas";

const defaultTimeout = 10 * 1000;

type Props = {
  variables: Variable[];
  body: string;
  sessionStore: SessionStore;
  args?: Record<string, unknown>;
  /**
   * "values" also resolves the variables written inside strings, templates and
   * property names, which AI functions rely on.
   */
  variablesInjectedAs?: "ids" | "values";
  /** `fetch` sends nothing and fails. */
  isFetchDisabled?: boolean;
};

export const executeFunction = async ({
  variables,
  body,
  sessionStore,
  args: initialArgs,
  variablesInjectedAs = "ids",
  isFetchDisabled = false,
}: Props) => {
  const parsedBody =
    variablesInjectedAs === "values"
      ? parseVariableValuesInCode(body, { variables, sessionStore })
      : parseVariables(body, {
          fieldToParse: "id",
          variables,
          sessionStore,
        });

  const args = (
    (variablesInjectedAs === "values"
      ? []
      : extractVariablesFromText(variables)(body).map((variable) => ({
          id: variable.id,
          value: parseGuessedValueType(variable.value),
        }))) as { id: string; value: unknown }[]
  ).concat(
    initialArgs
      ? Object.entries(initialArgs).map(([id, value]) => ({ id, value }))
      : [],
  );

  const variableUpdates = new Map<string, unknown>();

  const setVariable = (key: string, value: any) => {
    variableUpdates.set(key, value);
  };

  const context = sessionStore.getOrCreateIsolate().createContextSync();
  const jail = context.global;
  jail.setSync("global", jail.derefInto());
  context.evalClosure(
    "globalThis.setVariable = (...args) => $0.apply(undefined, args, { arguments: { copy: true }, promise: true, result: { copy: true, promise: true } })",
    [new Reference(setVariable)],
  );
  context.evalClosure(
    "globalThis.fetch = (...args) => $0.apply(undefined, args, { arguments: { copy: true }, promise: true, result: { copy: true, promise: true } })",
    [
      new Reference(async (...fetchArgs: Parameters<typeof fetch>) => {
        const [input, init] = fetchArgs;
        const request = new Request(input, init);
        const headers = {} as Record<string, string>;
        request.headers.forEach((value, key) => {
          headers[key] = value;
        });
        await validateHttpReqUrl(request.url);
        validateHttpReqHeaders(headers);
        const dispatcher = getSafeDispatcher();
        const maxRedirects = 10;
        let response = await fetch(input, {
          ...init,
          redirect: "manual",
          dispatcher,
        } as RequestInit);
        let redirectCount = 0;
        while (
          response.status >= 300 &&
          response.status < 400 &&
          response.headers.has("location")
        ) {
          if (redirectCount >= maxRedirects)
            throw new Error(
              "Too many redirects while following safe fetch chain.",
            );
          const location = new URL(
            response.headers.get("location")!,
            request.url,
          ).toString();
          await validateHttpReqUrl(location);
          response = await fetch(location, {
            ...init,
            redirect: "manual",
            dispatcher,
          } as RequestInit);
          redirectCount++;
        }
        return response.text();
      }),
    ],
  );

  // Built in the isolate: a rejection from the host that the code doesn't await
  // breaks the next context.
  if (isFetchDisabled)
    context.evalClosure(
      `globalThis.fetch = () => {
        const response = Promise.reject(new Error("Requests are disabled"));
        response.catch(() => {});
        return response;
      }`,
    );

  args.forEach(({ id, value }) => {
    jail.setSync(id, parseTransferrableValue(value));
  });
  const run = (code: string) =>
    context.evalClosure(
      `return (async function() {
		const AsyncFunction = async function () {}.constructor;
		return new AsyncFunction($0)();
	}())`,
      [code],
      { result: { copy: true, promise: true }, timeout: defaultTimeout },
    );

  try {
    const output: unknown = await run(parsedBody);
    context.release();
    return {
      output,
      newVariables: Array.from(variableUpdates.entries())
        .map(([name, value]) => {
          const existingVariable = variables.find((v) => v.name === name);
          if (!existingVariable) return;
          return {
            id: existingVariable.id,
            name: existingVariable.name,
            value,
          };
        })
        .filter(isDefined),
    };
  } catch (e) {
    context.release();
    if (env.NODE_ENV === "development") {
      console.log("Error while executing the function");
      console.error(e);
    }

    const error = await parseUnknownError({
      err: e,
      context: "While executing function",
    });

    return {
      error,
      output: error,
    };
  }
};
