CREATE TABLE "SalesPlaybook" (
  "merchantId" INTEGER NOT NULL,
  "revision" INTEGER NOT NULL DEFAULT 1,
  "draft" JSONB NOT NULL,
  "published" JSONB,
  "previous" JSONB,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "updatedBy" TEXT NOT NULL,
  CONSTRAINT "SalesPlaybook_pkey" PRIMARY KEY ("merchantId"),
  CONSTRAINT "SalesPlaybook_merchantId_fkey" FOREIGN KEY ("merchantId") REFERENCES "Merchant"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
