import { describe, expect, mock, test } from "bun:test";
import { SessionStore } from "@typebot.io/runtime-session-store";
import { fakeIsolatedVm } from "./fakeIsolatedVm";

mock.module("isolated-vm", () => fakeIsolatedVm);

const { parseVariables } = await import("./parseVariables");

const parse = (text: string) =>
  parseVariables(text, {
    variables: [
      { id: "name", name: "Name", value: "Ada" },
      { id: "lang", name: "Lang", value: "fr" },
      { id: "text-fr", name: "Text fr", value: "Bonjour" },
      { id: "empty", name: "Empty" },
    ],
    sessionStore: new SessionStore(),
  });

describe("parseVariables", () => {
  test.each([
    ["{{Name}}", "Ada"],
    ["$" + "{{Name}}", "$Ada"],
    ["Hi {{Empty}}{{Unknown}}!", "Hi !"],
    ["$" + "{{={{Name}}=}}", "$Ada"],
    ["$" + "{{=1 + 1=}}", "$2"],
    ["{{={{Name}}.toUpperCase()=}} {{Name}} {{=1 + 1=}}", "ADA Ada 2"],
    ["{{=Hello {{Name}}=}}", "Hello Ada"],
    ["{{=}} {{Name}}", " Ada"],
    ["{{Name}", "{{Name}"],
  ])("replaces the variables and inline code of %s", (text, expected) => {
    expect(parse(text)).toBe(expected);
  });

  test("reads a variable whose name is completed by inline code", () => {
    expect(parse("{{Text {{={{Lang}}=}}}}, {{Name}}")).toBe("Bonjour, Ada");
    expect(parse('{{{{="Na" + "me"=}}}}')).toBe("Ada");
  });

  test("does not backtrack exponentially on inline codes after unclosed braces", () => {
    const inlineCodes = "{{=1=}} ".repeat(40);
    expect(parse(`{{${inlineCodes}`)).toBe(`{{${"1 ".repeat(40)}`);
  });
});

describe("a visitor answers with the name of a variable", () => {
  const parseWithAnswer = (
    text: string,
    answer: string,
    options?: Pick<
      Parameters<typeof parseVariables>[1],
      "isInsideJson" | "isInsideHtml"
    >,
  ) =>
    parseVariables(text, {
      variables: [
        { id: "answer", name: "Answer", value: answer },
        { id: "secret", name: "Secret", value: "s3cr3t" },
      ],
      sessionStore: new SessionStore(),
      ...options,
    });

  test.each([
    ["Hi {{Answer}}", "{{Secret}}", "Hi {{Secret}}"],
    ["Hi {{={{Answer}}=}}", "{{Secret}}", "Hi {{Secret}}"],
    ["Hi {{={{Answer}}.trim()=}}", " {{Secret}}", "Hi {{Secret}}"],
    ["Hi {{={{Answer}}=}}", "$" + "{{Secret}}", "Hi $" + "{{Secret}}"],
    // The code throws and falls back to its text.
    ["{{=Hello {{Answer}}=}}", "{{Secret}}", "Hello {{Secret}}"],
    // The braces are split between the answer and the text of the creator.
    ["{{={{Answer}}=}}}}", "{{Secret", "{{Secret}}"],
    ["{{Text {{={{Answer}}=}}}}", "}} {{Secret", ""],
    ["{{={{Answer}}=}}", "{{=1+1=}}", "{{=1+1=}}"],
  ])("%s with the answer %s", (text, answer, expected) => {
    expect(parseWithAnswer(text, answer)).toBe(expected);
  });

  test("keeps the answer as typed in JSON and HTML", () => {
    expect(
      parseWithAnswer('{"a":"{{={{Answer}}=}}"}', "{{Secret}}", {
        isInsideJson: true,
      }),
    ).toBe('{"a":"{{Secret}}"}');
    expect(
      parseWithAnswer("<p>{{={{Answer}}=}}</p>", "{{Secret}}", {
        isInsideHtml: true,
      }),
    ).toBe("<p>{{Secret}}</p>");
  });
});
