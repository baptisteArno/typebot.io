# Workspace deletion

Apply the primary database schema changes before updating Workflows and Builder. The workflow service needs the same Typebot database and S3 bucket as Builder. Keep its separate PostgreSQL workflow journal in `WORKFLOWS_DATABASE_URL`. Configure the shared `WORKFLOWS_RPC_SECRET` and Builder's `WORKFLOWS_RPC_URL` for the authenticated RPC.

Stripe credentials stay in Builder. Workflows signs cancellation requests with the shared RPC secret and posts them to `/api/internal/workspaces/cancel-subscriptions` on Builder. Set `NEXTAUTH_URL` on Workflows to Builder's reachable origin, using HTTPS in production without redirects. Builder checks the current deletion request and customer before canceling. Workflows retries until Builder acknowledges success, including during a rolling deploy.

Builder revokes access and records the request in one transaction. If the RPC is interrupted, the worker picks up the request within its next one-minute scan. After the first activity, Effect owns retries. Storage and billing start after the database purge and keep independent progress. A missing credential for a required step leaves the step pending. Fix the worker configuration and let the workflow resume.

Builder records a second Stripe check five minutes after the request for customers that could have a reactivation in flight. This also covers a missing subscription creation webhook.

A completed cleanup retains the workspace and optional custom plan references for seven days to process late Stripe checkouts. A receipt with no requester, no queued customers, no scheduled Stripe check and no files left means cleanup succeeded.
