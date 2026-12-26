import { safeStringify } from "@typebot.io/lib/safeStringify";
import { isDefined, isNotDefined, isNotEmpty } from "@typebot.io/lib/utils";
import type { SessionStore } from "@typebot.io/runtime-session-store";
import { createInlineSyncCodeRunner } from "./codeRunners";
import { createTextPlaceholder, injectTextsInCode } from "./injectTextsInCode";
import type { Variable, VariableWithValue } from "./schemas";

export type ParseVariablesOptions = {
  fieldToParse?: "value" | "id";
  isInsideJson?: boolean;
  takeLatestIfList?: boolean;
  isInsideHtml?: boolean;
};

// {{= inline code =}}
const inlineCodeRegex = /\{\{=(.+?)=\}\}/g;

// {{variable}} and ${{{variable}}}
const variableRegex = /\{\{([^{}]+)\}\}|(\$)\{\{([^{}]+)\}\}/g;

// Matches both at once so that what replaces them is never parsed again. Inline
// code can complete the name of a variable: {{Title {{={{Lang}}=}}}}
// There, the lookahead keeps it from running past its "=}}", which would make
// unclosed braces backtrack exponentially.
const inlineCodeOrVariableRegex =
  /\{\{=.+?=\}\}|\{\{((?:\{\{=(?:(?!=\}\}).)+=\}\}|[^{}])+)\}\}/g;

export const hasInlineCode = (text: string) =>
  text.search(inlineCodeRegex) !== -1;

export const removeInlineCode = (text: string) =>
  text.replace(inlineCodeRegex, "");

export const parseVariables = (
  text: string | undefined,
  {
    variables,
    sessionStore,
    fieldToParse = "value",
    isInsideJson = false,
    takeLatestIfList = false,
    isInsideHtml = false,
  }: {
    variables: Variable[];
    sessionStore: SessionStore;
    fieldToParse?: "value" | "id";
    isInsideJson?: boolean;
    takeLatestIfList?: boolean;
    isInsideHtml?: boolean;
  },
): string => {
  if (!text || text === "") return "";
  if (fieldToParse === "id")
    return parseVariableIdsInCode(text, { variables, sessionStore });
  const replaceInlineCode = (textWithInlineCode: string) =>
    textWithInlineCode.replace(inlineCodeRegex, (_full, inlineCode) =>
      stringifyInlineCodeResult(inlineCode, { variables, sessionStore }),
    );

  return text.replace(
    inlineCodeOrVariableRegex,
    (match: string, nameWithInlineCode?: string) => {
      if (nameWithInlineCode === undefined) return replaceInlineCode(match);
      const variableName = replaceInlineCode(nameWithInlineCode);
      const variable = variables.find((variable) => {
        return variableName === variable.name && isDefined(variable.value);
      }) as VariableWithValue | undefined;
      if (!variable) return "";
      const { value } = variable;
      if (isInsideJson) return parseVariableValueInJson(value);
      const parsedValue = safeStringify(
        takeLatestIfList && Array.isArray(value)
          ? value[value.length - 1]
          : value,
      );
      if (!parsedValue) return "";
      if (isInsideHtml) return parseVariableValueInHtml(parsedValue);
      return parsedValue;
    },
  );
};

/**
 * Replaces the variables of a code with their values, as data. The result is
 * ready to run and must not be parsed again.
 */
export const parseVariableValuesInCode = (
  code: string,
  context: { variables: Variable[]; sessionStore: SessionStore },
): string => {
  const { codeWithPlaceholders, texts, addPlaceholder } =
    replaceInlineCodeWithPlaceholders(code, context);
  return injectTextsInCode(
    replaceVariables(codeWithPlaceholders, context.variables, (variable) =>
      addPlaceholder(safeStringify(variable?.value) ?? ""),
    ),
    { texts, plainTextInExpression: "string" },
  );
};

const parseVariableIdsInCode = (
  code: string,
  context: { variables: Variable[]; sessionStore: SessionStore },
): string => {
  const { codeWithPlaceholders, texts } = replaceInlineCodeWithPlaceholders(
    code,
    context,
  );
  return injectTextsInCode(
    replaceVariables(
      codeWithPlaceholders,
      context.variables,
      (variable) => variable?.id ?? "",
    ),
    // The Set variable block falls back to its text when its code throws.
    { texts, plainTextInExpression: "keepPlaceholder" },
  );
};

