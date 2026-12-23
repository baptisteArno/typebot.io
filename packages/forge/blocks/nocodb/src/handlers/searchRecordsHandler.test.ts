import { afterEach, describe, expect, it } from "bun:test";
import type { VariableStore } from "@typebot.io/forge/types";
import { searchRecordsHandler } from "./searchRecordsHandler";

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe("Search Records mapped variables", () => {
  it("saves the found field", async () => {
    respondWith(() => createRecordsResponse([{ Id: 1, Name: "Alice" }]));

    expect(await search()).toEqual({
      variables: { "found-name": "Alice" },
      logs: [],
    });
  });

  it("clears them when no record matches", async () => {
    respondWith(() => createRecordsResponse([]));

    expect(await search()).toEqual({
      variables: { "found-name": null },
      logs: ["Couldn't find any rows matching the filter"],
    });
  });

  it("clears them when the request fails", async () => {
    respondWith(() => new Response("Invalid token", { status: 401 }));

    expect(await search()).toEqual({
      variables: { "found-name": null },
      logs: [expect.stringContaining("401")],
    });
  });

  it("clears them when the API key is missing", async () => {
    expect(await search({ apiKey: undefined })).toEqual({
      variables: { "found-name": null },
      logs: ["API key is required"],
    });
  });

  it("clears the variable of a mapping without a field name", async () => {
    respondWith(() => createRecordsResponse([{ Id: 1, Name: "Alice" }]));

    expect(
      await search({ responseMapping: [{ variableId: "found-name" }] }),
    ).toEqual({
      variables: { "found-name": null },
      logs: ["A response mapping is missing its field name"],
    });
  });

  it("clears only the variable mapped to a missing field", async () => {
    respondWith(() => createRecordsResponse([{ Id: 1, Name: "Alice" }]));

    expect(
      await search({
        responseMapping: [
          { fieldName: "Name", variableId: "found-name" },
          { fieldName: "City", variableId: "found-city" },
        ],
      }),
    ).toEqual({
      variables: { "found-name": "Alice", "found-city": null },
      logs: ["Field City does not exist in the table"],
    });
  });
});

const search = async ({
  responseMapping = [{ fieldName: "Name", variableId: "found-name" }],
  ...credentials
}: {
  apiKey?: string;
  responseMapping?: { fieldName?: string; variableId: string }[];
} = {}) => {
  const logs: string[] = [];
  const variables: Record<string, unknown> = Object.fromEntries(
    responseMapping.map(({ variableId }) => [variableId, "previous run"]),
  );
  const variableStore: VariableStore = {
    get: () => undefined,
    set: (newVariables) => {
      for (const { id, value } of newVariables) variables[id] = value;
    },
    parse: (value) => value,
    list: () => [],
  };
  await searchRecordsHandler.server?.({
    credentials: {
      baseUrl: "http://93.184.216.34",
      apiKey: "test-api-key",
      ...credentials,
    },
    options: Object.assign(Object.create(null), {
      tableId: "table-id",
      responseMapping,
    }),
    variables: variableStore,
    logs: {
      add: (log) => {
        logs.push(typeof log === "string" ? log : log.description);
      },
    },
    sessionStore: Object.create(null),
  });
  return { variables, logs };
};

const createRecordsResponse = (list: { Id: number; Name: string }[]) =>
  Response.json({ list, pageInfo: { totalRows: list.length } });

const respondWith = (createResponse: () => Response) => {
  globalThis.fetch = Object.assign(async () => createResponse(), {
    preconnect: originalFetch.preconnect,
  });
};
