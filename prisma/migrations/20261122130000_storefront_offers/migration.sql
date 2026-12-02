ALTER TABLE "CatalogItem" ADD COLUMN "storefrontCurrency" TEXT;
ALTER TABLE "CatalogItem" ADD CONSTRAINT "CatalogItem_storefront_currency_check"
  CHECK ("storefrontCurrency" IS NULL OR "storefrontCurrency" = 'BRL');
CREATE INDEX "CatalogItem_storefront_listed_idx" ON "CatalogItem" ("integrationId", "id")
  WHERE "storefrontCurrency" IS NOT NULL AND NOT "deleted";