const replaceInlineCodeWithPlaceholders = (
  code: string,
  context: { variables: Variable[]; sessionStore: SessionStore },
) => {
  const texts: string[] = [];
  const addPlaceholder = (text: string) =>
    createTextPlaceholder(texts.push(text) - 1);
  return {
    codeWithPlaceholders: code.replace(inlineCodeRegex, (_full, inlineCode) =>
      addPlaceholder(stringifyInlineCodeResult(inlineCode, context)),
    ),
    texts,
    addPlaceholder,
  };
};

const replaceVariables = (
  code: string,
  variables: Variable[],
  getReplacement: (variable: Variable | undefined) => string,
) =>
  code.replace(
    variableRegex,
    (_full, nameInCurlyBraces, dollarSign, nameInTemplateLitteral) => {
      const name = nameInCurlyBraces ?? nameInTemplateLitteral;
      return `${dollarSign ?? ""}${getReplacement(
        variables.find((variable) => variable.name === name),
      )}`;
    },
  );

const stringifyInlineCodeResult = (
  inlineCode: string,
  context: { variables: Variable[]; sessionStore: SessionStore },
): string => {
  const value: unknown = evaluateInlineCode(inlineCode, context);
  return safeStringify(value) ?? String(value);
};

const evaluateInlineCode = (
  code: string,
  {
    variables,
    sessionStore,
  }: { variables: Variable[]; sessionStore: SessionStore },
) => {
  try {
    const body = parseVariables(code, {
      variables,
      sessionStore,
      fieldToParse: "id",
    });
    return createInlineSyncCodeRunner({ variables, sessionStore })(
      body.includes("return ") ? body : `return ${body}`,
    );
  } catch (_err) {
    return parseVariables(code, { variables, sessionStore });
  }
};

type VariableToParseInformation = {
  startIndex: number;
  endIndex: number;
  textToReplace: string;
  value: string;
  variableId?: string;
};

export const getVariablesToParseInfoInText = (
  text: string,
  {
    variables,
    sessionStore,
    takeLatestIfList,
  }: {
    variables: Variable[];
    sessionStore: SessionStore;
    takeLatestIfList?: boolean;
  },
): VariableToParseInformation[] => {
  const inlineVarsParseInfo: VariableToParseInformation[] = [];
  const inlineCodeMatches = [...text.matchAll(inlineCodeRegex)];
  inlineCodeMatches.forEach((match) => {
    if (isNotDefined(match.index) || !match[0].length) return;
    const inlineCodeToEvaluate = match[1] ?? "";
    const evaluatedValue = evaluateInlineCode(inlineCodeToEvaluate, {
      variables,
      sessionStore,
    });
    inlineVarsParseInfo.push({
      startIndex: match.index,
      endIndex: match.index + match[0].length,
      textToReplace: match[0],
      value:
        safeStringify(
          takeLatestIfList && Array.isArray(evaluatedValue)
            ? evaluatedValue[evaluatedValue.length - 1]
            : evaluatedValue,
        ) ?? "",
    });
  });
  const variablesParseInfo: VariableToParseInformation[] = [];
  const variableMatches = [...text.matchAll(variableRegex)];
  variableMatches.forEach((match) => {
    if (isNotDefined(match.index) || !match[0].length) return;
    const isPartOfInlineCode = inlineVarsParseInfo.some(
      (inVar) =>
        match.index >= inVar.startIndex && match.index <= inVar.endIndex,
    );
    if (isPartOfInlineCode) return;
    const hasDollarSign = isNotEmpty(match[2] ?? "");
    const matchedVarName = match[1] ?? match[3];
    const variable = variables.find((variable) => {
      return matchedVarName === variable.name;
    }) as VariableWithValue | undefined;
    const startIndex = match.index + (hasDollarSign ? 1 : 0);
    variablesParseInfo.push({
      startIndex,
      endIndex: startIndex + match[0].length,
      textToReplace: match[0],
      value:
        safeStringify(
          takeLatestIfList && Array.isArray(variable?.value)
            ? variable?.value[variable?.value.length - 1]
            : variable?.value,
        ) ?? "",
      variableId: variable?.id,
    });
  });
  return inlineVarsParseInfo
    .concat(variablesParseInfo)
    .sort((a, b) => a.startIndex - b.startIndex);
};

const parseVariableValueInJson = (value: VariableWithValue["value"]) => {
  const stringifiedValue = JSON.stringify(value);
  if (typeof value === "string") return stringifiedValue.slice(1, -1);
  return stringifiedValue;
};

const parseVariableValueInHtml = (
  value: VariableWithValue["value"],
): string => {
  if (typeof value === "string")
    return value.replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return JSON.stringify(value).replace(/</g, "&lt;").replace(/>/g, "&gt;");
};
