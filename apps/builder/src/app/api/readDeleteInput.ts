import { ORPCError } from "@orpc/server";
import { Option, Schema } from "effect";

// oRPC only reads the body of a DELETE request, but the documented place for
// its parameters is the query string: many HTTP clients drop a DELETE body.
export const readDeleteInput = async (
  query: URLSearchParams,
  readBody: () => Promise<string>,
) => {
  const body = parseBody(await readBody());
  const input = new Map(Object.entries(body));
  for (const [key, value] of query) {
    if (input.has(key) && input.get(key) !== value)
      throw new ORPCError("BAD_REQUEST", {
        message: `Conflicting values for "${key}". Send it once, in the query string.`,
      });
    input.set(key, value);
  }
  return Object.fromEntries(input);
};

const decodeJsonObject = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)),
);

const parseBody = (text: string) => {
  if (!text.trim()) return {};
  return Option.getOrThrowWith(
    decodeJsonObject(text),
    () =>
      new ORPCError("BAD_REQUEST", {
        message:
          "Send the parameters in the query string, or in a JSON object as the body.",
      }),
  );
};
