CREATE TABLE "StorefrontQuote" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "buyerSessionHash" TEXT NOT NULL,
  "merchantId" INTEGER NOT NULL,
  "integrationId" TEXT NOT NULL,
  "seller" TEXT NOT NULL,
  "lines" JSONB NOT NULL,
  "subtotalCents" BIGINT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiresAt" TIMESTAMP(3) NOT NULL
);
CREATE INDEX "StorefrontQuote_expiresAt_idx" ON "StorefrontQuote"("expiresAt");
