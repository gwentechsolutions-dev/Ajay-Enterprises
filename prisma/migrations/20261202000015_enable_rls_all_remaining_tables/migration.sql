-- ==============================================================================
-- Enable Row Level Security (RLS) on all remaining public tables (Zero-Trust)
-- Covers Phase 5, Phase 6, Direct Site Transfer, Phase 8, Demo Data, and
-- Prisma's internal _prisma_migrations table.
-- No client-facing (anon/authenticated) policies are granted; all application
-- access runs server-side via Prisma (postgres role with BYPASSRLS).
-- ==============================================================================

-- Phase 5: Invoicing, GST, Tax & Accounting ERP
ALTER TABLE "AccountingPeriod" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "BankTransaction" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ChartOfAccount" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "CreditDebitNote" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "CreditDebitNoteItem" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "EWayBillOperation" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "FinancialYearClosing" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "HsnSacMaster" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Invoice" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "InvoiceItem" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "JournalEntry" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "JournalEntryLine" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PaymentAllocation" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PaymentReceipt" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PurchaseBill" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PurchaseBillItem" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SupplierPayment" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SupplierPaymentAllocation" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "TaxRateMaster" ENABLE ROW LEVEL SECURITY;

-- Phase 6: Fleet, Labour & Maintenance ERP
ALTER TABLE "Driver" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "DriverVehicleAssignment" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "LabourAdvance" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "LabourAttendance" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "LabourPayment" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "LabourWageSettlement" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "LabourWorker" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "MaterialRepairJob" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "MaterialRepairLog" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Vehicle" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "VehicleExpense" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "VehicleFuelLog" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "VehicleMaintenanceRecord" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "VehicleTrip" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "VehicleTripDeliveryNote" ENABLE ROW LEVEL SECURITY;

-- Direct Site Transfers
ALTER TABLE "DirectSiteTransferItem" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "DirectSiteTransferNote" ENABLE ROW LEVEL SECURITY;

-- Phase 8: Cutover, Opening Balances, Pilot & Training
ALTER TABLE "CutoverMilestone" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "OpeningBalanceBatch" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "OpeningBalanceItem" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "OpeningStockBatch" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "OpeningStockItem" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PilotProgram" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "StaffTrainingModule" ENABLE ROW LEVEL SECURITY;

-- Demo Data Management
ALTER TABLE "DemoDataRecord" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "DemoDataRun" ENABLE ROW LEVEL SECURITY;

-- Prisma Migration History
ALTER TABLE "_prisma_migrations" ENABLE ROW LEVEL SECURITY;
