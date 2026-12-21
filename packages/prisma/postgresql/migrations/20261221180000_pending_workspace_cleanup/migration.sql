CREATE TABLE "PendingWorkspaceCleanup" (
    "workspaceId" TEXT NOT NULL,
    "requestedById" TEXT,
    "claimableCustomPlanId" TEXT,
    "checkoutExpiresAt" TIMESTAMP(3) NOT NULL,
    "stripeIds" JSONB NOT NULL,
    "stripeIdToRecheck" TEXT,
    "stripeRecheckAt" TIMESTAMP(3),
    "hasFilesToDelete" BOOLEAN NOT NULL,
    "workflowId" TEXT,
    "claimedUntil" TIMESTAMP(3),

    CONSTRAINT "PendingWorkspaceCleanup_pkey" PRIMARY KEY ("workspaceId")
);

CREATE INDEX "PendingWorkspaceCleanup_claimedUntil_idx" ON "PendingWorkspaceCleanup"("claimedUntil");

CREATE UNIQUE INDEX "PendingWorkspaceCleanup_claimableCustomPlanId_key" ON "PendingWorkspaceCleanup"("claimableCustomPlanId");
