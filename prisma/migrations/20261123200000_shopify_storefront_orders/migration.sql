ALTER TABLE "ShopifyConnection" ADD COLUMN "grantedScopes" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "StorefrontOrder" ADD COLUMN "shopifyDraftId" TEXT, ADD COLUMN "shopifyOrderName" TEXT;
