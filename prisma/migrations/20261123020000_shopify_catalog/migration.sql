ALTER TABLE "ShopifyConnection"
  ADD COLUMN "syncState" JSONB,
  ADD COLUMN "lastCatalogSyncAt" TIMESTAMP(3);

CREATE TABLE "ShopifyCatalogIdentity" (
  "id" SERIAL PRIMARY KEY,
  "shop" TEXT NOT NULL REFERENCES "ShopifyConnection"("shop") ON DELETE CASCADE ON UPDATE CASCADE,
  "remoteId" TEXT NOT NULL,
  UNIQUE ("shop", "remoteId")
);

CREATE TABLE "ShopifyCatalogStage" (
  "shop" TEXT NOT NULL REFERENCES "ShopifyConnection"("shop") ON DELETE CASCADE ON UPDATE CASCADE,
  "sourceId" INTEGER NOT NULL,
  "snapshot" TEXT NOT NULL,
  "productRef" TEXT NOT NULL,
  "contentHash" TEXT NOT NULL,
  "vectorJson" TEXT NOT NULL,
  PRIMARY KEY ("shop", "sourceId")
);
