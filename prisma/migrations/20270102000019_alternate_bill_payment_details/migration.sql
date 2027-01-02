BEGIN;

ALTER TABLE "BankAccount"
  ADD COLUMN IF NOT EXISTS "label" TEXT,
  ADD COLUMN IF NOT EXISTS "paymentMode" TEXT NOT NULL DEFAULT 'BANK_AND_UPI',
  ADD COLUMN IF NOT EXISTS "upiMobile" TEXT,
  ALTER COLUMN "bankName" DROP NOT NULL,
  ALTER COLUMN "accountHolderName" DROP NOT NULL,
  ALTER COLUMN "accountNumber" DROP NOT NULL,
  ALTER COLUMN "ifscCode" DROP NOT NULL;

ALTER TABLE "Invoice"
  ADD COLUMN IF NOT EXISTS "paymentBankAccountId" UUID;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'Invoice_paymentBankAccountId_fkey'
  ) THEN
    ALTER TABLE "Invoice"
      ADD CONSTRAINT "Invoice_paymentBankAccountId_fkey"
      FOREIGN KEY ("paymentBankAccountId")
      REFERENCES "BankAccount"("id")
      ON DELETE SET NULL
      ON UPDATE CASCADE;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "Invoice_paymentBankAccountId_idx"
  ON "Invoice"("paymentBankAccountId");

CREATE INDEX IF NOT EXISTS "Invoice_journalEntryId_idx"
  ON "Invoice"("journalEntryId");

COMMIT;
