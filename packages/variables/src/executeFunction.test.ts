import { SessionStore } from "@typebot.io/runtime-session-store";
import { describe, expect, it } from "vitest";
import type { Variable } from "./schemas";

process.env.SKIP_ENV_CHECK = "true";

const { evaluateSetVariableExpression } = await import(
  "./evaluateSetVariableExpression"
);
const { executeFunction } = await import("./executeFunction");

const flagCall = "setVariable('Flag', 'executed')";

describe("a variable in the code of an AI function", () => {
  for (const { position, body, visitorText, output } of [
    {
      position: "an expression",
      body: "return {{User}}",
      visitorText: `(${flagCall}, 'hello')`,
      output: `(${flagCall}, 'hello')`,
    },
    {
      position: "a double-quoted string",
      body: 'return "Hi {{User}}"',
      visitorText: `" + ${flagCall} + "`,
      output: `Hi " + ${flagCall} + "`,
    },
    {
      position: "a single-quoted string",
      body: "return 'Hi {{User}}'",
      visitorText: `' + ${flagCall} + '`,
      output: `Hi ' + ${flagCall} + '`,
    },
    {
      position: "a template literal",
      body: "return `Hi {{User}}`",
      visitorText: `\${${flagCall}}\` + ${flagCall} + \``,
      output: `Hi \${${flagCall}}\` + ${flagCall} + \``,
    },
    {
      position: "a template literal expression",
      body: "return `Hi $" + "{{{User}}}`",
      visitorText: `${flagCall}} \${${flagCall}`,
      output: `Hi ${flagCall}} \${${flagCall}`,
    },
    {
      position: "a string, after a backslash",
      body: `return "\\{{Empty}}" + "{{User}}"`,
      visitorText: `" + ${flagCall} + "`,
      output: `" + ${flagCall} + "`,
    },
    {
      position: "a property name",
      body: "return ({ name: 'Bob' }).{{User}}",
      visitorText: `name + ${flagCall}`,
      output: undefined,
    },
    {
      position: "a property key",
      body: "return { {{User}}: 1 }",
      visitorText: `a: ${flagCall}, b`,
      output: { [`a: ${flagCall}, b`]: 1 },
    },
    {
      position: "a regular expression",
      body: "return /^{{User}}$/.test('a')",
      visitorText: `a/.test(${flagCall}) + /a`,
      output: false,
    },
    {
      position: "a String.raw template",
      body: "return String.raw`\\d+{{User}}`",
      visitorText: `\${${flagCall}}\` + ${flagCall} + \``,
      output: `\\d+\${${flagCall}}\` + ${flagCall} + \``,
    },
    {
      position: "a String.raw template, after a backslash",
      body: "return String.raw`\\{{User}}`",
      visitorText: `\${${flagCall}}\` + ${flagCall} + \``,
      output: `\\\${${flagCall}}\` + ${flagCall} + \``,
    },
    {
      position: "a line comment",
      body: "// {{User}}\nreturn 1",
      visitorText: `\n${flagCall}`,
      output: 1,
    },
    {
      position: "a block comment",
      body: "/* {{User}} */ return 1",
      visitorText: `*/ ${flagCall} /*`,
      output: 1,
    },
    {
      position: "inline code",
      body: "return {{={{User}}=}}",
      visitorText: `(${flagCall}, 'hello')`,
      output: `(${flagCall}, 'hello')`,
    },
    {
      position: "an expression, typed as inline code",
      body: 'return "Hi {{User}}"',
      visitorText: "{{=6*7=}}",
      output: "Hi {{=6*7=}}",
    },
  ])
    it(`is a value in ${position}`, async () => {
      const result = await runAIFunction(body, { User: visitorText });

      expect(result.output).toEqual(output);
      expect(result.newVariables).toEqual([]);
    });

  it("never runs when the code around it is invalid", async () => {
    const result = await runAIFunction('return "Hi {{User}}" +', {
      User: `" + ${flagCall} + "`,
    });

    expect(result.error).toBeDefined();
    expect(result.newVariables).toBeUndefined();
  });

  for (const { usage, body, values, output } of [
    {
      usage: "text in quotes",
      body: `return "It's {{User}}"`,
      values: { User: `"Bob"\nSmith \\ é 🎉` },
      output: `It's "Bob"\nSmith \\ é 🎉`,
    },
    {
      usage: "a price in a template literal",
      body: "return `$" + "{{User}}`",
      values: { User: "12" },
      output: "$12",
    },
    {
      usage: "a number",
      body: "return {{User}} + 1",
      values: { User: "41" },
      output: 42,
    },
    {
      usage: "an ID too long for a number",
      body: "return {{User}}",
      values: { User: "9007199254740993" },
      output: "9007199254740993",
    },
    {
      usage: "a boolean",
      body: "return {{User}} ? 'yes' : 'no'",
      values: { User: "false" },
      output: "no",
    },
    {
      usage: "a JSON object",
      body: "const user = {{User}}; return user.name",
      values: { User: '{"name":"Bob"}' },
      output: "Bob",
    },
    {
      usage: "a list",
      body: "return {{User}}.length",
      values: { User: ["a", "b"] },
      output: 2,
    },
    {
      usage: "JSON in a string",
      body: "return JSON.parse('{{User}}').name",
      values: { User: `{"name":"O'Neil"}` },
      output: "O'Neil",
    },
    {
      usage: "a property path",
      body: "return ({ users: [{ name: 'Bob' }] }).{{User}}",
      values: { User: "users[0].name" },
      output: "Bob",
    },
    {
      usage: "a part of a property name",
      body: "return ({ item_2: 'two' }).item_{{User}}",
      values: { User: "2" },
      output: "two",
    },
    {
      usage: "a regular expression pattern",
      body: "return /^{{User}}$/i.test('PARIS')",
      values: { User: "paris|london" },
      output: true,
    },
    {
      usage: "a pattern in a String.raw template",
      body: "return new RegExp(String.raw`^\\d+ {{User}}$`).test('12 a.b')",
      values: { User: "a.b" },
      output: true,
    },
    {
      usage: "a path in a String.raw template",
      body: "return String.raw`C:\\users\\{{User}}\\\\{{User}}`",
      values: { User: "Bob" },
      output: "C:\\users\\Bob\\\\Bob",
    },
    {
      usage: "a template literal in a String.raw template",
      body: "return String.raw`\\n${`\\t{{User}}`}`",
      values: { User: "a@b.c" },
      output: "\\n\ta@b.c",
    },
    {
      usage: "no value",
      body: 'return [{{User}} ?? "none", "[{{User}}]", "[{{Unknown}}]"]',
      values: {},
      output: ["none", "[]", "[]"],
    },
    {
      usage: "no value as the only item of a list",
      body: "return [{{User}}].length",
      values: {},
      output: 0,
    },
    {
      usage: "no value as the only argument",
      body: "return Number.isNaN(new Date({{User}}).getTime())",
      values: {},
      output: false,
    },
    {
      usage: "no value in a condition",
      body: "if ({{User}}) return 'yes'; return 'no'",
      values: {},
      output: "no",
    },
    {
      usage: "a boolean followed by a line break",
      body: "return {{User}} ? 'yes' : 'no'",
      values: { User: "false\n" },
      output: "no",
    },
    {
      usage: "a property path with a quoted key",
      body: "return ({ user: { 'first-name': 'Bob' } }).{{User}}",
      values: { User: "user['first-name']" },
      output: "Bob",
    },
    {
      usage: "a property path with a dot in a quoted key",
      body: "return ({ user: { 'first.name': 'Bob' } }).{{User}}",
      values: { User: 'user["first.name"]' },
      output: "Bob",
    },
    {
      usage: "no value as the only argument of an optional call",
      body: "return ((...args) => args.length)?.({{User}})",
      values: {},
      output: 0,
    },
    {
      usage: "inline code building a JSON string",
      body: "return {{=JSON.stringify({{User}})=}}",
      values: { User: 'a "quoted" text' },
      output: 'a "quoted" text',
    },
  ])
    it(`still supports ${usage}`, async () => {
      expect((await runAIFunction(body, values)).output).toEqual(output);
    });

  it("can be saved by the function", async () => {
    const { newVariables } = await runAIFunction(
      "setVariable('Flag', {{User}})",
      { User: "Bob" },
    );

    expect(newVariables).toEqual([{ id: "vflag", name: "Flag", value: "Bob" }]);
  });
});

