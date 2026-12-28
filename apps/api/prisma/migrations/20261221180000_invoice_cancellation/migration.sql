-- Cancelling paid bills (where the money went), an optional day limit, and GSTR-1 marked as filed.
-- AlterEnum
ALTER TYPE "WalletTxnType" ADD VALUE 'REFUND_CANCEL';

-- AlterTable
ALTER TABLE "BusinessSettings" ADD COLUMN     "cancelWithinDays" INTEGER;

-- AlterTable
ALTER TABLE "SaleInvoice" ADD COLUMN     "cancelRefundAmount" DECIMAL(14,2) NOT NULL DEFAULT 0,
ADD COLUMN     "cancelRefundMode" "RefundMode",
ADD COLUMN     "cancelRefundReference" TEXT,
ADD COLUMN     "cancelRegisterSessionId" TEXT,
ADD COLUMN     "cancelWalletRestored" DECIMAL(14,2) NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "GstFiling" (
    "id" TEXT NOT NULL,
    "gstin" TEXT NOT NULL,
    "returnType" TEXT NOT NULL,
    "period" TEXT NOT NULL,
    "filedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "filedBy" TEXT NOT NULL,
    "filedByName" TEXT NOT NULL,

    CONSTRAINT "GstFiling_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "GstFiling_gstin_returnType_period_key" ON "GstFiling"("gstin", "returnType", "period");

-- CreateIndex
CREATE INDEX "SaleInvoice_cancelRegisterSessionId_idx" ON "SaleInvoice"("cancelRegisterSessionId");

-- AddForeignKey
ALTER TABLE "SaleInvoice" ADD CONSTRAINT "SaleInvoice_cancelRegisterSessionId_fkey" FOREIGN KEY ("cancelRegisterSessionId") REFERENCES "RegisterSession"("id") ON DELETE SET NULL ON UPDATE CASCADE;

