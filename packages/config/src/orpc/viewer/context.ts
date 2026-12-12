export function createContext({
  req,
  authenticate,
}: {
  req: Request;
  authenticate: () => Promise<{ id: string; email: string } | null>;
}) {
  return {
    apiOrigin: new URL(req.url).origin,
    origin: req.headers.get("origin") ?? undefined,
    iframeReferrerOrigin:
      req.headers.get("x-typebot-iframe-referrer-origin") ?? undefined,
    requestHost: {
      host: req.headers.get("host") ?? undefined,
      forwardedHost: req.headers.get("x-forwarded-host") ?? undefined,
    },
    authenticate,
  };
}

export type Context = ReturnType<typeof createContext>;
