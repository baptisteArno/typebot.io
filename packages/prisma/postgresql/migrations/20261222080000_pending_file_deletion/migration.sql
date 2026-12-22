ALTER TABLE "Typebot" ADD COLUMN "resultsExportVersion" TEXT;

CREATE TABLE "PendingFileDeletion" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "typebotId" TEXT NOT NULL,
    "resultIds" JSONB NOT NULL,
    "deleteBot" BOOLEAN NOT NULL,
    "exportVersion" TEXT,
    "stores" JSONB NOT NULL,
    "recheck" BOOLEAN NOT NULL DEFAULT false,
    "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PendingFileDeletion_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "PendingFileDeletion_nextAttemptAt_idx" ON "PendingFileDeletion"("nextAttemptAt");
CREATE INDEX "PendingFileDeletion_typebotId_idx" ON "PendingFileDeletion"("typebotId");
