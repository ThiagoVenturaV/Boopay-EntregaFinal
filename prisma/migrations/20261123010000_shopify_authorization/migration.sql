ALTER TABLE "Integration" ADD COLUMN "platform" TEXT NOT NULL DEFAULT 'woocommerce';

CREATE TABLE "ShopifyConnection" (
  "shop" TEXT PRIMARY KEY,
  "integrationId" TEXT NOT NULL UNIQUE REFERENCES "Integration"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "tokenBundle" TEXT NOT NULL,
  "accessExpiresAt" TIMESTAMP(3) NOT NULL,
  "refreshExpiresAt" TIMESTAMP(3) NOT NULL,
  "connectedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE "ShopifyAuthorization" (
  "stateHash" TEXT PRIMARY KEY,
  "portalSession" TEXT NOT NULL,
  "shop" TEXT NOT NULL,
  "merchantId" INTEGER NOT NULL,
  "tenantId" TEXT NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL
);

CREATE INDEX "ShopifyAuthorization_expiresAt_idx" ON "ShopifyAuthorization"("expiresAt");
