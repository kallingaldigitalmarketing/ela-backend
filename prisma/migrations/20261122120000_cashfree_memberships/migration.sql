-- AlterTable
ALTER TABLE "Subscription" ADD COLUMN     "cashfreeStatus" TEXT,
ADD COLUMN     "cashfreeSubscriptionId" TEXT;

-- AlterTable
ALTER TABLE "SubscriptionCharge" ADD COLUMN     "cashfreePaymentId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "Subscription_cashfreeSubscriptionId_key" ON "Subscription"("cashfreeSubscriptionId");

-- CreateIndex
CREATE UNIQUE INDEX "SubscriptionCharge_cashfreePaymentId_key" ON "SubscriptionCharge"("cashfreePaymentId");
