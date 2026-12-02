ALTER TABLE "Integration" ADD COLUMN "externalCheckoutEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "StorefrontQuote" ADD COLUMN "externalCheckoutOffered" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "externalHandoffAt" TIMESTAMP(3);
CREATE INDEX "StorefrontQuote_merchantId_createdAt_idx" ON "StorefrontQuote"("merchantId", "createdAt");
