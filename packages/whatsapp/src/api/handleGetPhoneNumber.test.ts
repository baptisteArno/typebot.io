import { createServer, type Server } from "node:http";
import { RejectedRequestORPCError } from "@typebot.io/config/orpc/RejectedRequestORPCError";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { handleGetPhoneNumber } from "./handleGetPhoneNumber";

const metaApi = vi.hoisted(() => ({
  env: { WHATSAPP_CLOUD_API_URL: "" },
  status: 401,
}));

vi.mock("@typebot.io/env", () => ({ env: metaApi.env }));

let server: Server;

beforeAll(async () => {
  server = createServer((_req, res) => {
    res.writeHead(metaApi.status, { "content-type": "application/json" });
    res.end(
      JSON.stringify({ error: { message: "Invalid OAuth access token" } }),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No port");
  metaApi.env.WHATSAPP_CLOUD_API_URL = `http://127.0.0.1:${address.port}`;
});

afterAll(() => {
  server.close();
});

const getPhoneNumber = () =>
  handleGetPhoneNumber({
    input: { systemToken: "user-token", phoneNumberId: "phone-number-id" },
    context: { user: { id: "user-id", email: "user@example.com" } },
  });

describe("handleGetPhoneNumber", () => {
  it("answers 400 with Meta's reply when Meta rejects the user's token", async () => {
    metaApi.status = 401;

    const error = await getPhoneNumber().catch((err) => err);

    expect(error).toBeInstanceOf(RejectedRequestORPCError);
    expect(error).toMatchObject({
      code: "BAD_REQUEST",
      data: { details: expect.stringContaining("Invalid OAuth access token") },
    });
  });

  it("keeps a Meta outage as a server error", async () => {
    metaApi.status = 503;

    const error = await getPhoneNumber().catch((err) => err);

    expect(error).not.toBeInstanceOf(RejectedRequestORPCError);
    expect(error).toMatchObject({ code: "INTERNAL_SERVER_ERROR" });
  });
});
