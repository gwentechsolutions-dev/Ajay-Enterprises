import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { generateNextDocumentNumber } from "@/lib/document-series";
import { logAuditEvent } from "@/lib/audit";
import { DEFAULT_CITY, DEFAULT_STATE, DEFAULT_STATE_CODE } from "@/lib/constants/geo-locations";
import { resolveIndianState } from "./bulk-import-constants";

export interface RawImportCustomerRow {
  rowNumber?: number;
  sno?: string | number | null;
  customerCode?: string | null;
  name?: string | null;
  customerType?: string | null;
  address?: string | null;
  city?: string | null;
  state?: string | null;
  pincode?: string | number | null;
  primaryMobile?: string | number | null;
  email?: string | null;
  gstStatus?: string | null;
  gstin?: string | null;
  pan?: string | null;
  openingBalance?: number | string | null;
  notes?: string | null;
}

export interface ValidatedCustomerImportRow {
  rowNumber: number;
  sno: string | null;
  customerCode: string | null;
  name: string;
  customerType: "COMPANY" | "CONTRACTOR" | "INDIVIDUAL";
  address: string;
  city: string;
  state: string;
  stateCode: string;
  pincode: string;
  billingAddress: string;
  primaryMobile: string;
  email: string | null;
  gstStatus: "REGISTERED" | "UNREGISTERED" | "COMPOSITION";
  gstin: string | null;
  pan: string | null;
  openingBalance: number;
  notes: string | null;
  isValid: boolean;
  isDuplicate: boolean;
  isExistingInDb: boolean;
  errors: Record<string, string>;
  warnings: Record<string, string>;
}

export interface CustomerValidationSummary {
  totalRows: number;
  validRows: number;
  invalidRows: number;
  duplicateRows: number;
  warningRows: number;
  rows: ValidatedCustomerImportRow[];
}

const INDIAN_MOBILE_REGEX = /^[6-9]\d{9}$/;
const INDIAN_PIN_REGEX = /^\d{6}$/;
const INDIAN_GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;
const INDIAN_PAN_REGEX = /^[A-Z]{5}[0-9]{4}[A-Z]{1}$/;

/**
 * Normalizes and validates raw imported customer rows (from Excel, CSV, or PDF)
 * against database state and Indian statutory formats.
 */
