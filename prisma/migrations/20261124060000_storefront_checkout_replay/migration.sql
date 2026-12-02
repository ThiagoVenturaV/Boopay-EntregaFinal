CREATE TABLE "StorefrontCheckoutReplay" (
  "scopeHash" TEXT NOT NULL,
  "requestHash" TEXT NOT NULL,
  "response" JSONB NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "StorefrontCheckoutReplay_pkey" PRIMARY KEY ("scopeHash")
);

CREATE INDEX "StorefrontCheckoutReplay_expiresAt_idx" ON "StorefrontCheckoutReplay"("expiresAt");
