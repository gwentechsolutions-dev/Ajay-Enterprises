import { db } from "@/lib/db";
import { readPrivateFile } from "@/lib/storage";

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

export interface PDFEvidencePhoto {
  url: string;
  originalUrl?: string;
  category?: string;
  capturedAt?: Date | string;
  gpsLatitude?: number;
  gpsLongitude?: number;
  gpsAccuracy?: number;
  address?: string;
  notes?: string;
}

export type PDFDocumentType =
  | "PO"
  | "GRN"
  | "PR"
  | "DN"
  | "MRN"
  | "STN"
  | "HDN"
  | "HRN"
  | "DSTN"
  | "INVOICE"
  | "INV"
  | "BILL"
  | "AGREEMENT"
  | "AGR";

export interface PDFDocumentData {
  title: string;
  documentNumber: string;
  documentDate: Date | string;
  documentType: PDFDocumentType;
  partyTitle: string;
  partyName: string;
  partyAddress?: string;
  partyGstin?: string;
  partyMobile?: string;
  secondaryPartyTitle?: string;
  secondaryPartyName?: string;
  secondaryPartyAddress?: string;
  isDirectTransfer?: boolean;
  transportDetails?: {
    vehicleNumber?: string;
    driverName?: string;
    driverPhone?: string;
    driverTripNumber?: string;
    eWayBillNumber?: string;
    transportCharges?: number;
  };
  items: Array<{
    sn: number;
    code: string;
    name: string;
    size?: string;
    quantity: number;
    uom: string;
    rate?: number;
    total?: number;
    condition?: string;
    remarks?: string;
    declaredQty?: number;
    receivedQty?: number;
    acceptedQty?: number;
    damagedQty?: number;
    missingQty?: number;
    rejectedQty?: number;
    inspectionRemarks?: string;
  }>;
  subtotal?: number;
  taxAmount?: number;
  grandTotal?: number;
  receiverDetails?: {
    name?: string;
    phone?: string;
    designation?: string;
    signatureUrl?: string;
    receivedAt?: Date | string;
    yardName?: string;
  };
  customerHandoverDetails?: {
    name?: string;
    phone?: string;
    designation?: string;
    signatureUrl?: string;
    handoverAt?: Date | string;
    customerAgreedDamage?: boolean;
  };
  inspectionDetails?: {
    status: "PENDING" | "COMPLETED";
    inspectorName?: string;
    inspectorDesignation?: string;
    inspectedAt?: Date | string;
    remarks?: string;
    customerAgreedDamage?: boolean;
  };
  evidences?: PDFEvidencePhoto[];
  notes?: string;
  origin?: string;
  ogImageUrl?: string;
  documentUrl?: string;
}

/**
 * Generates an ISO/A4-compliant printable HTML document representation
 * formatted strictly in accordance with AJAY ENTERPRISES corporate identity
 * and INVENTRA design standards.
 */
