-- Keep legacy rows valid; new events provide a canonical body hash.
ALTER TABLE "StoreEvent" ADD COLUMN "bodyHash" TEXT;

CREATE UNIQUE INDEX "StoreEvent_integrationId_bodyHash_key"
ON "StoreEvent"("integrationId", "bodyHash");
