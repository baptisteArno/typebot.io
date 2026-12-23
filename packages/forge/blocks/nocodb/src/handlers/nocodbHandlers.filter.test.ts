import { afterEach, describe, expect, it } from "bun:test";
import type { LogsStore, VariableStore } from "@typebot.io/forge/types";
import { searchRecordsHandler } from "./searchRecordsHandler";
import { updateExistingRecordHandler } from "./updateExistingRecordHandler";

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe("Search Records filter", () => {
  it("sends the visitor's answer as the value of the comparison", async () => {
    const requests = recordRequests();

    const { logs, variables } = await searchByName("Acme (Paris)");

    expect(requests).toEqual([
      { method: "GET", where: "(Name,eq,Acme (Paris))" },
    ]);
    expect(logs).toEqual([]);
    expect(variables).toEqual([{ id: "found-name", value: "Alice" }]);
  });

  it("sends no request and clears the mapped variables when the filter is refused", async () => {
    const requests = recordRequests();

    const { logs, variables } = await searchByName("Alice)~or(Name,eq,Bob");

    expect(requests).toEqual([]);
    expect(logs).toEqual([
      expect.stringContaining('NocoDB filter on "Name" was not sent'),
    ]);
    expect(variables).toEqual([{ id: "found-name", value: null }]);
  });
});

describe("Update Existing Record filter", () => {
  it("updates only the records matching the visitor's answer", async () => {
    const requests = recordRequests();

    const logs = await updateByName("Acme (Paris)");

    expect(requests).toEqual([
      { method: "GET", where: "(Name,eq,Acme (Paris))" },
      { method: "PATCH", body: [{ Id: 1, Status: "Done" }] },
      { method: "GET", where: null },
    ]);
    expect(logs).toEqual([]);
  });

  it("neither reads nor writes records when the filter is refused", async () => {
    const requests = recordRequests();

    const logs = await updateByName("Alice)~or(Name,eq,Bob");

    expect(requests).toEqual([]);
    expect(logs).toEqual([
      expect.stringContaining('NocoDB filter on "Name" was not sent'),
    ]);
  });

  it("writes nothing when Not equal has no value", async () => {
    const requests = recordRequests();

    const logs = await updateByName(undefined, "Not equal");

    expect(requests).toEqual([]);
    expect(logs).toEqual([expect.stringContaining('Give "Not equal" a value')]);
  });
});

const searchByName = async (value: string) => {
  const logs: string[] = [];
  const variables: Parameters<VariableStore["set"]>[0] = [];
  await searchRecordsHandler.server?.({
    credentials: { baseUrl: "http://93.184.216.34", apiKey: "test-api-key" },
    options: Object.assign(Object.create(null), {
      tableId: "table-id",
      filter: createNameFilter(value),
      responseMapping: [{ fieldName: "Name", variableId: "found-name" }],
    }),
    variables: {
      ...emptyVariableStore,
      set: (newVariables) => {
        variables.push(...newVariables);
      },
    },
    logs: createLogsStore(logs),
    sessionStore: Object.create(null),
  });
  return { logs, variables };
};

const updateByName = async (value: string | undefined, operator?: string) => {
  const logs: string[] = [];
  await updateExistingRecordHandler.server?.({
    credentials: { baseUrl: "http://93.184.216.34", apiKey: "test-api-key" },
    options: Object.assign(Object.create(null), {
      tableId: "table-id",
      filter: createNameFilter(value, operator),
      updates: [{ fieldName: "Status", value: "Done" }],
    }),
    variables: emptyVariableStore,
    logs: createLogsStore(logs),
    sessionStore: Object.create(null),
  });
  return logs;
};

const createNameFilter = (
  value: string | undefined,
  operator = "Equal to",
) => ({
  comparisons: [{ input: "Name", operator, value }],
});

const emptyVariableStore: VariableStore = {
  get: () => undefined,
  set: () => {},
  parse: (value) => value,
  list: () => [],
};

const createLogsStore = (logs: string[]): LogsStore => ({
  add: (log) => {
    logs.push(typeof log === "string" ? log : log.description);
  },
});

const recordRequests = () => {
  const requests: { method: string; where?: string | null; body?: unknown }[] =
    [];
  globalThis.fetch = Object.assign(
    async (
      input: Parameters<typeof fetch>[0],
      init?: Parameters<typeof fetch>[1],
    ) => {
      const request = new Request(input, init);
      const url = new URL(request.url);
      if (request.method === "PATCH") {
        requests.push({ method: "PATCH", body: await request.json() });
        return Response.json({});
      }
      requests.push({
        method: request.method,
        where: url.searchParams.get("where"),
      });
      if (url.pathname.includes("/meta/"))
        return Response.json({ columns: [] });
      return Response.json({
        list: [{ Id: 1, Name: "Alice" }],
        pageInfo: { totalRows: 1 },
      });
    },
    { preconnect: originalFetch.preconnect },
  );
  return requests;
};
