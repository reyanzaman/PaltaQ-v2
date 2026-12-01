-- Runtime also initializes this table, allowing recovery without a separate
-- migration deployment when an inactive database first becomes available.
CREATE TABLE IF NOT EXISTS "OfflineMutationReceipt" (
  "key" TEXT PRIMARY KEY,
  "fingerprint" TEXT NOT NULL,
  "status" INTEGER NOT NULL,
  "body" TEXT NOT NULL,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
