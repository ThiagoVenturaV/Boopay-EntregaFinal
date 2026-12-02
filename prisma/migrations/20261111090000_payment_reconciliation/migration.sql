ALTER TABLE "ChatOrder"
ADD COLUMN "paymentIntentId" TEXT,
ADD COLUMN "refundedCents" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "refundPendingCents" INTEGER NOT NULL DEFAULT 0;

CREATE UNIQUE INDEX "ChatOrder_paymentIntentId_key" ON "ChatOrder"("paymentIntentId");

ALTER TABLE "StripeAttempt"
ADD COLUMN "refundedAmountMinor" INTEGER NOT NULL DEFAULT 0;

CREATE TABLE "StripeOperation" (
    "id" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "paymentIntentId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "amountMinor" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "providerObjectId" TEXT,
    "errorCode" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StripeOperation_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "StripeOperation_reference_key" ON "StripeOperation"("reference");
CREATE INDEX "StripeOperation_paymentIntentId_kind_status_idx" ON "StripeOperation"("paymentIntentId", "kind", "status");

ALTER TABLE "StripeOperation"
ADD CONSTRAINT "StripeOperation_paymentIntentId_fkey"
FOREIGN KEY ("paymentIntentId") REFERENCES "StripeAttempt"("paymentIntentId")
ON DELETE CASCADE ON UPDATE CASCADE;
