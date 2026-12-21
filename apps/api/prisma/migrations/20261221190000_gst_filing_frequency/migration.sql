-- CreateEnum
CREATE TYPE "GstFilingFrequency" AS ENUM ('MONTHLY', 'QUARTERLY');

-- AlterTable
ALTER TABLE "BusinessSettings" ADD COLUMN     "gstFilingFrequency" "GstFilingFrequency" NOT NULL DEFAULT 'MONTHLY';

