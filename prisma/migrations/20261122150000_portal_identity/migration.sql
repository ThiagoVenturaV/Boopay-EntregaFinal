ALTER TABLE "Operator" ADD COLUMN "oidcIssuer" TEXT,
  ADD COLUMN "oidcSubject" TEXT,
  ADD COLUMN "platformAdmin" BOOLEAN NOT NULL DEFAULT false;
CREATE UNIQUE INDEX "Operator_oidcIssuer_oidcSubject_key" ON "Operator"("oidcIssuer", "oidcSubject");

CREATE TABLE "PortalLogin" (
  "id" TEXT PRIMARY KEY,
  "state" TEXT NOT NULL,
  "nonce" TEXT NOT NULL,
  "verifier" TEXT NOT NULL,
  "role" TEXT NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL
);
CREATE INDEX "PortalLogin_expiresAt_idx" ON "PortalLogin"("expiresAt");

CREATE TABLE "PortalSession" (
  "tokenHash" TEXT PRIMARY KEY,
  "operatorId" TEXT NOT NULL REFERENCES "Operator"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "role" TEXT NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL
);
CREATE INDEX "PortalSession_expiresAt_idx" ON "PortalSession"("expiresAt");
CREATE INDEX "PortalSession_operatorId_idx" ON "PortalSession"("operatorId");

CREATE TABLE "PortalAudit" (
  "id" TEXT PRIMARY KEY,
  "actorId" TEXT NOT NULL,
  "operatorId" TEXT NOT NULL,
  "merchantId" INTEGER NOT NULL,
  "action" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
