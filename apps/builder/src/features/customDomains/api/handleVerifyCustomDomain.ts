import { ORPCError } from "@orpc/server";
import { env } from "@typebot.io/env";
import prisma from "@typebot.io/prisma";
import type {
  DomainResponse,
  DomainVerificationStatus,
} from "@typebot.io/schemas/features/customDomains";
import type { User } from "@typebot.io/user/schemas";
import { z } from "zod";
import { isWriteWorkspaceForbidden } from "@/features/workspace/helpers/isWriteWorkspaceForbidden";
import { findCustomDomainByCaseInsensitiveName } from "../helpers/findCustomDomainByCaseInsensitiveName";
import { toVercelDomainPathSegment } from "../helpers/toVercelDomainPathSegment";
import type {
  DomainConfigResponse,
  DomainVerificationResponse,
} from "../types";

export const verifyCustomDomainInputSchema = z.object({
  workspaceId: z.string(),
  name: z.string(),
});

export const handleVerifyCustomDomain = async ({
  input: { workspaceId, name },
  context: { user },
}: {
  input: z.infer<typeof verifyCustomDomainInputSchema>;
  context: { user: Pick<User, "id"> };
}) => {
  const workspace = await prisma.workspace.findFirst({
    where: { id: workspaceId },
    select: {
      members: {
        select: {
          userId: true,
          role: true,
        },
      },
      customDomains: { select: { name: true } },
    },
  });

  if (!workspace || isWriteWorkspaceForbidden(workspace, user))
    throw new ORPCError("NOT_FOUND", { message: "Workspace not found" });

  const customDomain = findCustomDomainByCaseInsensitiveName(
    workspace.customDomains,
    name,
  );

  if (!customDomain)
    throw new ORPCError("NOT_FOUND", { message: "Custom domain not found" });

  const domainPathSegment = toVercelDomainPathSegment(customDomain.name);

  let status: DomainVerificationStatus = "Valid Configuration";

  const [domainJson, configJson] = await Promise.all([
    getDomainResponse(domainPathSegment),
    getConfigResponse(domainPathSegment),
  ]);

  if (domainJson?.error?.code === "not_found") {
    status = "Domain Not Found";
  } else if (domainJson.error) {
    throw new ORPCError("INTERNAL_SERVER_ERROR", {
      message: domainJson.error.message,
    });
  } else if (!domainJson.verified) {
    status = "Pending Verification";
    const verificationJson = await verifyDomain(domainPathSegment);

    if (verificationJson?.verified) {
      status = "Valid Configuration";
    }
  } else if (configJson.misconfigured) {
    status = "Invalid Configuration";
  } else {
    status = "Valid Configuration";
  }

  return {
    status,
    domainJson,
  };
};

const getDomainResponse = async (
  domainPathSegment: string,
): Promise<DomainResponse & { error: { code: string; message: string } }> => {
  return await fetch(
    `https://api.vercel.com/v9/projects/${env.NEXT_PUBLIC_VERCEL_VIEWER_PROJECT_NAME}/domains/${domainPathSegment}?teamId=${env.VERCEL_TEAM_ID}`,
    {
      method: "GET",
      headers: {
        Authorization: `Bearer ${env.VERCEL_TOKEN}`,
        "Content-Type": "application/json",
      },
    },
  ).then((res) => {
    return res.json();
  });
};

const getConfigResponse = async (
  domainPathSegment: string,
): Promise<DomainConfigResponse> => {
  return await fetch(
    `https://api.vercel.com/v6/domains/${domainPathSegment}/config?teamId=${env.VERCEL_TEAM_ID}`,
    {
      method: "GET",
      headers: {
        Authorization: `Bearer ${env.VERCEL_TOKEN}`,
        "Content-Type": "application/json",
      },
    },
  ).then((res) => res.json());
};

const verifyDomain = async (
  domainPathSegment: string,
): Promise<DomainVerificationResponse> => {
  return await fetch(
    `https://api.vercel.com/v9/projects/${env.NEXT_PUBLIC_VERCEL_VIEWER_PROJECT_NAME}/domains/${domainPathSegment}/verify?teamId=${env.VERCEL_TEAM_ID}`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.VERCEL_TOKEN}`,
        "Content-Type": "application/json",
      },
    },
  ).then((res) => res.json());
};
