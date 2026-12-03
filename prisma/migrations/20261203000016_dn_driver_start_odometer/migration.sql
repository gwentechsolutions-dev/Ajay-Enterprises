-- AlterTable DeliveryNote: Add driver trip start odometer fields
ALTER TABLE "DeliveryNote"
ADD COLUMN IF NOT EXISTS "startOdometer" DECIMAL(10,2),
ADD COLUMN IF NOT EXISTS "startOdometerPhotoUrl" TEXT,
ADD COLUMN IF NOT EXISTS "tripStartedAt" TIMESTAMP(3);
