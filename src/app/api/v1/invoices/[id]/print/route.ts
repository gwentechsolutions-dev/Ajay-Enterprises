import {markDocument} from "@/lib/testing-mode";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getSession } from "@/lib/auth";
import { requirePermission } from "@/lib/permissions";
import { readPrivateFile } from "@/lib/storage";
import {
  freezePaymentDetailsFromBankAccount,
  getPaymentDetailsSummaryParts,
  type FrozenPaymentDetails,
} from "@/lib/accounting/payment-details";
import { amountToIndianWords } from "@/lib/accounting/number-to-words";
import { INDIAN_STATES } from "@/lib/constants/geo-locations";

type InvoiceCopyOption = {
  key: "original" | "duplicate" | "triplicate";
  shortLabel: string;
  label: string;
};

function getInvoiceCopyOptions(invoiceType: string): InvoiceCopyOption[] {
  if (invoiceType === "SALES") {
    return [
      { key: "original", shortLabel: "Original", label: "ORIGINAL FOR RECIPIENT" },
      { key: "duplicate", shortLabel: "Duplicate", label: "DUPLICATE FOR TRANSPORTER" },
      { key: "triplicate", shortLabel: "Triplicate", label: "TRIPLICATE FOR SUPPLIER" },
    ];
  }
  return [
    { key: "original", shortLabel: "Original", label: "ORIGINAL FOR RECIPIENT" },
    { key: "duplicate", shortLabel: "Duplicate", label: "DUPLICATE FOR SUPPLIER" },
  ];
}

function getStateDisplay(code?: string | null): string {
  const normalized = (code || "").trim().padStart(2, "0");
  const matched = INDIAN_STATES.find((s) => s.code === normalized);
  return matched ? `${matched.name} (${normalized})` : `State Code ${normalized || "N/A"}`;
}

function extractStoragePath(urlOrPath?: string | null): string | null {
  if (!urlOrPath) return null;
  if (urlOrPath.startsWith("data:")) return null;
  if (urlOrPath.includes("path=")) {
    try {
      const parsed = new URL(urlOrPath, "http://localhost");
      const p = parsed.searchParams.get("path");
      if (p) return decodeURIComponent(p);
    } catch {
      const match = urlOrPath.match(/path=([^&]+)/);
      if (match) return decodeURIComponent(match[1]);
    }
  }
  return urlOrPath.replace(/^\/+/, "");
}

