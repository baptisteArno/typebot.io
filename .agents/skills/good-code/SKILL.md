---
name: good-code
description: Use when writing, changing, or reviewing code in this repository including authorization, outbound requests, self-hosted deployments, schemas, errors, Forge blocks, concurrency, tests, naming, and Effect code.
---

Biome checks formatting and its generic rules. This skill holds the judgment it cannot check: read it before writing a change, and review a diff against it. Each principle comes from a bug that shipped or a review finding on this repository. Never add a line here yourself: propose the principle to the user, who decides.

## 1. Every piece of code earns its place

- Fix the case at hand with the smallest change that makes it correct; prefer deleting or narrowing code to adding a guard beside it.
- No mechanism or concept the change does not need now: a new table, setting, flag, or abstraction waits for its second real case, and the handoff says why each new one exists.
- A change that a review asks for shows a real case the code before it handles wrong: an input it accepts, a bug it lets through, a caller it breaks. Without one, the handoff presents it as hypothetical, with its cost, and the user decides.

## 2. Build with Effect

- Prefer Effect where it fits the surrounding code. Check the pinned Effect V4 beta source when relying on unfamiliar or version-sensitive behavior. Use `opensrc path effect@<version>` and the repository's `LLMS.md` when needed.
- Before writing a helper, a retry, a cache or a parser, search the pinned Effect source for an existing primitive (`Schema`, `Schedule`, `Cache`, `Option`, `Array`, `DateTime`, `HttpClient`). Write your own only when that search finds nothing suitable.
- A new domain package follows `packages/spaces`: `domain/` holds schemas and errors, `application/` services and use cases, `infrastructure/` the Prisma repositories, `drivers/` the oRPC handlers and React components.

## 3. Types tell the truth

- Avoid `as` type assertions: narrow or parse the value to get the right type. `as const` is fine.
- Rely on inference; we tend not to declare types.
- The narrowest schema that rejects every invalid state, such as a credentials form that requires both the client ID and the secret instead of two optional fields.
- Stored data outlives its schema: published bots, older bot versions, and session state in the database still parse after a schema or dependency change, such as a Zod upgrade.

## 4. Every resource is authorized where it is used

- A handler loads the resource with the access check of the action it performs, read or write, before acting on it, and answers `NOT_FOUND` to a caller who may not read it. Reuse the existing predicates (`isReadTypebotForbidden`, `isReadTypebotDesignForbidden` for the design a public flow share opens, `isWriteTypebotForbidden`, `isReadWorkspaceFobidden`, `isWriteWorkspaceForbidden`, `isAdminWriteWorkspaceForbidden`) instead of rewriting their rules, since they cover guests and every collaborator type.
- Whatever the input references by ID, such as credentials, uploads, a linked or source bot, a session, or a custom domain, is checked to belong to the caller's workspace or to the bot being run, and to be readable by the caller.
- Compare hostnames and domains case-insensitively, and trust a forwarded header only from a proxy the deployment controls.

## 5. Untrusted destinations and code stay contained

- A server-side request to a URL a user or a bot controls, such as an HTTP Request block, an AI provider base URL, an SMTP host, or a Forge block endpoint, goes through `safeKy` or `safeFetch` from `@typebot.io/lib`, which apply the SSRF policy of `packages/lib/src/ssrf`.
- Code a bot runs, such as a Script block, can read everything in its JavaScript realm: never expose a secret, a session or preview identifier, or credentials there.

## 6. Every deployment keeps working

- Typebot is self-hosted. A change holds for every topology in `apps/docs/self-hosting`: without Stripe or any other optional environment variable, with builder and viewer on localhost ports or on sibling subdomains, and on a fresh install as well as on an existing one. An absent optional variable turns its feature off, never crashes.
- A deploy is not atomic: a builder tab loaded before it and embeds pinned to an older version keep calling the API, so an API change keeps them working or fails them safely.
- A package deployed on its own, such as `partykit` or `apps/workflows`, redeploys when a dependency it gains changes: update its deploy workflow trigger in the same change.

## 7. A run leaves a coherent state

- A block or action that fails or returns early still sets or clears every variable it maps, so a later step never reads a value from a previous run.
- An irreversible external side effect, such as creating a Stripe price, sending an email, or calling a webhook, comes after every validation and confirmation it depends on.
- A background job survives a failing notification: catch it, log it, and go on with the rest of the job.
- A limit or uniqueness check, such as seats or free workspaces, holds under concurrent requests: lock the row it depends on inside the transaction, such as an update of the workspace, before counting, never read then write.
- A cleanup or migration over many rows works in batches, each one below the transaction timeout.

## 8. Failures tell the caller what to do

- Answer an error the caller caused, such as an invalid input, a missing resource, or a token a third party rejected, with a 4xx whose message says what to fix; keep 5xx for failures on our side.
- An error a bot creator can fix while their bot runs goes to the result's logs with that fix, not to an exception that ends the chat.

## 9. Names and files explain themselves

- Prefer a file named after its primary export. Keep closely related functions together when that makes the domain easier to follow.
- Very explicit names that state the exact business condition.
- A comment says only what code cannot: a non-local invariant, an external constraint, a deliberate deviation. Before keeping one, try to rename the code below it until the name says it.

## 10. Tests prove behavior

- A bug fix comes with a test that fails without it, written from the reported case.
- An authorization fix tests the caller who must be refused, not only the one who passes.
- Every assertion can fail: assert the value or the error the user would see, not that a mock was called.
