CREATE TABLE "StripeAttempt" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "paymentIntentId" TEXT NOT NULL,
  "sessionId" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "email" TEXT NOT NULL,
  "amountMinor" INTEGER NOT NULL,
  "currency" TEXT NOT NULL,
  "catalogCurrency" TEXT NOT NULL DEFAULT 'BRL',
  "status" TEXT NOT NULL DEFAULT 'pending_initialize',
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" DATETIME NOT NULL
);
CREATE UNIQUE INDEX "StripeAttempt_paymentIntentId_key" ON "StripeAttempt"("paymentIntentId");

CREATE TABLE "StripeEvent" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "paymentIntentId" TEXT NOT NULL,
  "eventName" TEXT NOT NULL,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE "ProfileIdentity" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "tenantId" TEXT NOT NULL,
  "conversationId" TEXT NOT NULL,
  "email" TEXT,
  "phone" TEXT,
  "consentProfiling" BOOLEAN NOT NULL DEFAULT false,
  "consentMarketing" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" DATETIME NOT NULL
);
CREATE UNIQUE INDEX "ProfileIdentity_tenantId_conversationId_key" ON "ProfileIdentity"("tenantId", "conversationId");

CREATE TABLE "ProfileErasure" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "tenantId" TEXT NOT NULL,
  "conversationId" TEXT NOT NULL,
  "erasedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "ProfileErasure_tenantId_conversationId_key" ON "ProfileErasure"("tenantId", "conversationId");
