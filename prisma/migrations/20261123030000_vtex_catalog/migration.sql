ALTER TABLE "ShopifyCatalogStage" RENAME TO "ManagedCatalogStage";
ALTER TABLE "ManagedCatalogStage" ADD COLUMN "integrationId" TEXT;
UPDATE "ManagedCatalogStage" stage SET "integrationId" = connection."integrationId"
FROM "ShopifyConnection" connection WHERE connection.shop = stage.shop;
ALTER TABLE "ManagedCatalogStage" DROP CONSTRAINT "ShopifyCatalogStage_pkey";
ALTER TABLE "ManagedCatalogStage" DROP COLUMN shop;
ALTER TABLE "ManagedCatalogStage" ALTER COLUMN "integrationId" SET NOT NULL;
ALTER TABLE "ManagedCatalogStage" ADD CONSTRAINT "ManagedCatalogStage_pkey" PRIMARY KEY ("integrationId", "sourceId");
ALTER TABLE "ManagedCatalogStage" ADD CONSTRAINT "ManagedCatalogStage_integrationId_fkey"
  FOREIGN KEY ("integrationId") REFERENCES "Integration"(id) ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "VtexConnection" (
  "integrationId" TEXT PRIMARY KEY REFERENCES "Integration"(id) ON DELETE CASCADE ON UPDATE CASCADE,
  "account" TEXT NOT NULL,
  "salesChannel" INTEGER NOT NULL,
  "seller" TEXT NOT NULL,
  "encryptedKeys" TEXT NOT NULL,
  "nextPage" INTEGER NOT NULL DEFAULT 1,
  "previousPageIds" TEXT,
  "syncStartedAt" TIMESTAMP(3),
  "lastCatalogSyncAt" TIMESTAMP(3)
);
CREATE UNIQUE INDEX "VtexConnection_account_salesChannel_seller_key" ON "VtexConnection"("account", "salesChannel", "seller");
