CREATE TABLE "StorefrontDeliveryReview" (
  "id" TEXT PRIMARY KEY,
  "quoteId" TEXT NOT NULL REFERENCES "StorefrontQuote"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "cartContext" TEXT NOT NULL,
  "shippingCents" BIGINT NOT NULL,
  "totalCents" BIGINT NOT NULL,
  "shippingMethods" JSONB NOT NULL,
  "selections" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "StorefrontDeliveryReview_quoteId_idx" ON "StorefrontDeliveryReview"("quoteId");
