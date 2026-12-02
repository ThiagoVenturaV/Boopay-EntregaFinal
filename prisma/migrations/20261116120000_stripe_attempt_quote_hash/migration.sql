-- AlterTable
ALTER TABLE "StripeAttempt" ADD COLUMN "quoteHash" TEXT;

-- CreateIndex
CREATE INDEX "StripeAttempt_sessionId_quoteHash_idx" ON "StripeAttempt"("sessionId", "quoteHash");
