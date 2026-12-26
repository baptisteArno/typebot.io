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
