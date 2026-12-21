import { ORPCError } from "@orpc/server";
import { auth } from "@typebot.io/auth/lib/nextAuth";
import { env } from "@typebot.io/env";
import { z } from "zod";
import { isSameOriginRequest } from "@/features/auth/helpers/isSameOriginRequest";
import { getAuthorizedGoogleSheetsConnection } from "@/features/blocks/integrations/googleSheets/api/getAuthorizedGoogleSheetsConnection";
import { getGoogleSheetsConsentRedirect } from "@/features/blocks/integrations/googleSheets/api/getGoogleSheetsConsentRedirect";

const formSchema = z.object({
  workspaceId: z.string().min(1),
  credentialsId: z.string().min(1),
  email: z.string().trim().email(),
  redirectUrl: z.string().optional(),
});

export async function POST(request: Request) {
  if (!isSameOriginRequest(request.headers, env.NEXTAUTH_URL))
    return new Response("Start from your workspace settings.", { status: 403 });
  const session = await auth();
  if (!session?.user) return new Response("Sign in first.", { status: 401 });
  if (!env.GOOGLE_SHEETS_CLIENT_ID || !env.GOOGLE_SHEETS_CLIENT_SECRET)
    return new Response("Google Sheets is not configured.", { status: 400 });
  const body = await request.formData().catch(() => null);
  const form = formSchema.safeParse(body && Object.fromEntries(body));
  if (!form.success)
    return new Response("Confirm the Google account email.", { status: 400 });
  const { workspaceId, credentialsId, email } = form.data;
  try {
    const { name, snapshotHash } = await getAuthorizedGoogleSheetsConnection({
      workspaceId,
      credentialsId,
      user: session.user,
    });
    if (name.toLowerCase() !== email.toLowerCase())
      return new Response("Check the email in your workspace settings.", {
        status: 400,
      });
    const { headers } = getGoogleSheetsConsentRedirect({
      userId: session.user.id,
      input: { workspaceId, redirectUrl: form.data.redirectUrl },
      reconnect: { credentialsId, snapshotHash },
    });
    return Response.json(
      { consentUrl: headers.location },
      {
        headers: {
          "Set-Cookie": headers["set-cookie"],
          "Cache-Control": "no-store",
        },
      },
    );
  } catch (error) {
    if (error instanceof ORPCError && error.code === "NOT_FOUND")
      return new Response("Sheets connection not found.", { status: 404 });
    throw error;
  }
}
