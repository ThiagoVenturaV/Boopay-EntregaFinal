CREATE TYPE "StorefrontPaymentMode" AS ENUM ('bank_transfer', 'store_payment', 'vtex_manual');
ALTER TABLE "StorefrontDeliveryReview" ADD COLUMN "paymentMode" "StorefrontPaymentMode";
