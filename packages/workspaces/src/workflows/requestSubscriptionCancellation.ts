import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { WorkspaceCleanupDependencies } from "../application/finishWorkspaceCleanup";

const signatureHeader = "x-workspace-cleanup-signature";
const requestSchema = z.object({
  workspaceId: z.string().min(1),
  workflowId: z.string().min(1),
  stripeId: z.string().min(1),
  issuedAt: z.number(),
});

export const requestSubscriptionCancellation: WorkspaceCleanupDependencies["cancelSubscriptions"] =
  async (stripeId, { workspaceId, workflowId }) => {
    const secret = process.env.WORKFLOWS_RPC_SECRET;
    if (!secret || !workflowId)
      throw new Error("Missing workflow authorization");

    const body = JSON.stringify({
      workspaceId,
      workflowId,
      stripeId,
      issuedAt: Date.now(),
    });
    // During RPC rotation different Builder instances can use either key.
    const signatures = [sign(body, secret)];
    const nextSecret = process.env.WORKFLOWS_RPC_NEXT_SECRET;
    if (nextSecret) signatures.push(sign(body, nextSecret));

    const response = await fetch(
      new URL(
        "/api/internal/workspaces/cancel-subscriptions",
        process.env.NEXTAUTH_URL,
      ),
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          [signatureHeader]: signatures.join(","),
        },
        body,
        redirect: "error",
        signal: AbortSignal.timeout(60_000),
      },
    );
    if (response.status !== 204)
      throw new Error(
        `Builder could not cancel subscriptions (${response.status})`,
      );
  };

export const readSignedCancellationRequest = async (request: Request) => {
  const secret = process.env.WORKFLOWS_RPC_SECRET;
  const signatures = request.headers.get(signatureHeader);
  if (!secret || !signatures) return;
  const body = await request.text();
  const expected = Buffer.from(sign(body, secret));
  const authenticated = signatures.split(",").some((value) => {
    const received = Buffer.from(value.trim());
    return (
      received.length === expected.length && timingSafeEqual(received, expected)
    );
  });
  if (!authenticated) return;
  const parsed = requestSchema.safeParse(JSON.parse(body));
  if (!parsed.success || Math.abs(Date.now() - parsed.data.issuedAt) > 60_000)
    return;
  return parsed.data;
};

const sign = (body: string, secret: string) =>
  createHmac("sha256", secret)
    .update("workspace-subscription-cancellation\n")
    .update(body)
    .digest("base64url");
