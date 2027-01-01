# Linked draft preview authorization

Run against a disposable local PostgreSQL database named `typebot_link_qa`:

```sh
DATABASE_URL=postgresql://USER:PASSWORD@localhost:PORT/typebot_link_qa bunx nx db:push prisma
LINK_PREVIEW_TEST_DATABASE_URL=postgresql://USER:PASSWORD@localhost:PORT/typebot_link_qa bunx nx test-linked-preview
```

The explicit test URL is required and restricted to loopback. Tests create unique
synthetic users, memberships, collaborations and bots, and remove their fixtures.
They do not use the saved browser auth file or production identities. The root
Nx target keeps this integration suite separate from Bun suites mocking Prisma.

Coverage uses the real Prisma/PostgreSQL queries, preview start and continuation
handlers, session serialization, linked-bot execution and builder HTTP-test
handler. Only the final outbound HTTP send is replaced with a payload capture;
server-side user-code execution is disabled. This is handler integration testing,
not browser/HTTP routing or authentication middleware end-to-end coverage.

The matrix covers GUEST shared/unshared drafts, MEMBER, ADMIN, a collaborator removed
from the workspace, outsider and missing preview identity.
It also covers delayed execution, immediate execution, access revoked after start,
recursive children, dynamic destination groups, self links, the same-workspace
boundary and published snapshots.

## Compatibility

The server stores `previewUserId` in new authenticated preview sessions and checks
that user's current access each time another draft is fetched. No database
migration is needed (session state is JSON). Older preview sessions have no
identity and can't continue: start them again. Template previews
have no authenticated draft identity and cannot fetch another draft. Self links
and published execution retain their existing behavior. All engine instances
serving start/continue must run the fix; old instances do not enforce this check.

A saved preview stops once the person who started it can't read one of its
bots anymore. Until then its session ID remains a bearer capability: this suite does not
cover session ownership.

The exploitable entry requires access to a preview in the target workspace.
Membership in an unrelated workspace alone does not establish that entry path.
Previews run the HTTP request, Google Sheets, OpenAI, Forge and Script blocks of a
bot only while the user can edit that bot. Otherwise the preview continues and
skips them. It also replaces a payment with a button, and runs custom Set variable
code on the server without requests. Template previews and published bots are
unchanged.
The HTTP test requires write access to the entry bot and expands only linked bots
readable by the requesting user, preserving explicit cross-workspace
collaboration in this helper. Runtime execution retains its same-workspace limit.
