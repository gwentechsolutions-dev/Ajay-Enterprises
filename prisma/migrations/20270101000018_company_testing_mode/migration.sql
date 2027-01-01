BEGIN;
ALTER TABLE "CompanyProfile" ADD COLUMN "testingMode" BOOLEAN NOT NULL DEFAULT TRUE,
 ADD COLUMN "testingRules" JSONB;

-- Capture only unambiguous classifications from the pre-handover sample invoices.
-- These defaults are isolated from both live rules and the original documents.
WITH defaults AS (
 SELECT it."itemType" category, min(it."hsnSacCode") code, min(it."gstRatePercent") rate
 FROM "InvoiceItem" it JOIN "Invoice" inv ON inv.id=it."invoiceId"
 WHERE inv.status IN ('POSTED','ISSUED','PAID','PARTIALLY_PAID')
 GROUP BY it."itemType"
 HAVING count(distinct (it."hsnSacCode",it."gstRatePercent"))=1
 AND min(it."gstRatePercent")>0 AND min(it."gstRatePercent")<100
 AND min(it."hsnSacCode") ~ '^[0-9]{4}([0-9]{2}){0,2}$'
)
UPDATE "CompanyProfile" SET "testingRules"=(
 SELECT jsonb_agg(jsonb_build_object('category',category,'code',code,'rate',rate::text,
 'treatment','TAXABLE','description','Testing only · historical demo invoice','basis','RECIPIENT',
 'credit','REVIEW','effective','2000-01-01') ORDER BY category) FROM defaults
) WHERE "testingMode" AND (SELECT count(*) FROM "CompanyProfile")=1;
COMMIT;