export async function validateBulkCustomerRows(
  rawRows: RawImportCustomerRow[],
  tx?: Prisma.TransactionClient
): Promise<CustomerValidationSummary> {
  const runner = tx || db;

  const existingCustomers = await runner.customer.findMany({
    select: {
      id: true,
      customerCode: true,
      name: true,
      primaryMobile: true,
      pinCode: true,
      gstin: true,
    },
  });

  const existingCodes = new Set<string>();
  const existingNamePin = new Set<string>();
  const existingNameOnly = new Set<string>();
  const existingGstins = new Set<string>();

  for (const c of existingCustomers) {
    existingCodes.add(c.customerCode.trim().toUpperCase());
    const nKey = c.name.trim().toLowerCase();
    existingNameOnly.add(nKey);
    if (c.pinCode) {
      existingNamePin.add(`${nKey}:::${c.pinCode.trim()}`);
    }
    if (c.gstin) {
      existingGstins.add(c.gstin.trim().toUpperCase());
    }
  }

  const batchCodes = new Map<string, number>();
  const batchNames = new Map<string, number>();

  for (const r of rawRows) {
    const code = (r.customerCode || "").toString().trim().toUpperCase();
    if (code) batchCodes.set(code, (batchCodes.get(code) || 0) + 1);
    const n = (r.name || "").toString().trim().toLowerCase();
    if (n) batchNames.set(n, (batchNames.get(n) || 0) + 1);
  }

  const validatedRows: ValidatedCustomerImportRow[] = [];

  for (let idx = 0; idx < rawRows.length; idx++) {
    const raw = rawRows[idx];
    const rowNumber = raw.rowNumber ?? idx + 1;
    const errors: Record<string, string> = {};
    const warnings: Record<string, string> = {};

    const sno = raw.sno !== undefined && raw.sno !== null ? String(raw.sno).trim() || null : null;
    const rawCode = (raw.customerCode || "").toString().trim().toUpperCase();
    const customerCode = rawCode && !rawCode.startsWith("AUTO") && rawCode !== "NEW" ? rawCode : null;

    const name = (raw.name || "").toString().trim();
    if (!name || name.length < 2) {
      errors.name = "Customer name is required (min 2 chars)";
    }

    const address = (raw.address || "").toString().trim();
    const city = (raw.city || "").toString().trim() || DEFAULT_CITY;
    const stateInfo = resolveIndianState(raw.state ? String(raw.state) : DEFAULT_STATE);
    if (raw.state && !stateInfo.matched) {
      warnings.state = `Unrecognized state "${raw.state}", defaulted state code to ${stateInfo.stateCode}`;
    }

    const rawPin = (raw.pincode !== undefined && raw.pincode !== null ? String(raw.pincode) : "")
      .replace(/\D/g, "")
      .slice(0, 6);
    if (raw.pincode && rawPin && !INDIAN_PIN_REGEX.test(rawPin)) {
      errors.pincode = "Pincode must be 6 digits";
    } else if (!rawPin) {
      warnings.pincode = "Pincode missing";
    }

    const billingParts = [address, city !== DEFAULT_CITY || !address.toLowerCase().includes(city.toLowerCase()) ? city : ""]
      .filter(Boolean);
    const billingAddress = billingParts.join(", ").trim() || `${city}, ${stateInfo.state}`;
    if (billingAddress.length < 5) {
      errors.address = "Address must be at least 5 characters";
    }

    // Mobile: optional in legacy Excel/PDF exports; warn and allow placeholder if absent
    const rawMobile = (raw.primaryMobile !== undefined && raw.primaryMobile !== null ? String(raw.primaryMobile) : "")
      .replace(/\D/g, "")
      .slice(-10);
    let primaryMobile = "0000000000";
    if (rawMobile) {
      if (INDIAN_MOBILE_REGEX.test(rawMobile)) {
        primaryMobile = rawMobile;
      } else {
        warnings.primaryMobile = `Invalid mobile "${rawMobile}" — defaulted to 0000000000`;
      }
    } else {
      warnings.primaryMobile = "Mobile missing — will save as 0000000000 (editable later)";
    }

    const rawType = (raw.customerType || "COMPANY").toString().trim().toUpperCase();
    const customerType: "COMPANY" | "CONTRACTOR" | "INDIVIDUAL" =
      rawType === "CONTRACTOR" || rawType === "INDIVIDUAL" ? rawType : "COMPANY";

    const rawGstin = (raw.gstin || "").toString().trim().toUpperCase();
    let gstin: string | null = null;
    let gstStatus: "REGISTERED" | "UNREGISTERED" | "COMPOSITION" = "UNREGISTERED";
    if (rawGstin) {
      if (INDIAN_GSTIN_REGEX.test(rawGstin)) {
        gstin = rawGstin;
        gstStatus = "REGISTERED";
      } else {
        warnings.gstin = `Invalid GSTIN "${rawGstin}" ignored`;
      }
    } else if ((raw.gstStatus || "").toString().trim().toUpperCase() === "COMPOSITION") {
      gstStatus = "COMPOSITION";
    }

    const rawPan = (raw.pan || "").toString().trim().toUpperCase();
    let pan: string | null = null;
    if (rawPan) {
      if (INDIAN_PAN_REGEX.test(rawPan)) {
        pan = rawPan;
      } else {
        warnings.pan = `Invalid PAN "${rawPan}" ignored`;
      }
    }

    const email = (raw.email || "").toString().trim() || null;
    const openingBalance = raw.openingBalance ? Number(raw.openingBalance) || 0 : 0;
    const notes = (raw.notes || "").toString().trim() || null;

    // Duplicate detection
    const nameKey = name.toLowerCase();
    const isCodeInDb = !!customerCode && existingCodes.has(customerCode);
    const isNamePinInDb = !!nameKey && !!rawPin && existingNamePin.has(`${nameKey}:::${rawPin}`);
    const isNameOnlyInDb = !!nameKey && !rawPin && existingNameOnly.has(nameKey);
    const isGstinInDb = !!gstin && existingGstins.has(gstin);
    const isExistingInDb = isCodeInDb || isNamePinInDb || isNameOnlyInDb || isGstinInDb;

    const isBatchCodeDup = !!customerCode && (batchCodes.get(customerCode) || 0) > 1;
    const isBatchNameDup = !!nameKey && (batchNames.get(nameKey) || 0) > 1;
    const isDuplicate = isExistingInDb || isBatchCodeDup || isBatchNameDup;

    if (isExistingInDb) {
      warnings.duplicate = "Customer already exists in Customer Master";
    } else if (isBatchCodeDup || isBatchNameDup) {
      warnings.duplicate = "Duplicate row within uploaded file";
    }

    validatedRows.push({
      rowNumber,
      sno,
      customerCode,
      name,
      customerType,
      address: address || billingAddress,
      city,
      state: stateInfo.state || DEFAULT_STATE,
      stateCode: stateInfo.stateCode || DEFAULT_STATE_CODE,
      pincode: rawPin,
      billingAddress,
      primaryMobile,
      email,
      gstStatus,
      gstin,
      pan,
      openingBalance,
      notes,
      isValid: Object.keys(errors).length === 0,
      isDuplicate,
      isExistingInDb,
      errors,
      warnings,
    });
  }

  return {
    totalRows: validatedRows.length,
    validRows: validatedRows.filter((r) => r.isValid && !r.isDuplicate).length,
    invalidRows: validatedRows.filter((r) => !r.isValid).length,
    duplicateRows: validatedRows.filter((r) => r.isDuplicate).length,
    warningRows: validatedRows.filter((r) => r.isValid && Object.keys(r.warnings).length > 0).length,
    rows: validatedRows,
  };
}

