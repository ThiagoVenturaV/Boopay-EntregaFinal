ALTER TABLE "StorefrontQuote"
  ADD COLUMN "ucpDeliveryState" TEXT,
  ADD COLUMN "ucpDeliveryLockUntil" TIMESTAMP(3);
