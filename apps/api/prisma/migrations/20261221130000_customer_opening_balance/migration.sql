-- AlterTable
ALTER TABLE "CustomerReceiptAllocation" ADD COLUMN     "openingBalanceId" TEXT,
ALTER COLUMN "invoiceId" DROP NOT NULL;

-- CreateTable
CREATE TABLE "CustomerOpeningBalance" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "asOf" TIMESTAMP(3) NOT NULL,
    "paidTotal" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "note" TEXT,
    "createdBy" TEXT NOT NULL,
    "createdByName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CustomerOpeningBalance_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CustomerOpeningBalance_customerId_key" ON "CustomerOpeningBalance"("customerId");

-- CreateIndex
CREATE INDEX "CustomerReceiptAllocation_openingBalanceId_idx" ON "CustomerReceiptAllocation"("openingBalanceId");

-- AddForeignKey
ALTER TABLE "CustomerReceiptAllocation" ADD CONSTRAINT "CustomerReceiptAllocation_openingBalanceId_fkey" FOREIGN KEY ("openingBalanceId") REFERENCES "CustomerOpeningBalance"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerOpeningBalance" ADD CONSTRAINT "CustomerOpeningBalance_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Each allocation pays exactly one thing: a bill or the opening balance.
ALTER TABLE "CustomerReceiptAllocation" ADD CONSTRAINT "CustomerReceiptAllocation_one_target" CHECK (("invoiceId" IS NULL) <> ("openingBalanceId" IS NULL));
