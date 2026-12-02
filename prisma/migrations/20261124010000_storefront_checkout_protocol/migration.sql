CREATE TYPE "StorefrontCheckoutProtocol" AS ENUM ('acp', 'ucp');
ALTER TABLE "StorefrontQuote" ADD COLUMN "checkoutProtocol" "StorefrontCheckoutProtocol";
