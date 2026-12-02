-- CreateTable
CREATE TABLE "Merchant" (
    "id" SERIAL NOT NULL,
    "tenantId" TEXT,
    "nome" TEXT NOT NULL,
    "razao_social" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ativo',
    "consumer_key" TEXT NOT NULL,
    "consumer_secretHash" TEXT NOT NULL,
    "data_criacao" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "data_atualizacao" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Merchant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Operator" (
    "id" TEXT NOT NULL,
    "displayName" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Operator_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OperatorGrant" (
    "operatorId" TEXT NOT NULL,
    "merchantId" INTEGER NOT NULL,
    "role" TEXT NOT NULL,

    CONSTRAINT "OperatorGrant_pkey" PRIMARY KEY ("operatorId","merchantId")
);

-- CreateTable
CREATE TABLE "ConnectionCode" (
    "id" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "merchantId" INTEGER NOT NULL,
    "storeUrl" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ConnectionCode_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Integration" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "merchantId" INTEGER NOT NULL,
    "storeUrl" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "encryptedSecret" TEXT NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Integration_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReplayNonce" (
    "id" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ReplayNonce_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Product" (
    "id" SERIAL NOT NULL,
    "sku_woocommerce" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "descricao" TEXT,
    "preco" DECIMAL(65,30) NOT NULL,
    "estoque" INTEGER NOT NULL DEFAULT 0,
    "url_loja_origem" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ativo',
    "data_criacao" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "data_atualizacao" TIMESTAMP(3) NOT NULL,
    "merchant_id" INTEGER NOT NULL,

    CONSTRAINT "Product_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CatalogItem" (
    "id" TEXT NOT NULL,
    "integrationId" TEXT NOT NULL,
    "sourceId" INTEGER NOT NULL,
    "revision" BIGINT NOT NULL,
    "deleted" BOOLEAN NOT NULL DEFAULT false,
    "snapshot" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CatalogItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CatalogReceipt" (
    "id" TEXT NOT NULL,
    "integrationId" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "payloadHash" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CatalogReceipt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StoreEvent" (
    "id" TEXT NOT NULL,
    "integrationId" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "payloadHash" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "sessionHash" TEXT NOT NULL,
    "productId" INTEGER,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StoreEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Conversation" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'demo-tenant',
    "storeSource" TEXT NOT NULL DEFAULT 'demo',
    "cartVersion" INTEGER NOT NULL DEFAULT 0,
    "customerName" TEXT,
    "customerCep" TEXT,
    "preferencesJson" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Conversation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ConversationTurn" (
    "id" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "userMessage" TEXT NOT NULL,
    "assistantText" TEXT NOT NULL,
    "uiBlocksJson" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "latencyMs" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ConversationTurn_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CartLine" (
    "id" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "productRef" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "brand" TEXT NOT NULL DEFAULT 'Boopay Store',
    "category" TEXT NOT NULL DEFAULT 'Geral',
    "priceCents" INTEGER NOT NULL,
    "originalPriceCents" INTEGER,
    "qty" INTEGER NOT NULL DEFAULT 1,
    "stock" INTEGER NOT NULL DEFAULT 20,
    "imageUrl" TEXT NOT NULL DEFAULT '/products/placeholder.svg',
    "source" TEXT NOT NULL DEFAULT 'demo',
    "bundleId" TEXT,
    "bundleTitle" TEXT,
    "geoScore" INTEGER NOT NULL DEFAULT 92,
    "whyRecommended" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CartLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CartMutation" (
    "id" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "resultJson" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CartMutation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CheckoutSession" (
    "id" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'demo-tenant',
    "protocol" TEXT NOT NULL DEFAULT 'chat',
    "surface" TEXT NOT NULL DEFAULT 'boopay_sandbox',
    "status" TEXT NOT NULL DEFAULT 'draft',
    "deliveryType" TEXT,
    "cep" TEXT,
    "addressJson" TEXT,
    "paymentMethod" TEXT,
    "paymentToken" TEXT,
    "subtotalCents" INTEGER NOT NULL DEFAULT 0,
    "discountCents" INTEGER NOT NULL DEFAULT 0,
    "shippingCents" INTEGER NOT NULL DEFAULT 0,
    "taxCents" INTEGER NOT NULL DEFAULT 0,
    "totalCents" INTEGER NOT NULL DEFAULT 0,
    "itemsJson" TEXT NOT NULL DEFAULT '[]',
    "quoteVersion" INTEGER NOT NULL DEFAULT 1,
    "quoteHash" TEXT NOT NULL DEFAULT '',
    "confirmedAt" TIMESTAMP(3),
    "termsVersion" TEXT,
    "orderId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CheckoutSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChatOrder" (
    "id" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "checkoutSessionId" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'demo-tenant',
    "source" TEXT NOT NULL DEFAULT 'demo',
    "externalOrderId" TEXT,
    "protocol" TEXT NOT NULL DEFAULT 'chat',
    "surface" TEXT NOT NULL DEFAULT 'boopay_sandbox',
    "status" TEXT NOT NULL DEFAULT 'CONFIRMADO',
    "simulated" BOOLEAN NOT NULL DEFAULT true,
    "deliveryType" TEXT NOT NULL,
    "addressJson" TEXT NOT NULL,
    "paymentMethod" TEXT NOT NULL,
    "paymentStatus" TEXT NOT NULL DEFAULT 'PAID_SANDBOX',
    "subtotalCents" INTEGER NOT NULL,
    "discountCents" INTEGER NOT NULL DEFAULT 0,
    "shippingCents" INTEGER NOT NULL,
    "totalCents" INTEGER NOT NULL,
    "itemsJson" TEXT NOT NULL,
    "quoteHash" TEXT NOT NULL,
    "confirmedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ChatOrder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CustomBundle" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'demo-tenant',
    "title" TEXT NOT NULL,
    "subtitle" TEXT NOT NULL,
    "goal" TEXT NOT NULL,
    "discountPct" INTEGER NOT NULL DEFAULT 10,
    "itemsJson" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CustomBundle_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StripeAttempt" (
    "id" TEXT NOT NULL,
    "paymentIntentId" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "amountMinor" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "catalogCurrency" TEXT NOT NULL DEFAULT 'BRL',
    "status" TEXT NOT NULL DEFAULT 'pending_initialize',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StripeAttempt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StripeEvent" (
    "id" TEXT NOT NULL,
    "paymentIntentId" TEXT NOT NULL,
    "eventName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StripeEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProfileIdentity" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "email" TEXT,
    "phone" TEXT,
    "consentProfiling" BOOLEAN NOT NULL DEFAULT false,
    "consentMarketing" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProfileIdentity_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProfileErasure" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "erasedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProfileErasure_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Merchant_email_key" ON "Merchant"("email");

-- CreateIndex
CREATE INDEX "Merchant_tenantId_idx" ON "Merchant"("tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "Operator_tokenHash_key" ON "Operator"("tokenHash");

-- CreateIndex
CREATE INDEX "OperatorGrant_merchantId_idx" ON "OperatorGrant"("merchantId");

-- CreateIndex
CREATE UNIQUE INDEX "ConnectionCode_codeHash_key" ON "ConnectionCode"("codeHash");

-- CreateIndex
CREATE INDEX "ConnectionCode_expiresAt_idx" ON "ConnectionCode"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "Integration_tokenHash_key" ON "Integration"("tokenHash");

-- CreateIndex
CREATE INDEX "Integration_tenantId_merchantId_idx" ON "Integration"("tenantId", "merchantId");

-- CreateIndex
CREATE INDEX "ReplayNonce_expiresAt_idx" ON "ReplayNonce"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "Product_merchant_id_sku_woocommerce_key" ON "Product"("merchant_id", "sku_woocommerce");

-- CreateIndex
CREATE UNIQUE INDEX "CatalogItem_integrationId_sourceId_key" ON "CatalogItem"("integrationId", "sourceId");

-- CreateIndex
CREATE UNIQUE INDEX "CatalogReceipt_integrationId_eventId_key" ON "CatalogReceipt"("integrationId", "eventId");

-- CreateIndex
CREATE UNIQUE INDEX "StoreEvent_integrationId_eventId_key" ON "StoreEvent"("integrationId", "eventId");

-- CreateIndex
CREATE INDEX "Conversation_tenantId_idx" ON "Conversation"("tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "ConversationTurn_conversationId_requestId_key" ON "ConversationTurn"("conversationId", "requestId");

-- CreateIndex
CREATE UNIQUE INDEX "CartLine_conversationId_productRef_key" ON "CartLine"("conversationId", "productRef");

-- CreateIndex
CREATE UNIQUE INDEX "CartMutation_conversationId_requestId_key" ON "CartMutation"("conversationId", "requestId");

-- CreateIndex
CREATE INDEX "CheckoutSession_conversationId_status_idx" ON "CheckoutSession"("conversationId", "status");

-- CreateIndex
CREATE INDEX "ChatOrder_conversationId_idx" ON "ChatOrder"("conversationId");

-- CreateIndex
CREATE UNIQUE INDEX "ChatOrder_checkoutSessionId_key" ON "ChatOrder"("checkoutSessionId");

-- CreateIndex
CREATE UNIQUE INDEX "StripeAttempt_paymentIntentId_key" ON "StripeAttempt"("paymentIntentId");

-- CreateIndex
CREATE UNIQUE INDEX "ProfileIdentity_tenantId_conversationId_key" ON "ProfileIdentity"("tenantId", "conversationId");

-- CreateIndex
CREATE UNIQUE INDEX "ProfileErasure_tenantId_conversationId_key" ON "ProfileErasure"("tenantId", "conversationId");

-- AddForeignKey
ALTER TABLE "OperatorGrant" ADD CONSTRAINT "OperatorGrant_operatorId_fkey" FOREIGN KEY ("operatorId") REFERENCES "Operator"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OperatorGrant" ADD CONSTRAINT "OperatorGrant_merchantId_fkey" FOREIGN KEY ("merchantId") REFERENCES "Merchant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConnectionCode" ADD CONSTRAINT "ConnectionCode_merchantId_fkey" FOREIGN KEY ("merchantId") REFERENCES "Merchant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Integration" ADD CONSTRAINT "Integration_merchantId_fkey" FOREIGN KEY ("merchantId") REFERENCES "Merchant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Product" ADD CONSTRAINT "Product_merchant_id_fkey" FOREIGN KEY ("merchant_id") REFERENCES "Merchant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CatalogItem" ADD CONSTRAINT "CatalogItem_integrationId_fkey" FOREIGN KEY ("integrationId") REFERENCES "Integration"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CatalogReceipt" ADD CONSTRAINT "CatalogReceipt_integrationId_fkey" FOREIGN KEY ("integrationId") REFERENCES "Integration"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoreEvent" ADD CONSTRAINT "StoreEvent_integrationId_fkey" FOREIGN KEY ("integrationId") REFERENCES "Integration"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConversationTurn" ADD CONSTRAINT "ConversationTurn_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CartLine" ADD CONSTRAINT "CartLine_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CartMutation" ADD CONSTRAINT "CartMutation_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CheckoutSession" ADD CONSTRAINT "CheckoutSession_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatOrder" ADD CONSTRAINT "ChatOrder_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
