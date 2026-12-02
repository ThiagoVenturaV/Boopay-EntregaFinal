-- CreateTable
CREATE TABLE "CatalogEmbedding" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "integrationId" TEXT NOT NULL,
    "sourceId" INTEGER NOT NULL,
    "productRef" TEXT NOT NULL,
    "contentHash" TEXT NOT NULL,
    "contentVersion" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "dims" INTEGER NOT NULL,
    "vectorJson" TEXT NOT NULL,
    "deleted" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CatalogEmbedding_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CatalogEmbedding_tenantId_model_deleted_idx" ON "CatalogEmbedding"("tenantId", "model", "deleted");

-- CreateIndex
CREATE UNIQUE INDEX "CatalogEmbedding_integrationId_sourceId_model_key" ON "CatalogEmbedding"("integrationId", "sourceId", "model");
