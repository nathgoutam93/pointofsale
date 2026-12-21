-- Bank account and UPI ID printed on bills, with a payment QR (business-wide, a branch may override).
ALTER TABLE "BusinessSettings" ADD COLUMN "bankDetails" JSONB,
ADD COLUMN "printBankDetails" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "printPaymentQr" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "Branch" ADD COLUMN "bankDetails" JSONB;
