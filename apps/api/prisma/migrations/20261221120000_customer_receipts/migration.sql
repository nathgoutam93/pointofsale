-- CreateEnum
CREATE TYPE "CustomerReceiptMode" AS ENUM ('CASH', 'CARD', 'UPI', 'BANK_TRANSFER', 'CHEQUE');

-- CreateTable
CREATE TABLE "CustomerReceipt" (
    "id" TEXT NOT NULL,
    "receiptNo" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "mode" "CustomerReceiptMode" NOT NULL,
    "reference" TEXT,
    "note" TEXT,
    "advance" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "registerSessionId" TEXT,
    "createdBy" TEXT NOT NULL,
    "createdByName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "cancelledAt" TIMESTAMP(3),
    "cancelledBy" TEXT,
    "cancelledByName" TEXT,
    "cancelReason" TEXT,

    CONSTRAINT "CustomerReceipt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CustomerReceiptAllocation" (
    "id" TEXT NOT NULL,
    "receiptId" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,

    CONSTRAINT "CustomerReceiptAllocation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CustomerReceipt_receiptNo_key" ON "CustomerReceipt"("receiptNo");

-- CreateIndex
CREATE INDEX "CustomerReceipt_customerId_createdAt_idx" ON "CustomerReceipt"("customerId", "createdAt");

-- CreateIndex
CREATE INDEX "CustomerReceipt_registerSessionId_idx" ON "CustomerReceipt"("registerSessionId");

-- CreateIndex
CREATE INDEX "CustomerReceiptAllocation_receiptId_idx" ON "CustomerReceiptAllocation"("receiptId");

-- CreateIndex
CREATE INDEX "CustomerReceiptAllocation_invoiceId_idx" ON "CustomerReceiptAllocation"("invoiceId");

-- AddForeignKey
ALTER TABLE "CustomerReceipt" ADD CONSTRAINT "CustomerReceipt_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerReceipt" ADD CONSTRAINT "CustomerReceipt_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerReceipt" ADD CONSTRAINT "CustomerReceipt_registerSessionId_fkey" FOREIGN KEY ("registerSessionId") REFERENCES "RegisterSession"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerReceiptAllocation" ADD CONSTRAINT "CustomerReceiptAllocation_receiptId_fkey" FOREIGN KEY ("receiptId") REFERENCES "CustomerReceipt"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerReceiptAllocation" ADD CONSTRAINT "CustomerReceiptAllocation_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "SaleInvoice"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

