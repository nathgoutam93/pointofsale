-- CreateEnum
CREATE TYPE "RefundMode" AS ENUM ('CASH', 'UPI', 'BANK_TRANSFER', 'WALLET', 'REPLACEMENT');

-- AlterEnum
ALTER TYPE "PaymentMode" ADD VALUE 'CREDIT_NOTE';

-- AlterTable
ALTER TABLE "ReturnInvoice" ADD COLUMN     "otherBillsAdjusted" DECIMAL(14,2) NOT NULL DEFAULT 0,
ADD COLUMN     "refundReference" TEXT,
ADD COLUMN     "replacementUsed" DECIMAL(14,2) NOT NULL DEFAULT 0;

-- Existing returns keep their refund mode (only CASH and WALLET were ever used for refunds).
ALTER TABLE "ReturnInvoice" ALTER COLUMN "refundMode" TYPE "RefundMode" USING ("refundMode"::text::"RefundMode");

-- CreateTable
CREATE TABLE "CreditNoteAllocation" (
    "id" TEXT NOT NULL,
    "returnInvoiceId" TEXT NOT NULL,
    "invoiceId" TEXT,
    "openingBalanceId" TEXT,
    "amount" DECIMAL(14,2) NOT NULL,

    CONSTRAINT "CreditNoteAllocation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CreditNoteAllocation_returnInvoiceId_idx" ON "CreditNoteAllocation"("returnInvoiceId");

-- CreateIndex
CREATE INDEX "CreditNoteAllocation_invoiceId_idx" ON "CreditNoteAllocation"("invoiceId");

-- CreateIndex
CREATE INDEX "CreditNoteAllocation_openingBalanceId_idx" ON "CreditNoteAllocation"("openingBalanceId");

-- AddForeignKey
ALTER TABLE "CreditNoteAllocation" ADD CONSTRAINT "CreditNoteAllocation_returnInvoiceId_fkey" FOREIGN KEY ("returnInvoiceId") REFERENCES "ReturnInvoice"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CreditNoteAllocation" ADD CONSTRAINT "CreditNoteAllocation_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "SaleInvoice"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CreditNoteAllocation" ADD CONSTRAINT "CreditNoteAllocation_openingBalanceId_fkey" FOREIGN KEY ("openingBalanceId") REFERENCES "CustomerOpeningBalance"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Each allocation takes off exactly one thing: a bill or the opening balance.
ALTER TABLE "CreditNoteAllocation" ADD CONSTRAINT "CreditNoteAllocation_one_target" CHECK (("invoiceId" IS NULL) <> ("openingBalanceId" IS NULL));