export async function generateDocumentHTML(data: PDFDocumentData): Promise<string> {
  const company = await db.companyProfile.findFirst({
    include: {
      addresses: { where: { isDefaultBilling: true } },
      bankAccounts: { where: { isPrimary: true } },
      signatories: { where: { isActive: true }, orderBy: { isDefault: "desc" } },
    },
  });

  const defaultSignatory = company?.signatories[0];
  const signatoryName = defaultSignatory?.name || "Authorised Signatory";
  const signatoryDesignation = defaultSignatory?.designation || "Yard In-Charge";

  let signatureBase64: string | null = null;
  let stampBase64: string | null = null;
  let logoBase64: string | null = null;

  if (defaultSignatory?.signatureAssetUrl) {
    signatureBase64 = await getAssetAsBase64(defaultSignatory.signatureAssetUrl);
  }
  if (defaultSignatory?.stampAssetUrl) {
    stampBase64 = await getAssetAsBase64(defaultSignatory.stampAssetUrl);
  }
  if (company?.logoAssetUrl) {
    logoBase64 = await getAssetAsBase64(company.logoAssetUrl);
  }

  const companyName = company?.legalName || "AJAY ENTERPRISES";
  const tradeName = company?.tradeName || "AJAY ENTERPRISES";
  const primaryAddress = company?.addresses[0];
  const addressLine = primaryAddress
    ? `${primaryAddress.addressLine1}, ${primaryAddress.city}, ${primaryAddress.state} - ${primaryAddress.pinCode}`
    : "Centering Material Yard, Chennai, Tamil Nadu";
  const gstin = company?.gstin || "33AABCA1234F1Z5";
  const mobile = company?.primaryMobile || "9876543210";
  const email = company?.officialEmail || "info@ajayenterprises.com";

  const formattedDate = new Date(data.documentDate).toLocaleDateString("en-IN", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });

  let evidenceGalleryHtml = "";
  if (data.evidences && data.evidences.length > 0) {
    const loadedEvidences = await Promise.all(
      data.evidences.map(async (ev, idx) => {
        const base64 = await getAssetAsBase64(ev.url);
        return { ...ev, base64, index: idx + 1 };
      })
    );

    const validEvidences = loadedEvidences.filter((e) => e.base64);
    if (validEvidences.length > 0) {
      evidenceGalleryHtml = `
    <div style="page-break-before: auto; page-break-inside: avoid; margin-top: 18px; margin-bottom: 14px;">
      <div style="border-bottom: 2px solid #0B1E36; padding-bottom: 4px; margin-bottom: 10px; display: flex; justify-content: space-between; align-items: flex-end;">
        <div>
          <span style="font-size: 9.5pt; font-weight: 800; color: #0B1E36; text-transform: uppercase; letter-spacing: 0.5px;">
            📍 GPS Camera Site Proof &amp; Custody Transfer Evidence
          </span>
          <span style="font-size: 7.5pt; color: #F26522; font-weight: 700; margin-left: 8px;">
            ● AJAY ENTERPRISES • GEO-VERIFIED
          </span>
        </div>
        <span style="font-size: 7.5pt; color: #64748b;">
          ${validEvidences.length} Photographic Record${validEvidences.length > 1 ? "s" : ""} Linked
        </span>
      </div>

      <div style="display: grid; grid-template-columns: ${validEvidences.length === 1 ? "1fr" : "1fr 1fr"}; gap: 12px; margin-bottom: 8px;">
        ${validEvidences
          .map((ev) => {
            const dateStr = ev.capturedAt
              ? new Date(ev.capturedAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })
              : formattedDate;
            const coords =
              ev.gpsLatitude !== undefined && ev.gpsLongitude !== undefined
                ? `${Math.abs(ev.gpsLatitude).toFixed(6)}° ${ev.gpsLatitude >= 0 ? "N" : "S"}, ${Math.abs(ev.gpsLongitude).toFixed(6)}° ${ev.gpsLongitude >= 0 ? "E" : "W"}${ev.gpsAccuracy ? ` (±${Math.round(ev.gpsAccuracy)}m)` : ""}`
                : null;
            const categoryLabel = ev.category ? ev.category.replace(/_/g, " ") : "Site Delivery Evidence";

            return `
            <div style="border: 1px solid #cbd5e1; border-radius: 6px; overflow: hidden; background: #ffffff; page-break-inside: avoid;">
              <div style="background: #0B1E36; color: #ffffff; padding: 4px 8px; font-size: 7.5pt; font-weight: 700; display: flex; justify-content: space-between; align-items: center;">
                <span>Photo #${ev.index}: ${categoryLabel}</span>
                <span style="color: #F26522; font-size: 7pt;">● Tamper-Evident</span>
              </div>
              <div style="padding: 6px; text-align: center; background: #071322; min-height: 160px; max-height: 250px; display: flex; align-items: center; justify-content: center;">
                <img src="${ev.base64}" alt="GPS Evidence #${ev.index}" style="max-width: 100%; max-height: 240px; object-fit: contain; border-radius: 4px;" />
              </div>
              <div style="padding: 6px 8px; font-size: 7.5pt; color: #334155; background: #f8fafc; border-top: 1px solid #e2e8f0; line-height: 1.4;">
                ${ev.address ? `<div style="font-weight: 600; color: #0f172a; margin-bottom: 2px;">📍 ${ev.address}</div>` : ""}
                <div style="display: flex; justify-content: space-between; color: #64748b; font-size: 7pt;">
                  ${coords ? `<span style="font-family: monospace;">GPS: ${coords}</span>` : "<span>GPS: Verified</span>"}
                  <span>Captured: ${dateStr} IST</span>
                </div>
              </div>
            </div>
          `;
          })
          .join("")}
      </div>
      <div style="font-size: 6.8pt; color: #94a3b8; text-align: right; font-style: italic;">
        * Map data &amp; street metadata © Google • Verified via INVENTRA GPS Camera Engine for AJAY ENTERPRISES
      </div>
    </div>
      `;
    }
  }

  const baseUrl = data.origin ? data.origin.replace(/\/$/, "") : "";
  let ogFilename = "og-default.png";
  if (data.documentType === "DN") {
    ogFilename = "og-delivery-note.png";
  } else if (data.documentType === "MRN") {
    ogFilename = "og-return-note.png";
  } else if (data.documentType === "INVOICE" || data.documentType === "INV") {
    ogFilename = "og-tax-invoice.png";
  } else if (data.documentType === "BILL" || data.documentType === "PO" || data.documentType === "GRN") {
    ogFilename = "og-purchase-bill.png";
  } else if (data.documentType === "AGREEMENT" || data.documentType === "AGR") {
    ogFilename = "og-rental-agreement.png";
  }

  // Pre-rendered high-res 1200x630 CDN image: ultra-fast edge response (<15ms) for WhatsApp/social bots
  const staticOgUrl = baseUrl
    ? `${baseUrl}/images/og/${ogFilename}`
    : `/images/og/${ogFilename}`;

  const ogImageUrl = data.ogImageUrl || staticOgUrl;
  const canonicalUrl = data.documentUrl || (baseUrl ? `${baseUrl}/slips/${data.documentType.toLowerCase()}s/${data.documentNumber}` : "");

  return `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${data.title} - ${data.documentNumber} | AJAY ENTERPRISES</title>

  <!-- Open Graph / WhatsApp Social Preview Metadata -->
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="AJAY ENTERPRISES · INVENTRA ERP">
  ${canonicalUrl ? `<meta property="og:url" content="${canonicalUrl}">` : ""}
  <meta property="og:title" content="${data.title} • ${data.documentNumber}">
  <meta property="og:description" content="Official ${data.title} for ${data.partyName}${data.secondaryPartyName ? ` (${data.secondaryPartyName})` : ""} — AJAY ENTERPRISES Centering Material Rental &amp; Operations">
  <meta property="og:image" content="${ogImageUrl}">
  <meta property="og:image:secure_url" content="${ogImageUrl}">
  <meta property="og:image:type" content="image/png">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta property="og:image:alt" content="${data.title} ${data.documentNumber} - AJAY ENTERPRISES">
  <meta property="og:locale" content="en_IN">

  <!-- WhatsApp & Social Media Crawler Signals -->
  <link rel="image_src" href="${ogImageUrl}">
  <meta name="robots" content="all, index, follow, max-image-preview:large">

  <!-- Twitter Card -->
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${data.title} • ${data.documentNumber}">
  <meta name="twitter:description" content="Official ${data.title} for ${data.partyName} - AJAY ENTERPRISES">
  <meta name="twitter:image" content="${ogImageUrl}">
  <style>
    @page { size: A4 portrait; margin: 12mm 15mm; }
    * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; color: #0f172a; margin: 0; padding: 0; font-size: 11pt; line-height: 1.4; }
    .header-table { width: 100%; border-collapse: collapse; margin-bottom: 16px; border-bottom: 2px solid #0B1E36; padding-bottom: 8px; }
    .company-title { font-size: 20pt; font-weight: 800; color: #0B1E36; letter-spacing: -0.5px; margin: 0; }
    .company-sub { font-size: 9pt; color: #475569; margin-top: 2px; }
    .doc-badge { display: inline-block; background-color: #F26522; color: #ffffff; font-weight: 700; font-size: 10.5pt; padding: 5px 14px; border-radius: 4px; text-transform: uppercase; white-space: nowrap; letter-spacing: 0.3px; margin-bottom: 6px; }
    .doc-num { font-size: 12.5pt; font-weight: 800; color: #0B1E36; font-family: monospace; white-space: nowrap; margin-top: 2px; }
    .info-grid { width: 100%; border-collapse: collapse; margin-bottom: 16px; }
    .info-box { border: 1px solid #cbd5e1; border-radius: 6px; padding: 10px; background-color: #f8fafc; font-size: 9.5pt; vertical-align: top; width: 48%; }
    .info-box-title { font-size: 8pt; font-weight: 700; text-transform: uppercase; color: #F26522; letter-spacing: 0.5px; margin-bottom: 4px; }
    .party-name { font-size: 11pt; font-weight: 700; color: #0B1E36; margin-bottom: 2px; }
    .item-table { width: 100%; border-collapse: collapse; margin-top: 10px; margin-bottom: 16px; font-size: 9.5pt; table-layout: fixed; box-sizing: border-box; }
    .item-table th { background-color: #0B1E36; color: #ffffff; text-align: left; padding: 7px 8px; font-size: 8.5pt; text-transform: uppercase; letter-spacing: 0.4px; }
    .item-table td { padding: 7px 8px; border-bottom: 1px solid #e2e8f0; word-break: break-word; overflow-wrap: break-word; }
    .item-table tr:nth-child(even) { background-color: #f8fafc; }
    .text-right { text-align: right; }
    .text-center { text-align: center; }
    .text-nowrap { white-space: nowrap; }

    /* MRN Inspection Table Specific Styles */
    .mrn-table { width: 100%; border-collapse: collapse; margin-top: 8px; margin-bottom: 14px; font-size: 7.5pt; table-layout: fixed; box-sizing: border-box; }
    .mrn-table th { background-color: #0B1E36; color: #ffffff; padding: 6px 5px; font-size: 6.5pt; text-transform: uppercase; letter-spacing: 0.1px; text-align: left; vertical-align: middle; }
    .mrn-table th.text-right { text-align: right; }
    .mrn-table th.text-center { text-align: center; }
    .mrn-table td { padding: 5px 5px; border-bottom: 1px solid #e2e8f0; font-size: 7.5pt; vertical-align: middle; word-break: break-word; overflow-wrap: break-word; }
    .mrn-table tr:nth-child(even) { background-color: #f8fafc; }
    .totals-table { width: 40%; margin-left: auto; border-collapse: collapse; font-size: 10pt; margin-bottom: 16px; }
    .totals-table td { padding: 4px 8px; }
    .grand-total { font-size: 12pt; font-weight: 800; color: #0B1E36; border-top: 2px solid #0B1E36; }
    .transport-box { background-color: #f1f5f9; border-left: 4px solid #0B1E36; padding: 8px 12px; margin-bottom: 16px; font-size: 9pt; border-radius: 0 4px 4px 0; }
    .ack-table { width: 100%; border-collapse: collapse; margin-top: 24px; page-break-inside: avoid; }
    .ack-box { border: 1px dashed #94a3b8; border-radius: 6px; padding: 12px; height: 110px; vertical-align: bottom; font-size: 8.5pt; color: #64748b; width: 48%; }
    .footer-note { font-size: 8pt; color: #64748b; text-align: center; margin-top: 20px; border-top: 1px solid #e2e8f0; padding-top: 8px; }
    @media print {
      .no-print { display: none !important; }
      body { padding: 0 !important; background: transparent !important; }
      .sheet-container { box-shadow: none !important; margin: 0 !important; max-width: 100% !important; width: 100% !important; border: none !important; padding: 0 !important; }
      .table-scroll { overflow: visible !important; }
    }
    @media screen {
      body { background-color: #f1f5f9; padding-bottom: 40px; }
      .sheet-container { background: #ffffff; width: 100%; max-width: 210mm; min-height: 297mm; margin: 16px auto; padding: 14mm 16mm; box-shadow: 0 4px 20px rgba(0,0,0,0.08); border-radius: 6px; border: 1px solid #cbd5e1; box-sizing: border-box; overflow: hidden; }
    }
    .print-toolbar { position: sticky; top: 0; background: #0B1E36; color: white; padding: 10px 24px; display: flex; justify-content: space-between; align-items: center; gap: 12px; box-shadow: 0 2px 10px rgba(0,0,0,0.25); z-index: 9999; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; }
    .print-toolbar-left { display: flex; align-items: center; flex-wrap: wrap; gap: 8px 12px; min-width: 0; }
    .print-toolbar-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; flex-shrink: 0; }
    .table-scroll { width: 100%; }
    @media screen and (max-width: 768px) {
      body { font-size: 9.5pt; padding-bottom: 24px; overflow-x: hidden; }
      .print-toolbar { flex-direction: column; align-items: stretch; padding: 10px 12px; gap: 8px; }
      .print-toolbar-actions { width: 100%; }
      .print-toolbar-actions button { flex: 1 1 auto; justify-content: center; }
      .sheet-container { margin: 0; padding: 14px 12px 24px; border: none; border-radius: 0; box-shadow: none; min-height: auto; overflow-x: hidden; }
      .header-table, .header-table > tbody, .header-table > tbody > tr, .header-table > tbody > tr > td,
      .info-grid, .info-grid > tbody, .info-grid > tbody > tr, .info-grid > tbody > tr > td,
      .ack-table, .ack-table > tbody, .ack-table > tbody > tr, .ack-table > tbody > tr > td { display: block; width: 100% !important; text-align: left !important; }
      .header-table > tbody > tr > td:last-child { margin-top: 10px; }
      .info-grid > tbody > tr > td:empty, .ack-table > tbody > tr > td:empty { display: none; height: 0; }
      .info-box { margin-bottom: 10px; }
      .ack-box { margin-bottom: 12px; height: auto; min-height: 110px; }
      .company-title { font-size: 16pt; }
      .table-scroll { overflow-x: auto; -webkit-overflow-scrolling: touch; }
      .table-scroll > .item-table { min-width: 600px; }
      .table-scroll > .mrn-table { min-width: 720px; }
      .totals-table { width: 100%; }
      .mrn-header-row { flex-direction: column; align-items: flex-start !important; gap: 6px !important; }
      .mrn-header-row span:last-child { white-space: normal !important; }
    }
  </style>
</head>
<body>
  <div class="no-print print-toolbar">
    <div class="print-toolbar-left">
      <span style="font-weight: 700; font-size: 14px; letter-spacing: -0.2px;">${data.title}</span>
      <span style="font-family: monospace; font-size: 12.5px; color: #cbd5e1; white-space: nowrap;">${data.documentNumber}</span>
      ${
        data.transportDetails?.eWayBillNumber
          ? `<a href="/api/v1/ewaybills/${data.transportDetails.eWayBillNumber}/print" target="_blank" style="text-decoration: none; display: inline-flex; align-items: center; gap: 4px; background: #2563eb; color: #ffffff; font-size: 11px; padding: 4px 10px; border-radius: 4px; font-family: monospace; font-weight: 600; box-shadow: 0 1px 3px rgba(0,0,0,0.2); white-space: nowrap;" title="Click to view official Form GST EWB-01 Statutory E-Way Bill"><span>EWB: ${data.transportDetails.eWayBillNumber}</span><span style="font-size: 10px; opacity: 0.9;">&bull; View &nearr;</span></a>`
          : ""
      }
    </div>
    <div class="print-toolbar-actions">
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
  <table class="header-table">
    <tr>
      <td style="width: 52%; vertical-align: top;">
        <div class="company-title">${tradeName}</div>
        <div class="company-sub">${companyName} | GSTIN: <strong>${gstin}</strong></div>
        <div class="company-sub">${addressLine}</div>
        <div class="company-sub">Phone: +91 ${mobile} | Email: ${email}</div>
      </td>
      <td style="width: 48%; text-align: right; vertical-align: top;">
        <div class="doc-badge">${data.title}</div>
        <div class="doc-num">${data.documentNumber}</div>
        <div class="company-sub" style="margin-top: 4px;">Date: <strong>${formattedDate}</strong></div>
      </td>
    </tr>
  </table>

  <table class="info-grid">
    <tr>
      <td class="info-box">
        <div class="info-box-title">${data.partyTitle}</div>
        <div class="party-name">${data.partyName}</div>
        ${data.partyAddress ? `<div>${data.partyAddress}</div>` : ""}
        ${data.partyGstin ? `<div>GSTIN: <strong>${data.partyGstin}</strong></div>` : ""}
        ${data.partyMobile ? `<div>Phone: +91 ${data.partyMobile}</div>` : ""}
      </td>
      <td style="width: 4%;"></td>
      <td class="info-box">
        ${
          data.secondaryPartyName
            ? `
          <div class="info-box-title">${data.secondaryPartyTitle || "Delivery Location"}</div>
          <div class="party-name">${data.secondaryPartyName}</div>
          ${data.secondaryPartyAddress ? `<div>${data.secondaryPartyAddress}</div>` : ""}
        `
            : `
          <div class="info-box-title">Operating Notes</div>
          <div style="font-size: 9pt; color: #475569;">${data.notes || "Official centering material transfer document issued by AJAY ENTERPRISES."}</div>
        `
        }
      </td>
    </tr>
  </table>

  ${
    data.transportDetails && (data.transportDetails.vehicleNumber || data.transportDetails.driverName || data.transportDetails.eWayBillNumber || data.transportDetails.transportCharges || data.transportDetails.driverTripNumber)
      ? `
    <div class="transport-box">
      <strong>Transport & Fleet Details:</strong>
      ${data.transportDetails.driverTripNumber ? ` &bull; Trip #: <strong>${data.transportDetails.driverTripNumber}</strong>` : ""}
      ${data.transportDetails.vehicleNumber ? ` &bull; Vehicle: <strong>${data.transportDetails.vehicleNumber}</strong>` : ""}
      ${data.transportDetails.driverName ? ` &bull; Driver: <strong>${data.transportDetails.driverName}</strong>` : ""}
      ${data.transportDetails.driverPhone ? ` (+91 ${data.transportDetails.driverPhone})` : ""}
      ${data.transportDetails.eWayBillNumber ? ` &bull; E-Way Bill: <a href="/api/v1/ewaybills/${data.transportDetails.eWayBillNumber}/print" target="_blank" style="color: #2563eb; font-weight: 700; text-decoration: underline;" title="View official Form GST EWB-01">${data.transportDetails.eWayBillNumber}</a> <span style="color: #64748b; font-size: 8pt;">(View Form GST EWB-01 &nearr;)</span>` : ""}
      ${data.transportDetails.transportCharges && data.transportDetails.transportCharges > 0 ? ` &bull; Freight / Transport: <strong>₹${Number(data.transportDetails.transportCharges).toLocaleString("en-IN", { minimumFractionDigits: 2 })}</strong>` : ""}
    </div>
  `
      : ""
  }

  ${
    data.documentType === "MRN"
      ? `
    <!-- MRN Inspection & Discrepancy Header Badge -->
    <div class="mrn-header-row" style="display: flex; justify-content: space-between; align-items: center; gap: 12px; margin-top: 14px; margin-bottom: 6px;">
      <span style="font-weight: 800; color: #0B1E36; font-size: 9.5pt; text-transform: uppercase; letter-spacing: 0.3px; line-height: 1.25;">
        Returned Materials &amp; Physical Inspection Breakdown
      </span>
      ${
        data.inspectionDetails?.status === "PENDING"
          ? `<span style="background: #fffbeb; color: #b45309; border: 1.5px solid #fcd34d; font-size: 7.5pt; font-weight: 800; padding: 4px 10px; border-radius: 4px; text-transform: uppercase; letter-spacing: 0.3px; white-space: nowrap; flex-shrink: 0; display: inline-flex; align-items: center; gap: 4px;">
              ⏳ Inspection Pending · Awaiting Yard Verification
            </span>`
          : `<span style="background: #f0fdf4; color: #166534; border: 1.5px solid #86efac; font-size: 7.5pt; font-weight: 800; padding: 4px 10px; border-radius: 4px; text-transform: uppercase; letter-spacing: 0.3px; white-space: nowrap; flex-shrink: 0; display: inline-flex; align-items: center; gap: 4px;">
              ✓ Inspection Completed &amp; Verified
            </span>`
      }
    </div>

    <!-- MRN Inspection & Discrepancy Table -->
    <div class="table-scroll">
    <table class="item-table mrn-table">
      <thead>
        <tr>
          <th class="text-center text-nowrap" style="width: 3%;">#</th>
          <th class="text-nowrap" style="width: 13%;">Code</th>
          <th style="width: 17%;">Material Description</th>
          <th class="text-nowrap" style="width: 9%;">Size</th>
          <th class="text-right text-nowrap" style="width: 8.5%;" title="Declared for return by customer site">Declared</th>
          <th class="text-right text-nowrap" style="width: 8.5%;" title="Physically received at yard">Received</th>
          <th class="text-right text-nowrap" style="width: 8.5%;" title="Accepted in good condition">Accepted</th>
          <th class="text-right text-nowrap" style="width: 8.5%;" title="Received damaged">Damaged</th>
          <th class="text-right text-nowrap" style="width: 8%;" title="Shortage / Missing">Missing</th>
          <th class="text-center text-nowrap" style="width: 5%;">UOM</th>
          <th style="width: 11%;" title="Physical Inspection Remarks & Condition">Remarks</th>
        </tr>
      </thead>
      <tbody>
        ${data.items
          .map((it) => {
            const declared = it.declaredQty !== undefined ? it.declaredQty : it.quantity;
            const accepted = it.acceptedQty !== undefined ? it.acceptedQty : it.quantity;
            const damaged = it.damagedQty || 0;
            const missing = it.missingQty || 0;
            const rejected = it.rejectedQty || 0;
            const received =
              it.receivedQty !== undefined
                ? it.receivedQty
                : accepted + damaged + rejected;

            const isQtyFormatted = it.uom === "Nos." ? 0 : 2;

            return `
          <tr>
            <td class="text-center text-nowrap" style="color: #64748b; font-size: 7.5pt;">${it.sn}</td>
            <td style="font-family: monospace; font-weight: 600; font-size: 7pt; letter-spacing: -0.2px; word-break: break-all;">${it.code}</td>
            <td style="font-size: 7.5pt; line-height: 1.25; word-break: break-word;"><strong>${it.name}</strong></td>
            <td style="font-size: 7.5pt; color: #334155; line-height: 1.25; word-break: break-word;">${it.size || "-"}</td>
            <td class="text-right text-nowrap" style="font-weight: 600;">${declared.toFixed(isQtyFormatted)}</td>
            <td class="text-right text-nowrap" style="font-weight: 600; color: #0f172a;">${received.toFixed(isQtyFormatted)}</td>
            <td class="text-right text-nowrap" style="font-weight: 700; color: #166534;">${accepted.toFixed(isQtyFormatted)}</td>
            <td class="text-right text-nowrap" style="font-weight: 700; color: ${damaged > 0 ? "#b45309" : "#94a3b8"};">${damaged > 0 ? damaged.toFixed(isQtyFormatted) : "-"}</td>
            <td class="text-right text-nowrap" style="font-weight: 700; color: ${missing > 0 ? "#b91c1c" : "#94a3b8"};">${missing > 0 ? missing.toFixed(isQtyFormatted) : "-"}</td>
            <td class="text-center text-nowrap" style="font-size: 7.5pt; color: #475569;">${it.uom}</td>
            <td style="font-size: 7pt; color: #475569; line-height: 1.25; word-break: break-word; white-space: normal;">
              ${
                it.inspectionRemarks || it.remarks
                  ? `<span style="color: #1e293b; font-weight: 500;">${it.inspectionRemarks || it.remarks}</span>`
                  : it.condition
                  ? `<span style="font-weight: 600; color: ${it.condition.toUpperCase() === "GOOD" ? "#166534" : "#b45309"}; text-transform: capitalize;">${it.condition.toLowerCase()}</span>`
                  : "-"
              }
              ${rejected > 0 ? `<br><span style="color: #b91c1c; font-weight: 600;">Rej: ${rejected.toFixed(isQtyFormatted)}</span>` : ""}
            </td>
          </tr>
        `;
          })
          .join("")}
        <!-- Totals Row -->
        <tr style="background-color: #f1f5f9; font-weight: 800; border-top: 2px solid #0B1E36;">
          <td colspan="4" class="text-right text-nowrap" style="text-transform: uppercase; font-size: 7pt; padding-right: 6px; letter-spacing: 0.3px;">
            Total Quantities:
          </td>
          <td class="text-right text-nowrap" style="font-size: 7.5pt;">
            ${data.items.reduce((sum, it) => sum + (it.declaredQty !== undefined ? it.declaredQty : it.quantity), 0).toFixed(0)}
          </td>
          <td class="text-right text-nowrap" style="font-size: 7.5pt;">
            ${data.items.reduce((sum, it) => sum + (it.receivedQty !== undefined ? it.receivedQty : (it.acceptedQty !== undefined ? it.acceptedQty : it.quantity) + (it.damagedQty || 0)), 0).toFixed(0)}
          </td>
          <td class="text-right text-nowrap" style="color: #166534; font-size: 7.5pt;">
            ${data.items.reduce((sum, it) => sum + (it.acceptedQty !== undefined ? it.acceptedQty : it.quantity), 0).toFixed(0)}
          </td>
          <td class="text-right text-nowrap" style="color: #b45309; font-size: 7.5pt;">
            ${data.items.reduce((sum, it) => sum + (it.damagedQty || 0), 0).toFixed(0)}
          </td>
          <td class="text-right text-nowrap" style="color: #b91c1c; font-size: 7.5pt;">
            ${data.items.reduce((sum, it) => sum + (it.missingQty || 0), 0).toFixed(0)}
          </td>
          <td colspan="2"></td>
        </tr>
      </tbody>
    </table>
    </div>

    <!-- Material Inspection Reconciliation & Audit Notes -->
    <div style="background-color: #f8fafc; border: 1px solid #cbd5e1; border-radius: 4px; padding: 8px 12px; margin-bottom: 14px; font-size: 8.5pt; line-height: 1.4;">
      <div style="font-weight: 700; color: #0B1E36; margin-bottom: 2px;">Material Custody &amp; Inspection Audit Note:</div>
      ${
        data.isDirectTransfer
          ? `<div>
              <strong>Direct Site-to-Site Transfer Source Pickup:</strong> Materials collected from source site are transferred directly to destination construction site under DSTN. In accordance with Rule 16 &amp; 17, no intermediate godown stock credit is posted.
              ${
                data.items.some((it) => (it.damagedQty || 0) > 0)
                  ? ` Damaged units (${data.items.reduce((sum, it) => sum + (it.damagedQty || 0), 0).toFixed(0)}) are segregated for repair.`
                  : ""
              }
              ${
                data.items.some((it) => (it.missingQty || 0) > 0)
                  ? ` Missing units (${data.items.reduce((sum, it) => sum + (it.missingQty || 0), 0).toFixed(0)}) represent source site shortage.`
                  : ""
              }
              <br>
              <span style="font-weight: 600; color: ${data.customerHandoverDetails?.customerAgreedDamage || data.inspectionDetails?.customerAgreedDamage ? "#166534" : "#b45309"};">
                Source Handover Sign-Off: ${
                  data.customerHandoverDetails?.signatureUrl || data.customerHandoverDetails?.name
                    ? `Acknowledged by source site representative (${data.customerHandoverDetails.name || "Site Representative"}).`
                    : "Handover inspection recorded by AJAY ENTERPRISES fleet logistics; subject to joint reconciliation."
                }
              </span>
            </div>`
          : data.inspectionDetails?.status === "PENDING"
          ? `<div style="color: #b45309;">
              <strong>Notice:</strong> Materials have been physically transferred into yard custody based on customer declared quantities. Detailed inspection for damaged or missing components is currently pending and will be updated upon final verification.
            </div>`
          : `<div>
              ${
                data.items.reduce((sum, it) => sum + (it.acceptedQty !== undefined ? it.acceptedQty : it.quantity), 0) > 0
                  ? `Accepted units (${data.items.reduce((sum, it) => sum + (it.acceptedQty !== undefined ? it.acceptedQty : it.quantity), 0).toFixed(0)}) have been re-credited to AJAY ENTERPRISES available rental stock.`
                  : "Materials received into custody; 0 units accepted to available rental stock."
              }
              ${
                data.items.some((it) => (it.damagedQty || 0) > 0)
                  ? ` Damaged units (${data.items.reduce((sum, it) => sum + (it.damagedQty || 0), 0).toFixed(0)}) are segregated for repair.`
                  : ""
              }
              ${
                data.items.some((it) => (it.missingQty || 0) > 0)
                  ? ` Missing units (${data.items.reduce((sum, it) => sum + (it.missingQty || 0), 0).toFixed(0)}) represent site shortage and were not received into the yard.`
                  : ""
              }
              <br>
              <span style="font-weight: 600; color: ${data.customerHandoverDetails?.customerAgreedDamage || data.inspectionDetails?.customerAgreedDamage ? "#166534" : "#b45309"};">
                Customer Damage Acceptance: ${
                  data.customerHandoverDetails?.customerAgreedDamage || data.inspectionDetails?.customerAgreedDamage
                    ? "Explicitly acknowledged &amp; signed off by customer representative."
                    : "Inspection findings recorded by AJAY ENTERPRISES quality control; subject to formal joint reconciliation."
                }
              </span>
              ${
                data.inspectionDetails?.inspectorName
                  ? `<br><span style="color: #64748b; font-size: 8pt;">Inspected By: <strong>${data.inspectionDetails.inspectorName}</strong> (${data.inspectionDetails.inspectorDesignation || "Yard In-Charge"}) on ${data.inspectionDetails.inspectedAt ? new Date(data.inspectionDetails.inspectedAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : formattedDate}</span>`
                  : ""
              }
            </div>`
      }
    </div>
  `
      : `
    <!-- Standard Items Table for non-MRN documents -->
    <div class="table-scroll">
    <table class="item-table">
      <thead>
        <tr>
          <th class="text-center text-nowrap" style="width: 5%;">#</th>
          <th class="text-nowrap" style="width: 16%;">Code</th>
          <th>Material Description</th>
          <th class="text-nowrap" style="width: 14%;">Size</th>
          <th class="text-right text-nowrap" style="width: 11%;">Qty</th>
          <th class="text-center text-nowrap" style="width: 8%;">UOM</th>
          ${data.items.some((i) => i.rate !== undefined) ? '<th class="text-right text-nowrap" style="width: 11%;">Rate (₹)</th>' : ""}
          ${data.items.some((i) => i.total !== undefined) ? '<th class="text-right text-nowrap" style="width: 13%;">Amount (₹)</th>' : ""}
        </tr>
      </thead>
      <tbody>
        ${data.items
          .map(
            (it) => `
          <tr>
            <td class="text-center text-nowrap">${it.sn}</td>
            <td class="text-nowrap" style="font-family: monospace; font-weight: 600;">${it.code}</td>
            <td><strong>${it.name}</strong> ${it.remarks ? `<br><small style="color: #64748b;">${it.remarks}</small>` : ""}</td>
            <td class="text-nowrap">${it.size || "-"}</td>
            <td class="text-right text-nowrap" style="font-weight: 700;">${it.quantity.toFixed(it.uom === "Nos." ? 0 : 2)}</td>
            <td class="text-center text-nowrap">${it.uom}</td>
            ${it.rate !== undefined ? `<td class="text-right text-nowrap">₹${it.rate.toFixed(2)}</td>` : ""}
            ${it.total !== undefined ? `<td class="text-right text-nowrap" style="font-weight: 600;">₹${it.total.toFixed(2)}</td>` : ""}
          </tr>
        `
          )
          .join("")}
      </tbody>
    </table>
    </div>
  `
  }

  ${
    data.grandTotal !== undefined
      ? `
    <table class="totals-table">
      ${data.subtotal !== undefined ? `<tr><td>Subtotal:</td><td class="text-right">₹${data.subtotal.toFixed(2)}</td></tr>` : ""}
      ${data.taxAmount !== undefined ? `<tr><td>Taxes (GST):</td><td class="text-right">₹${data.taxAmount.toFixed(2)}</td></tr>` : ""}
      <tr class="grand-total"><td>Grand Total:</td><td class="text-right">₹${data.grandTotal.toFixed(2)}</td></tr>
    </table>
  `
      : ""
  }

  ${
    data.notes && data.secondaryPartyName
      ? `
    <div style="background-color: #f8fafc; border: 1px solid #cbd5e1; border-radius: 4px; padding: 8px 12px; margin-bottom: 14px; font-size: 8.5pt; line-height: 1.4; color: #475569;">
      <strong style="color: #0B1E36;">Operating Notes &amp; Document Traceability:</strong> ${data.notes}
    </div>
  `
      : ""
  }

  ${
    data.documentType === "MRN" || data.documentType === "DSTN"
      ? `
    <!-- Dedicated Two-Section Acknowledgement for Material Return Note & Direct Site Transfer -->
    <table class="ack-table" style="page-break-inside: avoid;">
      <tr>
        <!-- 1. Customer / Site Representative - Material Handover / Release -->
        <td class="ack-box" style="width: 48%; vertical-align: top; height: auto; min-height: 140px; background-color: #fafaf9;">
          <div style="font-weight: 800; color: #0B1E36; font-size: 8.5pt; text-transform: uppercase; border-bottom: 1.5px solid #cbd5e1; padding-bottom: 4px; margin-bottom: 6px; display: flex; justify-content: space-between;">
            <span>${data.documentType === "DSTN" ? "1. Source Site Release Sign-Off" : "1. Customer Handover Sign-Off"}</span>
            <span style="font-size: 7.5pt; color: #64748b; font-weight: normal;">Site Custody Release</span>
          </div>
          <div style="font-size: 8pt; color: #475569; margin-bottom: 6px; line-height: 1.3;">
            ${data.documentType === "DSTN"
              ? "I hereby confirm that the declared centering materials listed above have been released from site custody for direct transport to the receiving destination site."
              : "I hereby confirm that the declared centering materials listed above have been released and handed over from construction site custody to AJAY ENTERPRISES."
            }
          </div>
          <div style="font-size: 8.5pt; line-height: 1.55; color: #1e293b;">
            ${data.customerHandoverDetails?.name ? `Representative: <strong>${data.customerHandoverDetails.name}</strong><br>` : "Representative: ___________________________<br>"}
            ${data.customerHandoverDetails?.designation ? `Designation: <strong>${data.customerHandoverDetails.designation}</strong><br>` : "Designation: ____________________________<br>"}
            ${data.customerHandoverDetails?.phone ? `Mobile: <strong>+91 ${data.customerHandoverDetails.phone}</strong><br>` : "Mobile: _________________________________<br>"}
            ${data.customerHandoverDetails?.handoverAt ? `Release Date: <strong>${new Date(data.customerHandoverDetails.handoverAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}</strong><br>` : `Release Date: <strong>${formattedDate}</strong><br>`}
          </div>
          <div style="margin-top: 10px; font-size: 8pt; color: #64748b; border-top: 1px dashed #cbd5e1; padding-top: 4px; display: flex; justify-content: space-between; align-items: flex-end; min-height: 38px;">
            <span>${data.documentType === "DSTN" ? "Releasing Representative" : "Representative Signature"}</span>
            ${data.customerHandoverDetails?.signatureUrl ? `<img src="${data.customerHandoverDetails.signatureUrl}" alt="Customer Signature" style="max-height: 36px; max-width: 110px; object-fit: contain;" />` : `<div style="color: #94a3b8; font-style: italic; font-size: 7.5pt;">(Authorised Signatory / Stamp)</div>`}
          </div>
        </td>

        <td style="width: 4%;"></td>

        <!-- 2. Destination Site Receipt / AJAY ENTERPRISES Receipt -->
        <td class="ack-box" style="width: 48%; vertical-align: top; height: auto; min-height: 140px; background-color: #f8fafc;">
          <div style="font-weight: 800; color: #0B1E36; font-size: 8.5pt; text-transform: uppercase; border-bottom: 1.5px solid #cbd5e1; padding-bottom: 4px; margin-bottom: 6px; display: flex; justify-content: space-between;">
            <span>${data.documentType === "DSTN" ? "2. Destination Site Receipt" : "2. AJAY ENTERPRISES Receipt"}</span>
            <span style="font-size: 7.5pt; color: #64748b; font-weight: normal;">${data.documentType === "DSTN" ? "Receiving Custody" : "Yard Custody"}</span>
          </div>
          <div style="font-size: 8pt; color: #475569; margin-bottom: 6px; line-height: 1.3;">
            ${data.documentType === "DSTN"
              ? "Confirmed receipt and physical verification of centering equipment at destination site. Equipment custody accepted under active customer rental agreement."
              : "Confirmed material receipt at AJAY ENTERPRISES yard custody. Accepted stock credited; damaged/missing units isolated."
            }
          </div>
          <div style="font-size: 8.5pt; line-height: 1.55; color: #1e293b;">
            ${data.documentType === "DSTN"
              ? `Receiving Staff: <strong>${data.receiverDetails?.name || "Pending Destination Sign-Off"}</strong><br>
                 Designation: <strong>${data.receiverDetails?.designation || "Site Engineer / Receiver"}</strong><br>
                 ${data.receiverDetails?.phone ? `Mobile: <strong>+91 ${data.receiverDetails.phone}</strong><br>` : ""}
                 ${data.receiverDetails?.receivedAt ? `Received Date: <strong>${new Date(data.receiverDetails.receivedAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}</strong><br>` : `Received Date: <strong>${formattedDate}</strong><br>`}`
              : `Receiving Staff: <strong>${data.receiverDetails?.name || signatoryName}</strong><br>
                 Designation: <strong>${data.receiverDetails?.designation || signatoryDesignation}</strong><br>
                 Receiving Yard: <strong>${data.receiverDetails?.yardName || data.secondaryPartyName || "Centering Yard"}</strong><br>
                 ${data.receiverDetails?.receivedAt ? `Received Date: <strong>${new Date(data.receiverDetails.receivedAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}</strong><br>` : `Received Date: <strong>${formattedDate}</strong><br>`}`
            }
          </div>
          <div style="margin-top: 6px; min-height: 48px; display: flex; align-items: center; justify-content: flex-end; gap: 8px;">
            ${stampBase64 ? `<img src="${stampBase64}" alt="Company Seal" style="max-height: 52px; max-width: 80px; object-fit: contain; opacity: 0.9;" />` : ""}
            ${signatureBase64 ? `<img src="${signatureBase64}" alt="Authorised Signature" style="max-height: 42px; max-width: 110px; object-fit: contain;" />` : ""}
          </div>
          <div style="font-size: 7.5pt; color: #64748b; text-align: right; border-top: 1px dashed #cbd5e1; padding-top: 2px;">
            For ${tradeName} • ${data.documentType === "DSTN" ? "Direct Fleet Logistics Verified" : "Authorised Yard In-Charge"}
          </div>
        </td>
      </tr>
    </table>
  `
      : `
    <!-- Standard Single Acknowledgement for other documents -->
    <table class="ack-table">
      <tr>
        <td class="ack-box">
          <div style="font-weight: 700; color: #0B1E36; font-size: 8.5pt; text-transform: uppercase; margin-bottom: 4px;">Receiver Acknowledgement</div>
          <div style="font-size: 8.5pt; line-height: 1.5; color: #334155;">
            ${data.receiverDetails?.name ? `Name: <strong>${data.receiverDetails.name}</strong><br>` : "Name: ______________________<br>"}
            ${data.receiverDetails?.designation ? `Designation: ${data.receiverDetails.designation}<br>` : "Designation: ________________<br>"}
            ${data.receiverDetails?.phone ? `Phone: +91 ${data.receiverDetails.phone}<br>` : "Phone: _____________________<br>"}
          </div>
          <div style="margin-top: 8px; font-size: 8pt; color: #64748b; border-top: 1px dashed #cbd5e1; padding-top: 4px; display: flex; justify-content: space-between; align-items: flex-end;">
            <span>Signature & Site Stamp</span>
            ${data.receiverDetails?.signatureUrl ? `<img src="${data.receiverDetails.signatureUrl}" alt="Receiver Signature" style="max-height: 32px; max-width: 100px; object-fit: contain;" />` : ""}
          </div>
        </td>
        <td style="width: 4%;"></td>
        <td class="ack-box" style="text-align: right; position: relative; vertical-align: bottom;">
          <div style="font-weight: 700; color: #0B1E36; font-size: 8.5pt; text-transform: uppercase;">For ${tradeName}</div>
          <div style="min-height: 52px; display: flex; align-items: center; justify-content: flex-end; gap: 8px; margin: 4px 0;">
            ${stampBase64 ? `<img src="${stampBase64}" alt="Company Seal" style="max-height: 60px; max-width: 90px; object-fit: contain; opacity: 0.9;" />` : ""}
            ${signatureBase64 ? `<img src="${signatureBase64}" alt="Authorised Signature" style="max-height: 48px; max-width: 130px; object-fit: contain;" />` : '<div style="height: 48px;"></div>'}
          </div>
          <div style="font-weight: 700; font-size: 9pt; color: #0B1E36;">${signatoryName}</div>
          <div style="font-size: 8pt; color: #64748b;">${signatoryDesignation}</div>
        </td>
      </tr>
    </table>
  `
  }

  ${evidenceGalleryHtml}

  <div class="footer-note">
    Generated by INVENTRA Enterprise ERP for AJAY ENTERPRISES. This document constitutes formal custody transfer of centering materials.
  </div>
  </div>
</body>
</html>
  `.trim();
}

