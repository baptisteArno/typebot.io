import type { SessionStore } from "@typebot.io/runtime-session-store";
import { hasTextPlaceholder, toStringLiteral } from "./injectTextsInCode";
import {
  hasInlineCode,
  parseVariables,
  removeInlineCode,
} from "./parseVariables";
import type { Variable } from "./schemas";

/**
 * When the code fails, the browser saves the code it received. With inline code
 * in it, that differs from the text of the expression, so the code returns this
 * text itself, like evaluateSetVariableExpression does on the server.
 */
export const parseSetVariableCodeForBrowser = (
  code: string,
  context: { variables: Variable[]; sessionStore: SessionStore },
): string => {
  if (!hasInlineCode(code))
    return parseVariables(code, { ...context, fieldToParse: "id" });
  const returnText = `return ${toStringLiteral(parseVariables(code, context))}`;
  const parsedCode = parseVariables(
    removeInlineCode(code).includes("return ") ? code : `return ${code}`,
    { ...context, fieldToParse: "id" },
  );
  if (hasTextPlaceholder(parsedCode)) return returnText;
  return `try {\nreturn await (async () => {\n${parsedCode}\n})();\n} catch {\n${returnText}\n}`;
};