describe("the result of inline code in a Set variable block", () => {
  for (const { expression, value } of [
    { expression: "{{={{User}}=}}", value: `(${flagCall}, 'hello')` },
    {
      expression: "return {{={{User}}=}}",
      value: `return (${flagCall}, 'hello')`,
    },
    {
      expression: 'return "Hi {{={{User}}=}}"',
      value: `Hi (${flagCall}, 'hello')`,
    },
  ])
    it(`is not executed in ${expression}`, async () => {
      expect(
        await evaluate(expression, { User: `(${flagCall}, 'hello')` }),
      ).toBe(value);
    });

  for (const { expression, values, value } of [
    {
      expression: "{{={{First}}=}}-{{={{Last}}=}}",
      values: { First: "John", Last: "Doe" },
      value: "John-Doe",
    },
    {
      expression: "{{={{First}}=}}, {{={{Last}}=}}",
      values: { First: "John", Last: "Doe" },
      value: "John, Doe",
    },
    {
      expression: "Hello {{={{First}}.toUpperCase()=}}!",
      values: { First: "John" },
      value: "Hello JOHN!",
    },
    {
      expression: "{{={{First}}.length=}} + 1",
      values: { First: "John" },
      value: 5,
    },
    {
      expression: 'return "Hello {{={{First}}.toUpperCase()=}}"',
      values: { First: "John" },
      value: "Hello JOHN",
    },
    {
      expression: "{{First}} + '!'",
      values: { First: "John" },
      value: "John!",
    },
  ])
    it(`keeps the value of ${expression}`, async () => {
      expect(await evaluate(expression, values)).toBe(value);
    });
});

