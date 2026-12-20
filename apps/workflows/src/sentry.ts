import * as Sentry from "@sentry/bun";

Sentry.init({
  dsn: process.env.SENTRY_DSN,
  enabled: Boolean(process.env.SENTRY_DSN),
  // Bun captures request headers before the RPC middleware runs.
  integrations: [
    Sentry.requestDataIntegration({ include: { headers: false } }),
  ],
  serverName: "workflows",
});
