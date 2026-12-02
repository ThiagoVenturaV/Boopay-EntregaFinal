CREATE TABLE "CdpProfile" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "consentProfiling" BOOLEAN NOT NULL DEFAULT false,
    "consentAnalytics" BOOLEAN NOT NULL DEFAULT false,
    "consentMarketing" BOOLEAN NOT NULL DEFAULT false,
    "consentVersion" INTEGER NOT NULL DEFAULT 0,
    "consentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "erasedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CdpProfile_pkey" PRIMARY KEY ("tenantId", "id")
);

CREATE TABLE "CdpSession" (
    "tenantId" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "profileId" TEXT NOT NULL,
    "observationHash" TEXT,
    "linkedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CdpSession_pkey" PRIMARY KEY ("tenantId", "conversationId")
);

CREATE TABLE "CdpIdentifier" (
    "tenantId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "subjectHash" TEXT NOT NULL,
    "profileId" TEXT NOT NULL,
    "verifiedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "CdpIdentifier_pkey" PRIMARY KEY ("tenantId", "provider", "subjectHash")
);

CREATE TABLE "CdpProof" (
    "tokenHash" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "subjectHash" TEXT NOT NULL,
    "evidenceRefHash" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    CONSTRAINT "CdpProof_pkey" PRIMARY KEY ("tokenHash")
);

CREATE TABLE "CdpReceipt" (
    "tenantId" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "payloadHash" TEXT NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CdpReceipt_pkey" PRIMARY KEY ("tenantId", "eventId")
);

CREATE TABLE "CdpEvent" (
    "tenantId" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "profileId" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "channel" TEXT,
    "attributesJson" TEXT,
    "consentVersion" INTEGER NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "CdpEvent_pkey" PRIMARY KEY ("tenantId", "eventId")
);

CREATE TABLE "CdpAudit" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "detailsJson" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CdpAudit_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "CdpSession_tenantId_profileId_idx" ON "CdpSession"("tenantId", "profileId");
CREATE INDEX "CdpProof_expiresAt_idx" ON "CdpProof"("expiresAt");
CREATE INDEX "CdpEvent_tenantId_profileId_occurredAt_idx" ON "CdpEvent"("tenantId", "profileId", "occurredAt");
CREATE INDEX "CdpEvent_expiresAt_idx" ON "CdpEvent"("expiresAt");
CREATE INDEX "CdpAudit_tenantId_conversationId_createdAt_idx" ON "CdpAudit"("tenantId", "conversationId", "createdAt");

ALTER TABLE "CdpSession" ADD CONSTRAINT "CdpSession_tenantId_profileId_fkey"
    FOREIGN KEY ("tenantId", "profileId") REFERENCES "CdpProfile"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CdpIdentifier" ADD CONSTRAINT "CdpIdentifier_tenantId_profileId_fkey"
    FOREIGN KEY ("tenantId", "profileId") REFERENCES "CdpProfile"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CdpEvent" ADD CONSTRAINT "CdpEvent_tenantId_profileId_fkey"
    FOREIGN KEY ("tenantId", "profileId") REFERENCES "CdpProfile"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
