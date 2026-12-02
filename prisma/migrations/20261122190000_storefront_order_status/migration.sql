ALTER TABLE "StorefrontOrder"
  ADD COLUMN "storeEventAt" TIMESTAMP(3),
  ADD COLUMN "storePaid" BOOLEAN NOT NULL DEFAULT false;
