# AJAY ENTERPRISES GST working papers

## Testing and handover

Migrations 20270101000017 and 20270101000018 add working papers and Testing Mode. New test invoices use test-only rules under GST settings. Initial test defaults come from unambiguous categories on existing demo invoices. Review them before testing. Missing categories require a new test rule. Use the spreadsheet template to test reconciliation without a GSTIN. Never enter real filing evidence in the test environment.

Only the owner can activate Live Mode. The separate handover reset must be completed first. It clears test working papers, including test rules. Historical test defaults remain isolated and are ignored after the reset. Keep normal operations paused until activation. Confirm private document storage is available.

1. Complete Company Profile using the certificate name, GSTIN, PAN, registration date, state and registered or default billing address. Check the supplier registration against the actual certificate.
2. Under Accounting → GST Reports → GST settings, an accounting approver records the filing cycle and the CA’s e-invoice assessment. The assessment is manual. INVENTRA does not generate an IRN.
3. Enter effective classifications, rates and place-of-supply rules approved by the CA for every category used. One rule applies per category on a given date. Separate invoices where tax treatments or places of supply differ. Review old invoices without issuer snapshots separately.
4. In a rehearsal environment check a taxable local invoice, an interstate invoice and a purchase against the CA’s expected figures in staging. Check the document series and proof upload before enabling real billing.

5. After CA review, use Company Settings → Prepare for Live Mode. Activation requires a verified regular registration, filing preferences, completed e-invoice assessment and an effective rental rule. Activation is one-way. It does not execute the reset.

## Each return period

- Select the reporting month or quarter. Review invoice warnings, cancelled documents, adjustments and the tax split. Set due dates in Filing history. Reminders appear in Overview.
- In Reconciliation, import a complete single month of GSTR-2B B2B JSON or use the supplied spreadsheet template for 2B or IMS. Use one invoice per row, preserve leading zeros and enter dates as YYYY-MM-DD. The latest import for each source and month drives comparisons. Earlier versions remain in the register.
- Compare differences by GSTIN and invoice number. Check dates, tax heads, credits, duplicates, missing documents and timing differences. Review notes, imports and other sections separately. Matching never posts a journal or claims credit.
- In ITC register, confirm opening credit or review the preceding recorded GSTR-3B closing balance. Reversals and reclaims affect the estimate. Other adjustment rows are review items for the CA.
- Download the internal workbook from Overview. The regular B2B draft uses offline worksheet columns. The workbook requires review and transfer to the latest GST utility. It is not a validated portal upload. Check rate groupings, cess, reverse charge, exempt supplies, notes, advances, amendments, HSN totals and document series.
- After manual filing, save the ARN, payment reference and combined acknowledgement and challan PDF. Enter confirmed closing credits for GSTR-3B. List only invoice numbers verified by the CA for the return. Records are append-only.

## Customer copies

Open the customer profile → GST statement or select Customer statements. Check the selected recipient and period. For a single month with one recipient GSTIN, an authorised customer GSTR-2B B2B JSON can be compared locally. The comparison filters to the company GSTIN and is cleared when leaving the view. Print or export the individual statement. Verify the recipient before sharing on WhatsApp. Never send the internal CA workbook to a customer.
