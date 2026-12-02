-- One checkout session can hold one order.
CREATE UNIQUE INDEX "ChatOrder_checkoutSessionId_key" ON "ChatOrder"("checkoutSessionId");
