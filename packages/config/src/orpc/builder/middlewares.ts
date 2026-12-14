import { oo } from "@orpc/openapi";
import { os as baseOs, ORPCError } from "@orpc/server";
import * as Sentry from "@sentry/nextjs";
import { env } from "@typebot.io/env";
import { RejectedRequestORPCError } from "../RejectedRequestORPCError";
import type { Context } from "./context";

export const os = baseOs.$context<Context>().errors({
  BAD_REQUEST: {},
  UNAUTHORIZED: {},
  FORBIDDEN: {},
  NOT_FOUND: {},
  INTERNAL_SERVER_ERROR: {},
});

const webhookUrlPaths = [
  "builderWhatsAppRouter/previewWebhookProcedure",
  "builderWhatsAppRouter/subscribePreviewWebhook",
  "emailRouter/resendWebhook",
];

const sentryMiddleware = os.middleware(async ({ next, path }) => {
  try {
    return await next();
  } catch (error) {
    if (env.NODE_ENV !== "production") console.error(error);
    const sentryLevel = getSentryLevel(error, path.join("/"));
    if (sentryLevel) {
      if (error instanceof ORPCError && error.code?.includes("BAD_REQUEST")) {
        const orpcErrorData = JSON.stringify(error.data);
        Sentry.addBreadcrumb({
          data: {
            orpcErrorData,
          },
        });
        console.log("orpcErrorData", orpcErrorData);
      }
      Sentry.captureException(error, { level: sentryLevel });
    }
    throw error;
  }
});

const getSentryLevel = (error: unknown, path: string) => {
  if (error instanceof RejectedRequestORPCError) return "warning";
  if (
    error instanceof ORPCError &&
    !error.code?.includes("INTERNAL_SERVER_ERROR") &&
    !webhookUrlPaths.includes(path)
  )
    return;
  return "error";
};

const requireAuth = oo.spec(
  os.middleware(async ({ next, context }) => {
    const user = await context.authenticate();
    if (user) {
      Sentry.setUser({ id: user.id });
      return next({
        context: {
          ...context,
          user,
        },
      });
    }
    throw new ORPCError("UNAUTHORIZED", {
      message: "You must be logged in to access this resource",
    });
  }),
  {
    security: [{ Authorization: [] }],
  },
);

const needsOptionalAuthenticatedUser = os.middleware(
  async ({ next, context }) => {
    const user = await context.authenticate();
    if (user) {
      Sentry.setUser({ id: user.id });
    }
    return next({
      context: {
        ...context,
        user,
      },
    });
  },
);

export const publicProcedure = os.use(sentryMiddleware);

export const publicProcedureWithOptionalUser = publicProcedure.use(
  needsOptionalAuthenticatedUser,
);

export const authenticatedProcedure = publicProcedure.use(requireAuth);
