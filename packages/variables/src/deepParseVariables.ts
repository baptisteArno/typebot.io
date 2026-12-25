import type { SessionStore } from "@typebot.io/runtime-session-store";
import { parseGuessedTypeFromString } from "./parseGuessedTypeFromString";
import { type ParseVariablesOptions, parseVariables } from "./parseVariables";
import type { Variable } from "./schemas";
import type { WithoutVariables } from "./types";

export const deepParseVariables = <T>(
  object: T,
  {
    variables,
    guessCorrectTypes = false,
    removeEmptyStrings = false,
    isFunctionCodeKeptRaw = false,
    sessionStore,
    ...parseVariablesOptions
  }: {
    variables: Variable[];
    guessCorrectTypes?: boolean;
    removeEmptyStrings?: boolean;
    isFunctionCodeKeptRaw?: boolean;
    sessionStore: SessionStore;
  } & ParseVariablesOptions,
): WithoutVariables<T> => {
  if (!object) return object as WithoutVariables<T>;
  if (typeof object !== "object") return object as WithoutVariables<T>;
  return Object.keys(object).reduce<WithoutVariables<T>>(
    (newObj, key) => {
      const currentValue = (object as Record<string, unknown>)[key];

      if (isFunctionCodeKeptRaw && key === "code") {
        (newObj as Record<string, unknown>)[key] = currentValue;
        return newObj;
      }

      if (typeof currentValue === "string") {
        const parsedVariable = parseVariables(currentValue, {
          variables,
          sessionStore,
          ...parseVariablesOptions,
        });
        if (removeEmptyStrings && parsedVariable === "") return newObj;
        (newObj as Record<string, unknown>)[key] = guessCorrectTypes
          ? parseGuessedTypeFromString(parsedVariable)
          : parsedVariable;
        return newObj;
      }

      if (
        currentValue instanceof Object &&
        currentValue.constructor === Object
      ) {
        (newObj as Record<string, unknown>)[key] = deepParseVariables(
          currentValue as Record<string, unknown>,
          {
            variables,
            guessCorrectTypes,
            removeEmptyStrings,
            isFunctionCodeKeptRaw,
            sessionStore,
            ...parseVariablesOptions,
          },
        );
        return newObj;
      }

      if (Array.isArray(currentValue)) {
        (newObj as Record<string, unknown>)[key] = deepParseVariables(
          currentValue,
          {
            variables,
            guessCorrectTypes,
            removeEmptyStrings,
            isFunctionCodeKeptRaw,
            sessionStore,
            ...parseVariablesOptions,
          },
        );
        return newObj;
      }

      (newObj as Record<string, unknown>)[key] = currentValue;
      return newObj;
    },
    (Array.isArray(object) ? [] : {}) as WithoutVariables<T>,
  );
};
