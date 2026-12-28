-- AlterTable
ALTER TABLE "Customer" ADD COLUMN     "source" TEXT NOT NULL DEFAULT 'signup';

-- CreateTable
CREATE TABLE "CustomerActivity" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "direction" TEXT,
    "channel" TEXT,
    "outcome" TEXT,
    "minutes" INTEGER,
    "body" TEXT,
    "at" TIMESTAMP(3) NOT NULL,
    "followUpOn" DATE,
    "followUpDoneAt" TIMESTAMP(3),
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CustomerActivity_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiTraining" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "question" TEXT,
    "body" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AiTraining_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CustomerActivity_followUpOn_idx" ON "CustomerActivity"("followUpOn");

-- CreateIndex
CREATE UNIQUE INDEX "CustomerActivity_customerId_kind_at_key" ON "CustomerActivity"("customerId", "kind", "at");

-- CreateIndex
CREATE INDEX "AiTraining_kind_idx" ON "AiTraining"("kind");

-- AddForeignKey
ALTER TABLE "CustomerActivity" ADD CONSTRAINT "CustomerActivity_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE CASCADE ON UPDATE CASCADE;

