-- AlterTable
ALTER TABLE "Operator" ADD COLUMN "email" TEXT;
ALTER TABLE "Operator" ADD COLUMN "passwordHash" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "Operator_email_key" ON "Operator"("email");