describe("custom code whose requests are disabled", () => {
  for (const { usage, code, value, hasFailed = false } of [
    { usage: "calculates", code: "{{Flag}} * 2", value: 42 },
    {
      usage: "catches the failure",
      code: "try { await fetch('https://example.com') } catch { return 'fallback' }",
      value: "fallback",
    },
    {
      usage: "does not await the request",
      code: "fetch('https://example.com'); return 2",
      value: 2,
    },
    {
      usage: "needs the response",
      code: "return await fetch('https://example.com')",
      value: "return await fetch('https://example.com')",
      hasFailed: true,
    },
  ])
    it(`${usage}, then the next code still runs`, async () => {
      const context = {
        variables: buildVariables({ Flag: "21" }),
        sessionStore: new SessionStore(),
        isFetchDisabled: true,
      };
      const result = await evaluateSetVariableExpression(
        { type: "code", code },
        context,
      );

      expect(result.value).toBe(value);
      expect(result.error !== undefined).toBe(hasFailed);
      expect(
        await evaluateSetVariableExpression(
          { type: "code", code: "1 + 1" },
          context,
        ),
      ).toEqual({ value: 2 });
    });
});

const buildVariables = (values: Record<string, Variable["value"]>) =>
  ["User", "Flag", "First", "Last", "Empty"].map((name) => ({
    id: `v${name.toLowerCase()}`,
    name,
    value: values[name],
  }));

const runAIFunction = (
  body: string,
  values: Record<string, Variable["value"]>,
) =>
  executeFunction({
    body,
    variables: buildVariables(values),
    sessionStore: new SessionStore(),
    variablesInjectedAs: "values",
  });

const evaluate = async (
  code: string,
  values: Record<string, Variable["value"]>,
) =>
  (
    await evaluateSetVariableExpression(
      { type: "code", code },
      { variables: buildVariables(values), sessionStore: new SessionStore() },
    )
  ).value;