async function getAssetAsBase64(urlOrPath?: string | null): Promise<string | null> {
  if (!urlOrPath) return null;
  if (urlOrPath.startsWith("data:")) return urlOrPath;
  const storagePath = extractStoragePath(urlOrPath);
  if (!storagePath) return urlOrPath;
  try {
    const file = await readPrivateFile(storagePath);
    if (!file) return urlOrPath;
    const mime = file.mime || "image/png";
    return `data:${mime};base64,${file.buffer.toString("base64")}`;
  } catch {
    return urlOrPath;
  }
}

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await getSession();
    if (session) {
      await requirePermission(session, "billing", "view");
    }
    const { id } = await params;

    const host = req.headers.get("x-forwarded-host") || req.headers.get("host") || "ajay-enterprises-gwen-tech.vercel.app";
    const proto = req.headers.get("x-forwarded-proto") || "https";
    const origin = `${proto}://${host}`;

    const [invoice, company] = await Promise.all([
      db.invoice.findFirst({
        where: {
          OR: [{ id }, { invoiceNumber: id }],
        },
        include: {
          customer: true,
          customerSite: true,
          rentalStatement: true,
          items: true,
        },
      }),
      db.companyProfile.findFirst({
        include: {
          addresses: { where: { isDefaultBilling: true } },
          bankAccounts: { where: { isPrimary: true } },
          signatories: { where: { isActive: true }, orderBy: { isDefault: "desc" } },
        },
      }),
    ]);

    if (!invoice) {
      return NextResponse.json({ success: false, error: { message: "Invoice not found" } }, { status: 404 });
    }

    const defaultSignatory = company?.signatories[0];
    const signatoryName = defaultSignatory?.name || "Authorised Signatory";
    const signatoryDesignation = defaultSignatory?.designation || "Authorised Signatory";

    let signatureBase64: string | null = null;
    let stampBase64: string | null = null;

    if (defaultSignatory?.signatureAssetUrl) {
      signatureBase64 = await getAssetAsBase64(defaultSignatory.signatureAssetUrl);
    }
    if (defaultSignatory?.stampAssetUrl) {
      stampBase64 = await getAssetAsBase64(defaultSignatory.stampAssetUrl);
    }

    const snap=invoice.snapshotPayload as any;
    const policy=snap?.gstPolicy;
    const issuer=policy?.issuer;
    const safe=(value:string)=>String(value||"").replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;");
    const companyName=safe(issuer?.legalName||company?.legalName||company?.tradeName);
    const gstin=safe(issuer?.gstin||company?.gstin||"Unverified");
    const phone=safe(company?.primaryMobile||"");
    const email=safe(company?.officialEmail||"");
    const address=safe(issuer?.address||company?.addresses[0]?.addressLine1||"");
    const bank = company?.bankAccounts[0];
    const paymentDetails: FrozenPaymentDetails | null =
      snap?.paymentDetails || (bank ? freezePaymentDetailsFromBankAccount(bank, "PRIMARY_ACCOUNT") : null);
    const paymentSummary = getPaymentDetailsSummaryParts(paymentDetails);
    let paymentQrBase64: string | null = null;
    if (paymentDetails?.qrAssetUrl) {
      paymentQrBase64 = await getAssetAsBase64(paymentDetails.qrAssetUrl);
    }

    const itemRows = invoice.items
      .map(
        (it, idx) => `
      <tr>
        <td style="border: 1px solid #cbd5e1; padding: 6px; text-align: center;">${idx + 1}</td>
        <td style="border: 1px solid #cbd5e1; padding: 6px;">
          <strong>${it.itemDescription}</strong>
        </td>
        <td style="border: 1px solid #cbd5e1; padding: 6px; text-align: center;">${safe(it.hsnSacCode)}<br/>${it.gstRatePercent}%</td>
        <td style="border: 1px solid #cbd5e1; padding: 6px; text-align: right;">${Number(it.quantity).toFixed(2)} ${it.uom}</td>
        <td style="border: 1px solid #cbd5e1; padding: 6px; text-align: right;">₹${Number(it.unitRate).toFixed(2)}</td>
        <td style="border: 1px solid #cbd5e1; padding: 6px; text-align: right;">₹${Number(it.taxableValue).toFixed(2)}</td>
        <td style="border: 1px solid #cbd5e1; padding: 6px; text-align: right;">₹${Number(it.cgstAmount).toFixed(2)}</td>
        <td style="border: 1px solid #cbd5e1; padding: 6px; text-align: right;">₹${Number(it.sgstAmount).toFixed(2)}</td>
        <td style="border: 1px solid #cbd5e1; padding: 6px; text-align: right;">₹${Number(it.igstAmount).toFixed(2)}</td>
        <td style="border: 1px solid #cbd5e1; padding: 6px; text-align: right; font-weight: bold;">₹${Number(it.totalAmount).toFixed(2)}</td>
      </tr>
    `
      )
      .join("");

    const grandTotalFormatted = Number(invoice.grandTotal ?? 0).toLocaleString("en-IN", {
      minimumFractionDigits: 2,
    });
    // Static high-res 1200x630 CDN image for instant (<15ms) social & WhatsApp scraping
    const ogImageUrl = `${origin}/images/og/og-tax-invoice.png`;
    const slipUrl = `${origin}/slips/invoices/${invoice.id}`;

    const isNonGstBill = snap?.taxTreatment ? snap.taxTreatment==="BILL_OF_SUPPLY" : Number(invoice.totalTaxAmount)===0;
    const docTitle = isNonGstBill ? "Bill of Supply (Non-GST)" : "Tax Invoice";
    const copyOptions = getInvoiceCopyOptions(invoice.invoiceType);
    const requestedCopy = (req.nextUrl.searchParams.get("copy") || "original").toLowerCase();
    const activeCopy = copyOptions.find((c) => c.key === requestedCopy) || copyOptions[0];
    const placeOfSupplyDisplay = getStateDisplay(invoice.placeOfSupply);
    const grandTotalInWords = amountToIndianWords(invoice.grandTotal);
    const copySwitcherHtml = copyOptions
      .map(
        (c) =>
          `<a href="?copy=${c.key}" style="text-decoration:none;padding:5px 9px;border-radius:5px;font-size:11px;font-weight:600;white-space:nowrap;${
            c.key === activeCopy.key
              ? "background:#ffffff;color:#0B1E36;"
              : "background:rgba(255,255,255,0.12);color:#e2e8f0;border:1px solid rgba(255,255,255,0.2);"
          }">${c.shortLabel}</a>`
      )
      .join("");

    const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${docTitle} - ${invoice.invoiceNumber} | ${companyName}</title>

  <!-- Open Graph / WhatsApp Social Preview Metadata -->
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="${companyName} · INVENTRA ERP">
  <meta property="og:url" content="${slipUrl}">
  <meta property="og:title" content="${docTitle} • ${invoice.invoiceNumber}">
  <meta property="og:description" content="Official Tax Invoice for ${invoice.customer?.name || "Customer"}${invoice.customerSite?.siteName ? ` (${invoice.customerSite.siteName})` : ""} • Total: Rs. ${grandTotalFormatted} — ${companyName}">
  <meta property="og:image" content="${ogImageUrl}">
  <meta property="og:image:secure_url" content="${ogImageUrl}">
  <meta property="og:image:type" content="image/png">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta property="og:image:alt" content="Tax Invoice ${invoice.invoiceNumber} - ${companyName}">
  <meta property="og:locale" content="en_IN">

  <!-- WhatsApp & Social Media Crawler Signals -->
  <link rel="image_src" href="${ogImageUrl}">
  <meta name="robots" content="all, index, follow, max-image-preview:large">

  <!-- Twitter Card -->
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="Tax Invoice • ${invoice.invoiceNumber}">
  <meta name="twitter:description" content="Official Tax Invoice for ${invoice.customer?.name || "Customer"} — ${companyName}">
  <meta name="twitter:image" content="${ogImageUrl}">
  <style>
    @page { size: A4 portrait; margin: 10mm 12mm; }
    * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; font-size: 11px; color: #0f172a; margin: 0; padding: 0; }
    .header { border-bottom: 2px solid #0B1E36; padding-bottom: 10px; margin-bottom: 12px; display: flex; justify-content: space-between; }
    .badge { display: inline-block; padding: 3px 8px; border-radius: 4px; font-size: 10px; font-weight: bold; background: #e2e8f0; }
    .status-paid { background: #dcfce7; color: #15803d; }
    .status-unpaid { background: #fee2e2; color: #b91c1c; }
    .table-main { width: 100%; border-collapse: collapse; margin-top: 10px; font-size: 10px; table-layout: fixed; }
    .table-main th {
      background: #0B1E36;
      color: white;
      padding: 6px;
      text-align: left;
      border: 1px solid #0B1E36;
      vertical-align: bottom;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .table-main td {
      border: 1px solid #cbd5e1;
      padding: 6px;
      vertical-align: middle;
      word-break: break-word;
    }
    .tot-box { width: 340px; margin-left: auto; margin-top: 14px; border: 1px solid #cbd5e1; border-radius: 6px; padding: 10px; background: #f8fafc; }
    .tot-row { display: flex; justify-content: space-between; padding: 2px 0; font-size: 11px; }
    .footer { margin-top: 25px; display: flex; justify-content: space-between; padding-top: 15px; border-top: 1px solid #e2e8f0; }
    .sig-box { width: 200px; text-align: center; border-top: 1px dashed #94a3b8; padding-top: 6px; font-size: 10px; }
    @media print {
      .no-print, .no-print * { display: none !important; visibility: hidden !important; height: 0 !important; width: 0 !important; overflow: hidden !important; position: absolute !important; }
      body { padding: 0 !important; margin: 0 !important; background: transparent !important; }
      .sheet-container { box-shadow: none !important; margin: 0 !important; max-width: 100% !important; border: none !important; padding: 0 !important; }
      .table-main th {
        background: #0B1E36 !important;
        color: white !important;
        -webkit-print-color-adjust: exact !important;
        print-color-adjust: exact !important;
      }
      .table-scroll { overflow: visible !important; }
    }
    @media screen {
      body { background-color: #f1f5f9; padding-bottom: 40px; }
      .sheet-container { background: #ffffff; max-width: 210mm; min-height: 297mm; margin: 16px auto; padding: 14mm 16mm; box-shadow: 0 4px 20px rgba(0,0,0,0.08); border-radius: 6px; border: 1px solid #cbd5e1; }
    }
    .print-toolbar { position: sticky; top: 0; background: #0B1E36; color: white; padding: 10px 24px; display: flex; justify-content: space-between; align-items: center; gap: 12px; box-shadow: 0 2px 10px rgba(0,0,0,0.25); z-index: 9999; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; }
    .print-toolbar-left { display: flex; align-items: center; flex-wrap: wrap; gap: 8px 10px; min-width: 0; }
    .print-toolbar-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; flex-shrink: 0; }
    .table-scroll { width: 100%; }
    @media screen and (max-width: 768px) {
      body { overflow-x: hidden; padding-bottom: 24px; }
      .print-toolbar { flex-direction: column; align-items: stretch; padding: 10px 12px; gap: 8px; }
      .print-toolbar-actions { width: 100%; }
      .print-toolbar-actions button { flex: 1 1 auto; justify-content: center; }
      .sheet-container { margin: 0; padding: 14px 12px 24px; border: none; border-radius: 0; box-shadow: none; min-height: auto; overflow-x: hidden; }
      .header { flex-direction: column; gap: 10px; }
      .header > div:last-child { text-align: left !important; }
      .inv-parties-box { flex-direction: column; gap: 10px; }
      .inv-parties-box > div { width: 100% !important; border-left: none !important; padding-left: 0 !important; border-top: 1px solid #e2e8f0; padding-top: 8px; }
      .inv-parties-box > div:first-child { border-top: none; padding-top: 0; }
      .table-scroll { overflow-x: auto; -webkit-overflow-scrolling: touch; }
      .table-scroll > .table-main { min-width: 680px; }
      .tot-box { width: 100%; }
      .footer { flex-direction: column; gap: 14px; }
      .footer > div, .sig-box { width: 100% !important; text-align: left !important; }
      .sig-box > div { justify-content: flex-start !important; }
    }
  </style>
</head>
<body>
${!issuer?"<strong>Legacy copy · verify supplier details before tax use</strong>":""}
${policy?.eInvoiceReview&&!invoice.irn?"<strong>Pending IRN review · do not issue as a final e-invoice</strong>":""}
<p style="margin:0;padding:4px 12px;font-size:10px;background:#f8fafc;border-bottom:1px solid #e2e8f0;">Reverse charge: ${policy?.reverseCharge?"Yes":policy?"No":"Verify"}</p>

  <!-- Screen Top Bar with Print Controls (Completely Hidden on Print / PDF export) -->
  <div class="no-print print-toolbar">
    <div class="print-toolbar-left">
      <span style="font-weight: 700; font-size: 14px; letter-spacing: -0.2px;">${isNonGstBill ? "Bill of Supply (Non-GST)" : "Tax Invoice"}</span>
      <span style="font-family: monospace; font-size: 12.5px; color: #cbd5e1; white-space: nowrap;">${invoice.invoiceNumber}</span>
      <span class="badge ${invoice.paymentStatus === "PAID" ? "status-paid" : "status-unpaid"}" style="font-size: 10px; white-space: nowrap;">${invoice.paymentStatus}</span>
    </div>
    <div class="print-toolbar-actions">
      <div style="display:inline-flex;align-items:center;gap:4px;flex-wrap:wrap;">
        ${copySwitcherHtml}
      </div>
      <button onclick="window.print()" style="background: #F26522; color: #ffffff; border: none; padding: 7px 14px; border-radius: 6px; font-weight: 600; font-size: 12.5px; cursor: pointer; display: inline-flex; align-items: center; gap: 6px; box-shadow: 0 1px 3px rgba(0,0,0,0.2); white-space: nowrap;">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 6 2 18 2 18 9"></polyline><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"></path><rect x="6" y="14" width="12" height="8"></rect></svg>
        Print / Save PDF
      </button>
      <button onclick="window.close()" style="background: rgba(255,255,255,0.1); color: #cbd5e1; border: 1px solid rgba(255,255,255,0.2); padding: 7px 12px; border-radius: 6px; font-size: 12.5px; cursor: pointer; white-space: nowrap;">
        Close
      </button>
    </div>
  </div>

  <div class="sheet-container">

  <div class="header">
    <div>
      <h1 style="margin: 0; font-size: 20px; color: #0B1E36; font-weight: 800;">${companyName}</h1>
      <p style="margin: 2px 0; font-size: 11px; color: #64748b;">Construction Centering Material Rental & Formwork Equipment</p>
      <p style="margin: 2px 0;">${address}</p>
      <p style="margin: 2px 0;"><strong>GSTIN:</strong> ${gstin} | <strong>State:</strong> ${safe(issuer?.state||company?.gstState)} (${safe(issuer?.code||company?.gstStateCode)})</p>
      <p style="margin: 2px 0;"><strong>Phone:</strong> ${phone} | <strong>Email:</strong> ${email}</p>
    </div>
    <div style="text-align: right;">
      <div style="display:inline-block;border:1px solid #0B1E36;color:#0B1E36;font-size:8.5px;font-weight:700;letter-spacing:0.4px;padding:2px 8px;border-radius:3px;margin-bottom:5px;text-transform:uppercase;">
        ${safe(activeCopy.label)}
      </div>
      <h2 style="margin: 0; font-size: 16px; color: ${isNonGstBill ? "#0B1E36" : "#F26522"}; text-transform: uppercase;">
        ${isNonGstBill ? "BILL OF SUPPLY" : "TAX INVOICE"}
      </h2>
      <p style="margin: 2px 0; font-size: 13px; font-weight: bold;">${invoice.invoiceNumber}</p>
      <p style="margin: 2px 0;"><strong>Date:</strong> ${new Date(invoice.invoiceDate).toLocaleDateString("en-IN")}</p>
      <p style="margin: 2px 0;"><strong>Due Date:</strong> ${new Date(invoice.dueDate).toLocaleDateString("en-IN")}</p>
      <p style="margin: 2px 0;"><strong>Type:</strong> ${invoice.invoiceType}${isNonGstBill ? " (Non-GST)" : ""}</p>
      <span class="badge ${invoice.paymentStatus === "PAID" ? "status-paid" : "status-unpaid"}">${invoice.paymentStatus}</span>
    </div>
  </div>

  <div class="inv-parties-box" style="display: flex; justify-content: space-between; border: 1px solid #cbd5e1; border-radius: 6px; padding: 10px; margin-bottom: 12px; background: #fdfdfd;">
    <div style="width: 48%;">
      <h3 style="margin: 0 0 4px 0; font-size: 11px; color: #64748b; text-transform: uppercase;">Billed To:</h3>
      <p style="margin: 0; font-size: 13px; font-weight: bold;">${safe(policy?.recipientName||invoice.customer.name)}</p>
      <p style="margin: 2px 0;"><strong>Code:</strong> ${invoice.customer.customerCode}</p>
      <p style="margin: 2px 0;">${safe(policy?.recipientAddress||invoice.customer.billingAddress)}, ${invoice.customer.state || ""}</p>
      <p style="margin: 2px 0;"><strong>GSTIN:</strong> ${invoice.customerGstin || "Unregistered"}</p>
      <p style="margin: 2px 0;"><strong>PAN:</strong> ${invoice.customerPan || "N/A"}</p>
    </div>
    <div style="width: 48%; border-left: 1px solid #e2e8f0; padding-left: 12px;">
      <h3 style="margin: 0 0 4px 0; font-size: 11px; color: #64748b; text-transform: uppercase;">Delivery Site / Destination:</h3>
      <p style="margin: 0; font-weight: bold;">${invoice.customerSite?.siteName || "Consolidated / Multi-Site"}</p>
      <p style="margin: 2px 0;">${invoice.customerSite?.fullAddress || ""}</p>
      <p style="margin: 2px 0;"><strong>Place of Supply:</strong> ${safe(placeOfSupplyDisplay)} (${invoice.isInterState ? "Inter-State" : "Intra-State"})</p>
      ${invoice.rentalStatement ? `<p style="margin: 2px 0; color: #0284c7;"><strong>Statement Ref:</strong> ${invoice.rentalStatement.statementNumber}</p>` : ""}
    </div>
  </div>

  <div class="table-scroll">
  <table class="table-main">
    <thead>
      <tr>
        <th style="width: 4%;">#</th>
        <th style="width: 32%;">Item Description</th>
        <th style="width: 8%; text-align: center;">HSN/SAC</th>
        <th style="width: 10%; text-align: right;">Qty</th>
        <th style="width: 9%; text-align: right;">Rate</th>
        <th style="width: 11%; text-align: right;">Taxable Value</th>
        <th style="width: 8%; text-align: right;">CGST</th>
        <th style="width: 8%; text-align: right;">SGST</th>
        <th style="width: 8%; text-align: right;">IGST</th>
        <th style="width: 12%; text-align: right;">Total</th>
      </tr>
    </thead>
    <tbody>
      ${itemRows}
    </tbody>
  </table>
  </div>

  <div class="tot-box">
    <div class="tot-row"><span>Taxable Subtotal:</span><span>₹${Number(invoice.taxableAmount).toFixed(2)}</span></div>
    ${Number(invoice.cgstAmount) > 0 ? `<div class="tot-row"><span>CGST:</span><span>₹${Number(invoice.cgstAmount).toFixed(2)}</span></div>` : ""}
    ${Number(invoice.sgstAmount) > 0 ? `<div class="tot-row"><span>SGST:</span><span>₹${Number(invoice.sgstAmount).toFixed(2)}</span></div>` : ""}
    ${Number(invoice.igstAmount) > 0 ? `<div class="tot-row"><span>IGST:</span><span>₹${Number(invoice.igstAmount).toFixed(2)}</span></div>` : ""}
    ${isNonGstBill ? `<div class="tot-row" style="color: #64748b;"><span>GST / Tax:</span><span>₹0.00 (Non-GST / Exempt)</span></div>` : `<div class="tot-row"><span>Total Tax:</span><span>₹${Number(invoice.totalTaxAmount).toFixed(2)}</span></div>`}
    ${!Number(invoice.roundOff) === false ? `<div class="tot-row" style="color: #64748b;"><span>Round Off:</span><span>₹${Number(invoice.roundOff).toFixed(2)}</span></div>` : ""}
    <div class="tot-row" style="border-top: 2px solid #0B1E36; margin-top: 6px; padding-top: 4px; font-weight: bold; font-size: 13px; color: #0B1E36;">
      <span>Grand Total:</span><span>₹${Number(invoice.grandTotal).toFixed(2)}</span>
    </div>
    <div class="tot-row" style="color: #059669;"><span>Amount Paid:</span><span>₹${Number(invoice.paidAmount).toFixed(2)}</span></div>
    <div class="tot-row" style="font-weight: bold; color: #dc2626;"><span>Balance Outstanding:</span><span>₹${Number(invoice.outstandingAmount).toFixed(2)}</span></div>
  </div>

  <div style="margin-top: 10px; border: 1px solid #cbd5e1; border-radius: 4px; padding: 7px 10px; font-size: 10px; background: #f8fafc;">
    <strong style="color: #0B1E36;">Total Amount in Words:</strong>
    <span style="color: #1e293b; font-weight: 600;">${safe(grandTotalInWords)}</span>
  </div>

  <div style="margin-top: 16px; border: 1px dashed #cbd5e1; border-radius: 4px; padding: 10px; font-size: 10px; background: #fdfdfd; display: flex; justify-content: space-between; align-items: center; gap: 12px;">
    <div style="flex: 1;">
      <strong>Payment Collection Details:</strong>
      ${paymentSummary.hasBank ? `<div style="margin-top: 3px;">${safe(paymentSummary.bankLine)}</div>` : ""}
      ${paymentSummary.hasUpi ? `<div style="margin-top: 3px; color: #0B1E36; font-weight: 600;">${safe(paymentSummary.upiLine)}</div>` : ""}
      ${!paymentSummary.hasBank && !paymentSummary.hasUpi ? `<div style="margin-top: 3px; color: #64748b;">Not configured</div>` : ""}
    </div>
    ${paymentQrBase64 ? `<div style="text-align: center;"><img src="${paymentQrBase64}" alt="Payment QR" style="max-height: 76px; max-width: 76px; object-fit: contain; border: 1px solid #e2e8f0; border-radius: 4px; padding: 2px; background: #fff;" /><div style="font-size: 8px; color: #64748b; margin-top: 2px;">Scan to Pay</div></div>` : ""}
  </div>

  <div class="footer">
    <div style="width: 60%; font-size: 9px; color: #64748b;">
      <strong>Terms & Conditions:</strong><br/>
      1. Payment is due within the agreed payment terms.<br/>
      2. Rental charges continue until equipment is physically received back at our warehouse.<br/>
      3. This is a computer-generated ${isNonGstBill ? "bill of supply (non-taxable / exempt supply)" : "tax invoice"}.
    </div>
    <div class="sig-box" style="width: 240px; text-align: right; position: relative;">
      <div style="font-weight: bold; font-size: 10px; color: #0B1E36;">For ${companyName}</div>
      <div style="min-height: 50px; display: flex; align-items: center; justify-content: flex-end; gap: 6px; margin: 4px 0;">
        ${stampBase64 ? `<img src="${stampBase64}" alt="Company Seal" style="max-height: 54px; max-width: 80px; object-fit: contain; opacity: 0.9;" />` : ""}
        ${signatureBase64 ? `<img src="${signatureBase64}" alt="Authorised Signature" style="max-height: 42px; max-width: 120px; object-fit: contain;" />` : '<div style="height: 42px;"></div>'}
      </div>
      <div style="font-weight: bold; font-size: 10px; color: #0B1E36;">${signatoryName}</div>
      <div style="font-size: 9px; color: #64748b;">${signatoryDesignation}</div>
    </div>
  </div>

  </div> <!-- Close sheet-container -->
</body>
</html>`;

    return new NextResponse(await markDocument(html,policy?.testing===true), {
      status: 200,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "X-Robots-Tag": "all, index, follow, max-image-preview:large",
        "Cache-Control": "public, max-age=60, stale-while-revalidate=300",
      },
    });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: { message: error.message } }, { status: 500 });
  }
}
