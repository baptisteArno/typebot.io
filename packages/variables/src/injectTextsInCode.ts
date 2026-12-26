import { isDefined } from "@typebot.io/lib/utils";
import { parse, type Token, tokTypes } from "acorn";
import { parseGuessedValueType } from "./parseGuessedValueType";

const placeholderRegex = /__typebotText(\d+)__/g;

export const createTextPlaceholder = (index: number) =>
  `__typebotText${index}__`;

export const hasTextPlaceholder = (code: string) =>
  code.search(placeholderRegex) !== -1;

type PlainTextPolicy = "string" | "keepPlaceholder";

type Replacement = { start: number; end: number; code: string };

/**
 * Replaces each placeholder of the code with its text, as data: a text only
 * ever reaches the code escaped in a string literal, or as a number, a boolean,
 * null or undefined.
 *
 * A placeholder without a safe equivalent stays: it is not declared, so running
 * the code throws.
 */
export const injectTextsInCode = (
  code: string,
  {
    texts,
    plainTextInExpression,
  }: { texts: string[]; plainTextInExpression: PlainTextPolicy },
): string => {
  if (!hasTextPlaceholder(code)) return code;
  const syntax = parseSyntax(code);
  if (!syntax) return code;

  const commentReplacements = syntax.comments.map(({ start, end }) => ({
    start,
    end,
    code: code.slice(start, end).replace(placeholderRegex, ""),
  }));
  const tokenReplacements = syntax.tokens.map((token, index) =>
    hasTextPlaceholder(code.slice(token.start, token.end))
      ? replaceToken(token, {
          code,
          tokenBeforePrevious: syntax.tokens[index - 2],
          previousToken: syntax.tokens[index - 1],
          nextToken: syntax.tokens[index + 1],
          texts,
          plainTextInExpression,
        })
      : undefined,
  );

  return applyReplacements(
    code,
    [...commentReplacements, ...tokenReplacements].filter(isDefined),
  );
};

const replaceToken = (
  token: Token,
  {
    code,
    tokenBeforePrevious,
    previousToken,
    nextToken,
    texts,
    plainTextInExpression,
  }: {
    code: string;
    tokenBeforePrevious: Token | undefined;
    previousToken: Token | undefined;
    nextToken: Token | undefined;
    texts: string[];
    plainTextInExpression: PlainTextPolicy;
  },
): Replacement | undefined => {
  const { start, end } = token;
  const injectInText = (text: string) =>
    text.replace(placeholderRegex, (_, index) => texts[Number(index)] ?? "");

  if (token.type === tokTypes.regexp) {
    const literal = code.slice(start, end);
    const patternEnd = literal.lastIndexOf("/");
    const pattern = injectInText(literal.slice(1, patternEnd));
    const flags = literal.slice(patternEnd + 1);
    return {
      start,
      end,
      code: `(new RegExp(${toStringLiteral(pattern)}, "${flags}"))`,
    };
  }

  // Missing from the types of acorn.
  if (!("value" in token) || typeof token.value !== "string") return;
  const text = injectInText(token.value);

  if (token.type === tokTypes.string)
    return { start, end, code: toStringLiteral(text) };
  if (token.type === tokTypes.template)
    return { start, end, code: escapeText(text) };
  if (token.type !== tokTypes.name) return;

  if (previousToken?.type === tokTypes.dot)
    return { start: previousToken.start, end, code: toPropertyAccess(text) };
  if (previousToken?.type === tokTypes.questionDot)
    return { start, end, code: toPropertyAccess(text) };

  const isPropertyKey =
    (previousToken?.type === tokTypes.braceL ||
      previousToken?.type === tokTypes.comma) &&
    nextToken?.type === tokTypes.colon;
  if (isPropertyKey) return { start, end, code: `[${toStringLiteral(text)}]` };

  // An empty value leaves "[]" and "new Date()" empty.
  const isAfterValue =
    tokenBeforePrevious?.type === tokTypes.name ||
    tokenBeforePrevious?.type === tokTypes.questionDot ||
    tokenBeforePrevious?.type === tokTypes.parenR ||
    tokenBeforePrevious?.type === tokTypes.bracketR;
  const isOnlyArgument =
    isAfterValue &&
    previousToken?.type === tokTypes.parenL &&
    nextToken?.type === tokTypes.parenR;
  const isOnlyArrayItem =
    !isAfterValue &&
    previousToken?.type === tokTypes.bracketL &&
    nextToken?.type === tokTypes.bracketR;
  if (text === "" && (isOnlyArgument || isOnlyArrayItem))
    return { start, end, code: "" };

  const isWholeName = token.value.replace(placeholderRegex, "") === "";
  const expression = isWholeName
    ? toExpression(text, plainTextInExpression)
    : undefined;
  return expression ? { start, end, code: expression } : undefined;
};

export const toStringLiteral = (text: string) => `"${escapeText(text)}"`;

// Valid in quoted strings and in template literals.
const escapeText = (text: string) =>
  text.replace(
    /[^\w ]/g,
    (character) =>
      `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );

// "user.emails[0]" reads a nested value, as if it was typed in the code.
const toPropertyAccess = (path: string) => {
  const keys = Array.from(
    path.matchAll(/\['([^']*)'\]|\["([^"]*)"\]|([^.[\]]+)/g),
    ([, singleQuotedKey, doubleQuotedKey, key]) =>
      singleQuotedKey ?? doubleQuotedKey ?? key ?? "",
  );
  return (keys.length > 0 ? keys : [""])
    .map((key) => `[${toStringLiteral(key)}]`)
    .join("");
};

const toExpression = (
  text: string,
  plainTextInExpression: PlainTextPolicy,
): string | undefined => {
  if (text === "") return "(undefined)";
  if (text.trim() !== "") {
    const guessedValue = parseGuessedValueType(text);
    if (typeof guessedValue !== "string" && !isUnsafeInteger(guessedValue))
      return `(${guessedValue})`;
    const jsonValue = parseJson(text);
    if (typeof jsonValue === "object")
      return `(JSON.parse(${toStringLiteral(text)}))`;
    if (typeof jsonValue === "boolean") return `(${jsonValue})`;
    if (typeof jsonValue === "string") return `(${toStringLiteral(jsonValue)})`;
  }
  if (plainTextInExpression === "keepPlaceholder") return;
  return `(${toStringLiteral(text)})`;
};

// A number would round it, for example a WhatsApp Business Account ID.
const isUnsafeInteger = (value: unknown) =>
  Number.isInteger(value) && !Number.isSafeInteger(value);

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return;
  }
};

const parseSyntax = (code: string) => {
  const tokens: Token[] = [];
  const comments: { start: number; end: number }[] = [];
  try {
    parse(blankScriptTag(code), {
      ecmaVersion: "latest",
      allowReturnOutsideFunction: true,
      allowAwaitOutsideFunction: true,
      onToken: tokens,
      onComment: (_isBlock, _text, start, end) => comments.push({ start, end }),
    });
  } catch {
    return;
  }
  return { tokens, comments };
};

// Script blocks accept code wrapped in a script tag.
const blankScriptTag = (code: string) =>
  code.replace(/^\s*<script[^>]*>|<\/script>\s*$/gi, (tag) =>
    " ".repeat(tag.length),
  );

const applyReplacements = (code: string, replacements: Replacement[]) => {
  let result = "";
  let position = 0;
  for (const replacement of replacements.sort((a, b) => a.start - b.start)) {
    result += code.slice(position, replacement.start) + replacement.code;
    position = replacement.end;
  }
  return result + code.slice(position);
};