/**
 * Parses extracted PDF text lines into candidate customer rows.
 * Supports tabular exports (`S.No | Customer Name | Address | City | State | Pincode`)
 * and falls back to DeepSeek AI extraction if configured and deterministic parsing finds < 1 row.
 */
export async function parseCustomerPdfTextToRows(pdfText: string): Promise<RawImportCustomerRow[]> {
  const lines = pdfText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  const deterministicRows: RawImportCustomerRow[] = [];

  for (const line of lines) {
    // Skip obvious header lines
    if (/^(s\.?\s*no|sr\.?\s*no|sno|customer\s*name|sl\.?\s*no)/i.test(line)) {
      continue;
    }

    // 1. Tab or pipe or multi-space separated rows
    const parts = line.includes("\t")
      ? line.split("\t").map((p) => p.trim())
      : line.includes("|")
        ? line.split("|").map((p) => p.trim())
        : line.split(/\s{2,}/).map((p) => p.trim());

    if (parts.length >= 4) {
      let idx = 0;
      let sno: string | null = null;
      if (/^\d{1,4}\.?$/.test(parts[0])) {
        sno = parts[0].replace(".", "");
        idx = 1;
      }

      const remaining = parts.slice(idx).filter(Boolean);
      if (remaining.length >= 2) {
        const pinMatch = line.match(/\b(\d{6})\b/);
        const mobileMatch = line.match(/\b([6-9]\d{9})\b/);
        const gstinMatch = line.match(/\b([0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z])\b/);

        const name = remaining[0];
        const withoutPinOrCodes = remaining
          .slice(1)
          .filter(
            (p) =>
              (!pinMatch || p !== pinMatch[1]) &&
              (!mobileMatch || p !== mobileMatch[1]) &&
              (!gstinMatch || p !== gstinMatch[1])
          );

        const stateCandidate = withoutPinOrCodes.length >= 2 ? withoutPinOrCodes[withoutPinOrCodes.length - 1] : "";
        const cityCandidate = withoutPinOrCodes.length >= 2 ? withoutPinOrCodes[withoutPinOrCodes.length - 2] : "";
        const addressParts =
          withoutPinOrCodes.length >= 3
            ? withoutPinOrCodes.slice(0, withoutPinOrCodes.length - 2)
            : withoutPinOrCodes.slice(0, 1);

        if (name && name.length >= 2 && !/^\d+$/.test(name)) {
          deterministicRows.push({
            rowNumber: deterministicRows.length + 1,
            sno,
            name,
            address: addressParts.join(", "),
            city: cityCandidate,
            state: stateCandidate,
            pincode: pinMatch ? pinMatch[1] : "",
            primaryMobile: mobileMatch ? mobileMatch[1] : "",
            gstin: gstinMatch ? gstinMatch[1] : "",
          });
          continue;
        }
      }
    }

    // 2. Single-line fallback with leading S.No and trailing 6-digit Pincode
    const singleLineMatch = line.match(/^(\d{1,4})\.?\s+(.+?)\s+(\d{6})\s*$/);
    if (singleLineMatch) {
      const [, sno, middle, pincode] = singleLineMatch;
      const commaParts = middle.split(",").map((p) => p.trim()).filter(Boolean);
      if (commaParts.length >= 2) {
        const name = commaParts[0];
        const stateCandidate = commaParts.length >= 3 ? commaParts[commaParts.length - 1] : "";
        const cityCandidate = commaParts.length >= 3 ? commaParts[commaParts.length - 2] : commaParts[1];
        const addressParts = commaParts.length >= 4 ? commaParts.slice(1, commaParts.length - 2) : commaParts.slice(1, 2);
        deterministicRows.push({
          rowNumber: deterministicRows.length + 1,
          sno,
          name,
          address: addressParts.join(", "),
          city: cityCandidate,
          state: stateCandidate,
          pincode,
        });
      }
    }
  }

  if (deterministicRows.length > 0) {
    return deterministicRows;
  }

  // 3. Optional DeepSeek AI fallback for unstructured PDF text
  const apiKey = process.env.DEEPSEEK_API_KEY;
  if (apiKey && pdfText.trim().length > 20) {
    try {
      const baseUrl = (process.env.DEEPSEEK_BASE_URL || "https://api.deepseek.com").replace(/\/+$/, "");
      const res = await fetch(`${baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model: process.env.DEEPSEEK_TEXT_MODEL || "deepseek-chat",
          temperature: 0,
          response_format: { type: "json_object" },
          messages: [
            {
              role: "system",
              content:
                'Extract all customer records from the PDF text into JSON: {"customers":[{"sno":"","name":"","address":"","city":"","state":"","pincode":"","primaryMobile":"","gstin":""}]}. Preserve exact values; leave missing fields as "".',
            },
            {
              role: "user",
              content: pdfText.slice(0, 24000),
            },
          ],
        }),
      });
      if (res.ok) {
        const json = await res.json();
        const content = json.choices?.[0]?.message?.content;
        if (content) {
          const parsed = JSON.parse(content);
          if (Array.isArray(parsed.customers)) {
            return parsed.customers.map((c: any, idx: number) => ({
              rowNumber: idx + 1,
              sno: c.sno ?? null,
              name: c.name ?? "",
              address: c.address ?? "",
              city: c.city ?? "",
              state: c.state ?? "",
              pincode: c.pincode ?? "",
              primaryMobile: c.primaryMobile ?? "",
              gstin: c.gstin ?? "",
            }));
          }
        }
      }
    } catch (err) {
      console.warn("DeepSeek PDF customer extraction fallback failed:", err);
    }
  }

  return [];
}

/**
 * Extracts text from a PDF buffer using unpdf and parses customer rows.
 */
export async function parseCustomerPdfBuffer(buffer: Buffer): Promise<{
  rows: RawImportCustomerRow[];
  rawTextLength: number;
}> {
  const { extractText, getDocumentProxy } = await import("unpdf");
  const pdf = await getDocumentProxy(new Uint8Array(buffer));
  const { text } = await extractText(pdf, { mergePages: true });
  const rows = await parseCustomerPdfTextToRows(text || "");
  return { rows, rawTextLength: (text || "").length };
}

/**
 * Atomically imports validated customer rows into PostgreSQL, generating
 * sequential customer codes and optional default Primary Construction Sites.
 */
export async function executeBulkCustomerImport(
  rawRows: RawImportCustomerRow[],
  options: {
    skipDuplicates?: boolean;
    createDefaultSite?: boolean;
  },
  actor: {
    id: string;
    name: string;
    role: string;
    ipAddress?: string;
  }
) {
  const validation = await validateBulkCustomerRows(rawRows);
  const rowsToImport = validation.rows.filter((r) => {
    if (!r.isValid) return false;
    if (options.skipDuplicates !== false && r.isDuplicate) return false;
    return true;
  });

  if (rowsToImport.length === 0) {
    throw new Error("No valid non-duplicate customer rows available to import.");
  }

  const createdCustomers = await db.$transaction(
    async (tx) => {
      const results: any[] = [];

      for (const row of rowsToImport) {
        const customerCode = row.customerCode || (await generateNextDocumentNumber("CUST", undefined, tx));

        const customer = await tx.customer.create({
          data: {
            customerCode,
            name: row.name,
            customerType: row.customerType,
            legalBusinessName: row.name,
            primaryMobile: row.primaryMobile,
            email: row.email,
            pan: row.pan,
            gstStatus: row.gstStatus,
            gstin: row.gstin,
            billingAddress: row.billingAddress,
            communicationAddress: row.billingAddress,
            state: row.state,
            stateCode: row.stateCode,
            pinCode: row.pincode || null,
            businessType: "COMMERCIAL",
            paymentTermsDays: 30,
            openingBalance: new Prisma.Decimal(row.openingBalance || 0),
            isActive: true,
            notes: row.notes || "Imported via Bulk Customer Import",
          },
        });

        if (options.createDefaultSite !== false) {
          const siteCode = `${customerCode}-S01`;
          await tx.customerSite.create({
            data: {
              customerId: customer.id,
              siteCode,
              siteName: `${row.name} - Primary Site`,
              fullAddress: row.billingAddress,
              state: row.state,
              stateCode: row.stateCode,
              district: row.city || DEFAULT_CITY,
              city: row.city || DEFAULT_CITY,
              pinCode: row.pincode || "600001",
              status: "ACTIVE",
              internalRemarks: "Auto-created during Bulk Customer Import",
            },
          });
        }

        results.push(customer);
      }

      await logAuditEvent(
        {
          userId: actor.id,
          userName: actor.name,
          userRole: actor.role,
          ipAddress: actor.ipAddress,
          action: "CREATE",
          module: "CUSTOMERS",
          entityType: "Customer",
          entityId: results[0]?.id || "BULK_IMPORT",
          afterState: {
            importedCount: results.length,
            skippedDuplicates: validation.duplicateRows,
            createDefaultSite: options.createDefaultSite !== false,
          },
          notes: `Bulk imported ${results.length} customers (${validation.duplicateRows} duplicates skipped).`,
        },
        tx
      );

      return results;
    },
    { maxWait: 15000, timeout: 60000 }
  );

  return {
    importedCount: createdCustomers.length,
    skippedDuplicates: validation.duplicateRows,
    invalidSkipped: validation.invalidRows,
    customers: createdCustomers,
  };
}

// ==============================================================================
// SEPARATE DETAILED SITES & CONTACT UPLOAD (Mode: "SITES")
// Matches existing customers by Code or Name (or creates if missing),
// enriches missing phone/GSTIN/PAN/email, and creates CustomerSite records.
// ==============================================================================

export interface RawImportSiteRow {
  rowNumber?: number;
  sno?: string | number | null;
  customerCode?: string | null;
  customerName?: string | null;
  siteName?: string | null;
  siteCode?: string | null;
  address?: string | null;
  city?: string | null;
  state?: string | null;
  pincode?: string | number | null;
  phone?: string | number | null;
  siteInCharge?: string | null;
  email?: string | null;
  gstin?: string | null;
  pan?: string | null;
}

export interface ValidatedSiteImportRow {
  rowNumber: number;
  sno: string | null;
  customerCode: string | null;
  customerName: string;
  matchedCustomerId: string | null;
  customerMatchStatus: "MATCHED" | "NEW_CUSTOMER";
  siteName: string;
  siteCode: string | null;
  address: string;
  city: string;
  state: string;
  stateCode: string;
  pincode: string;
  phone: string | null;
  siteInCharge: string | null;
  email: string | null;
  gstin: string | null;
  pan: string | null;
  isValid: boolean;
  isDuplicate: boolean;
  errors: Record<string, string>;
  warnings: Record<string, string>;
}

export async function validateBulkCustomerSiteRows(
  rawRows: RawImportSiteRow[],
  tx?: Prisma.TransactionClient
) {
  const runner = tx || db;

  const [existingCustomers, existingSites] = await Promise.all([
    runner.customer.findMany({
      select: { id: true, customerCode: true, name: true },
    }),
    runner.customerSite.findMany({
      select: { id: true, customerId: true, siteName: true, siteCode: true },
    }),
  ]);

  const customerByCode = new Map<string, (typeof existingCustomers)[0]>();
  const customerByName = new Map<string, (typeof existingCustomers)[0]>();
  for (const c of existingCustomers) {
    customerByCode.set(c.customerCode.trim().toUpperCase(), c);
    customerByName.set(c.name.trim().toLowerCase(), c);
  }

  const existingSiteKeys = new Set<string>();
  for (const s of existingSites) {
    existingSiteKeys.add(`${s.customerId}:::${s.siteName.trim().toLowerCase()}`);
  }

  const batchSiteKeys = new Set<string>();
  const validatedRows: ValidatedSiteImportRow[] = [];

  for (let idx = 0; idx < rawRows.length; idx++) {
    const raw = rawRows[idx];
    const rowNumber = raw.rowNumber ?? idx + 1;
    const errors: Record<string, string> = {};
    const warnings: Record<string, string> = {};

    const sno = raw.sno !== undefined && raw.sno !== null ? String(raw.sno).trim() || null : null;
    const customerCode = (raw.customerCode || "").toString().trim().toUpperCase() || null;
    const customerName = (raw.customerName || "").toString().trim();

    if (!customerName && !customerCode) {
      errors.customerName = "Customer Name or Code is required";
    }

    const matchedCustomer =
      (customerCode ? customerByCode.get(customerCode) : undefined) ||
      (customerName ? customerByName.get(customerName.toLowerCase()) : undefined);

    const address = (raw.address || "").toString().trim();
    const city = (raw.city || "").toString().trim() || DEFAULT_CITY;
    const stateInfo = resolveIndianState(raw.state ? String(raw.state) : DEFAULT_STATE);
    const rawPin = (raw.pincode !== undefined && raw.pincode !== null ? String(raw.pincode) : "")
      .replace(/\D/g, "")
      .slice(0, 6);
    if (raw.pincode && rawPin && !INDIAN_PIN_REGEX.test(rawPin)) {
      errors.pincode = "Pincode must be 6 digits";
    }

    const siteName =
      (raw.siteName || "").toString().trim() ||
      (city && customerName ? `${customerName} - ${city} Site` : `${customerName || "Customer"} Site`);
    const fullAddress = [address, city].filter(Boolean).join(", ") || `${city}, ${stateInfo.state}`;
    if (fullAddress.length < 5) {
      errors.address = "Site address must be at least 5 characters";
    }

    const rawPhone = (raw.phone !== undefined && raw.phone !== null ? String(raw.phone) : "")
      .replace(/\D/g, "")
      .slice(-10);
    const phone = rawPhone && INDIAN_MOBILE_REGEX.test(rawPhone) ? rawPhone : null;
    if (raw.phone && rawPhone && !phone) {
      warnings.phone = `Invalid phone "${rawPhone}" ignored`;
    }

    const siteInCharge = (raw.siteInCharge || "").toString().trim() || null;
    const email = (raw.email || "").toString().trim() || null;
    const rawGstin = (raw.gstin || "").toString().trim().toUpperCase();
    const gstin = rawGstin && INDIAN_GSTIN_REGEX.test(rawGstin) ? rawGstin : null;
    const rawPan = (raw.pan || "").toString().trim().toUpperCase();
    const pan = rawPan && INDIAN_PAN_REGEX.test(rawPan) ? rawPan : null;

    const custKey = matchedCustomer ? matchedCustomer.id : `NEW:${customerName.toLowerCase()}`;
    const siteKey = `${custKey}:::${siteName.toLowerCase()}`;
    const isExistingSite = matchedCustomer ? existingSiteKeys.has(siteKey) : false;
    const isBatchDup = batchSiteKeys.has(siteKey);
    batchSiteKeys.add(siteKey);
    const isDuplicate = isExistingSite || isBatchDup;

    if (isExistingSite) {
      warnings.duplicate = "Site already exists for this customer";
    } else if (isBatchDup) {
      warnings.duplicate = "Duplicate site row within file";
    }
    if (!matchedCustomer && customerName) {
      warnings.customer = "Customer not found — will auto-create customer + site";
    }

    validatedRows.push({
      rowNumber,
      sno,
      customerCode: matchedCustomer?.customerCode || customerCode,
      customerName: matchedCustomer?.name || customerName,
      matchedCustomerId: matchedCustomer?.id || null,
      customerMatchStatus: matchedCustomer ? "MATCHED" : "NEW_CUSTOMER",
      siteName,
      siteCode: (raw.siteCode || "").toString().trim().toUpperCase() || null,
      address: fullAddress,
      city,
      state: stateInfo.state || DEFAULT_STATE,
      stateCode: stateInfo.stateCode || DEFAULT_STATE_CODE,
      pincode: rawPin || "600001",
      phone,
      siteInCharge,
      email,
      gstin,
      pan,
      isValid: Object.keys(errors).length === 0,
      isDuplicate,
      errors,
      warnings,
    });
  }

  return {
    totalRows: validatedRows.length,
    validRows: validatedRows.filter((r) => r.isValid && !r.isDuplicate).length,
    invalidRows: validatedRows.filter((r) => !r.isValid).length,
    duplicateRows: validatedRows.filter((r) => r.isDuplicate).length,
    warningRows: validatedRows.filter((r) => r.isValid && Object.keys(r.warnings).length > 0).length,
    rows: validatedRows,
  };
}

export async function executeBulkCustomerSiteImport(
  rawRows: RawImportSiteRow[],
  options: { skipDuplicates?: boolean },
  actor: { id: string; name: string; role: string; ipAddress?: string }
) {
  const validation = await validateBulkCustomerSiteRows(rawRows);
  const rowsToImport = validation.rows.filter((r) => {
    if (!r.isValid) return false;
    if (options.skipDuplicates !== false && r.isDuplicate) return false;
    return true;
  });

  if (rowsToImport.length === 0) {
    throw new Error("No valid non-duplicate site rows available to import.");
  }

  const createdSites = await db.$transaction(
    async (tx) => {
      const results: any[] = [];
      const createdCustomerCache = new Map<string, { id: string; customerCode: string }>();

      for (const row of rowsToImport) {
        let customerId = row.matchedCustomerId;
        let customerCode = row.customerCode;

        if (!customerId) {
          const cacheKey = row.customerName.toLowerCase();
          const cached = createdCustomerCache.get(cacheKey);
          if (cached) {
            customerId = cached.id;
            customerCode = cached.customerCode;
          } else {
            const newCode = customerCode || (await generateNextDocumentNumber("CUST", undefined, tx));
            const newCust = await tx.customer.create({
              data: {
                customerCode: newCode,
                name: row.customerName,
                customerType: "COMPANY",
                legalBusinessName: row.customerName,
                primaryMobile: row.phone || "0000000000",
                email: row.email,
                pan: row.pan,
                gstStatus: row.gstin ? "REGISTERED" : "UNREGISTERED",
                gstin: row.gstin,
                billingAddress: row.address,
                communicationAddress: row.address,
                state: row.state,
                stateCode: row.stateCode,
                pinCode: row.pincode || null,
                businessType: "COMMERCIAL",
                paymentTermsDays: 30,
                isActive: true,
                notes: "Auto-created during Detailed Site Import",
              },
            });
            customerId = newCust.id;
            customerCode = newCust.customerCode;
            createdCustomerCache.set(cacheKey, { id: newCust.id, customerCode: newCust.customerCode });
          }
        } else {
          // Enrich existing customer if phone/email/GSTIN/PAN were missing
          const existing = await tx.customer.findUnique({
            where: { id: customerId },
            select: { primaryMobile: true, email: true, gstin: true, pan: true },
          });
          if (existing) {
            const patch: any = {};
            if (row.phone && (!existing.primaryMobile || existing.primaryMobile === "0000000000")) {
              patch.primaryMobile = row.phone;
            }
            if (row.email && !existing.email) patch.email = row.email;
            if (row.gstin && !existing.gstin) {
              patch.gstin = row.gstin;
              patch.gstStatus = "REGISTERED";
            }
            if (row.pan && !existing.pan) patch.pan = row.pan;
            if (Object.keys(patch).length > 0) {
              await tx.customer.update({ where: { id: customerId }, data: patch });
            }
          }
        }

        const existingCount = await tx.customerSite.count({ where: { customerId } });
        const siteCode =
          row.siteCode || `${customerCode || "CUST"}-S${String(existingCount + 1).padStart(2, "0")}`;

        const site = await tx.customerSite.create({
          data: {
            customerId,
            siteCode,
            siteName: row.siteName,
            fullAddress: row.address,
            state: row.state,
            stateCode: row.stateCode,
            district: row.city || DEFAULT_CITY,
            city: row.city || DEFAULT_CITY,
            pinCode: row.pincode || "600001",
            siteInCharge: row.siteInCharge,
            siteContactDetails: row.phone,
            status: "ACTIVE",
            internalRemarks: "Imported via Bulk Detailed Site Import",
          },
        });

        if (row.siteInCharge && row.phone) {
          await tx.contactPerson.create({
            data: {
              customerId,
              siteId: site.id,
              name: row.siteInCharge,
              mobile: row.phone,
              email: row.email,
              designation: "Site In-Charge",
              contactType: "SITE_INCHARGE",
              isPrimary: existingCount === 0,
              isActive: true,
            },
          });
        }

        results.push(site);
      }

      await logAuditEvent(
        {
          userId: actor.id,
          userName: actor.name,
          userRole: actor.role,
          ipAddress: actor.ipAddress,
          action: "CREATE",
          module: "CUSTOMERS",
          entityType: "CustomerSite",
          entityId: results[0]?.id || "BULK_SITE_IMPORT",
          afterState: { importedSites: results.length, skippedDuplicates: validation.duplicateRows },
          notes: `Bulk imported ${results.length} detailed customer sites & contacts.`,
        },
        tx
      );

      return results;
    },
    { maxWait: 15000, timeout: 60000 }
  );

  return {
    importedCount: createdSites.length,
    skippedDuplicates: validation.duplicateRows,
    invalidSkipped: validation.invalidRows,
    sites: createdSites,
  };
}
