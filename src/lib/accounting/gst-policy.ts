import { INDIAN_STATES } from "@/lib/constants/geo-locations";
import { db } from "@/lib/db";
import { indiaDay } from "./calendar";
import { z } from "zod";

export const categories = [
  "RENTAL",
  "DAMAGE_CHARGE",
  "MISSING_CHARGE",
  "TRANSPORT",
  "SALES",
  "LABOUR",
  "SCRAP",
  "SERVICE",
  "DEPOSIT",
  "OTHER",
] as const;
export const ruleSchema = z
  .object({
    category: z.enum(categories),
    code: z.string().regex(/^\d{4}(?:\d{2}){0,2}$/),
    description: z.string().trim().min(3).max(160),
    rate: z.string().regex(/^\d{1,2}(\.\d{1,2})?$/),
    treatment: z.enum(["TAXABLE", "EXEMPT", "NIL", "NON_GST", "REVERSE_CHARGE"]),
    basis: z.enum(["RECIPIENT", "SITE", "SUPPLIER"]),
    effective: z.string().date(),
    credit: z.enum(["REVIEW", "ELIGIBLE", "BLOCKED"]),
  })
  .refine(
    (v) => (v.treatment === "TAXABLE" ? Number(v.rate) > 0 : v.rate === "0"),
    "Check rate against treatment",
  );

export function validId(id: string) {
  if (!/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(id)) return false;
  const alphabet = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const n = alphabet.indexOf(id[i]) * (1 + (i % 2));
    sum += Math.floor(n / 36) + (n % 36);
  }
  return alphabet[(36 - (sum % 36)) % 36] === id[14];
}
export async function companyInfo(client: Pick<typeof db, "companyProfile" | "auditEvent"> = db) {
  const c = await client.companyProfile.findFirst({ include: { addresses: true } });
  const address =
    c?.addresses.find((a) => a.addressType === "REGISTERED") ?? c?.addresses.find((a) => a.isDefaultBilling);
  const gstin = c?.gstin?.trim().toUpperCase() || "";
  const missing = [];
  if (!validId(gstin)) missing.push("valid GSTIN");
  if (!c?.pan || c.pan !== gstin.slice(2, 12)) missing.push("matching PAN");
  if (!c?.gstLegalName?.trim()) missing.push("GST certificate legal name");
  if (
    !c?.gstState ||
    c.gstStateCode !== gstin.slice(0, 2) ||
    !INDIAN_STATES.some(
      (v) => v.code === c.gstStateCode && v.name.toLowerCase() === c.gstState?.trim().toLowerCase(),
    )
  )
    missing.push("GST state and code");
  if (!address || address.stateCode !== c?.gstStateCode || !/^\d{6}$/.test(address.pinCode))
    missing.push("registered or billing address with matching state and PIN");
  if (!c?.gstRegistrationDate) missing.push("registration date");
  const testing = c?.testingMode ?? true;
  const staging =
    testing &&
    !!(await client.auditEvent.findFirst({
      where: { entityType: "InventraHandoverResetV1" },
      select: { id: true },
    }));
  const sandbox = testing && !staging;
  const defaults =
    sandbox && Array.isArray(c?.testingRules)
      ? c.testingRules.flatMap((v) => {
          const parsed = ruleSchema.safeParse(v);
          return parsed.success ? [parsed.data] : [];
        })
      : [];
  return {
    testing,
    staging,
    defaults,
    registration: sandbox ? "TEST:" + c?.id : gstin,
    gstin,
    missing,
    legalName: c?.gstLegalName || (sandbox ? c?.legalName : "") || "",
    state: c?.gstState || "",
    code: c?.gstStateCode || (sandbox ? address?.stateCode : "") || "",
    type: c?.gstType,
    date: c?.gstRegistrationDate ? indiaDay(c.gstRegistrationDate) : "",
    address: address
      ? [
          address.addressLine1,
          address.addressLine2,
          address.areaLocality,
          address.city,
          address.state,
          address.pinCode,
        ]
          .filter(Boolean)
          .join(", ")
      : "",
  };
}

export async function invoicePolicy(
  date: Date,
  customer: {
    gstin: string | null;
    gstStatus: string;
    stateCode: string;
    name: string;
    billingAddress: string;
  },
  sites: string[],
  categories: string[],
  bill: boolean,
) {
  const issuer = await companyInfo();
  const fail = (reason: string): never => {
    throw new Error("GST review required: " + reason);
  };
  if (issuer.staging) fail("Complete live setup in Company Settings after handover reset");
  if (!INDIAN_STATES.some((v) => v.code === issuer.code)) fail("Set the supplier state code");
  if (!issuer.testing && issuer.missing.length) fail("Company Profile needs " + issuer.missing.join(", "));
  if (!issuer.testing && issuer.date > indiaDay(date)) fail("Invoice predates registration");
  if (!issuer.testing && issuer.type !== "REGULAR" && !(issuer.type === "COMPOSITION" && bill))
    fail("Check supplier registration and document type");
  const recipient = customer.gstin?.trim().toUpperCase() || "";
  if (
    (recipient || customer.gstStatus === "REGISTERED" || customer.gstStatus === "COMPOSITION") &&
    !issuer.testing &&
    !validId(recipient)
  )
    fail("Correct customer GSTIN");
  const records = await db.gstRecord.findMany({
    where: { registration: issuer.registration, kind: { in: ["RULE", "CONFIG"] } },
    orderBy: { createdAt: "desc" },
  });
  const config = records.find((r) => r.kind === "CONFIG")?.payload as any;
  if (!issuer.testing && !config) fail("Complete GST settings with your CA");
  const rules = records
    .filter((r) => r.kind === "RULE")
    .map((r) => ruleSchema.parse(r.payload))
    .concat(issuer.defaults)
    .filter((r) => r.effective <= indiaDay(date))
    .sort((a, b) => b.effective.localeCompare(a.effective));
  const used = [...new Set(categories)].map(
    (category) => rules.find((r) => r.category === category) ?? fail("Set an effective rule for " + category),
  );
  const positions = new Set<string>();
  for (const rule of used) {
    if (["NIL", "EXEMPT", "NON_GST"].includes(rule.treatment) !== bill)
      fail("Choose the correct tax document or separate mixed supplies");
    const states =
      rule.basis === "SITE"
        ? sites
        : [rule.basis === "SUPPLIER" ? issuer.code : recipient.slice(0, 2) || customer.stateCode];
    if (!states.length) fail("Site state required");
    for (const state of states) positions.add(state);
  }
  const placeOfSupply = [...positions][0];
  if (positions.size !== 1 || !INDIAN_STATES.some((v) => v.code === placeOfSupply))
    fail("Separate invoices by place of supply");
  if (new Set(used.map((r) => r.treatment)).size !== 1) fail("Separate invoices by tax treatment");
  const reverseCharge = used[0].treatment === "REVERSE_CHARGE";
  return {
    issuer: { ...issuer, defaults: undefined },
    testing: issuer.testing,
    recipient,
    recipientName: customer.name,
    recipientAddress: customer.billingAddress,
    placeOfSupply,
    isInterState: placeOfSupply !== issuer.code,
    supplierStateCode: issuer.code,
    ruleApplied: used.map((r) => r.basis).join(", "),
    rules: used,
    reverseCharge,
    eInvoiceReview: !issuer.testing && !!recipient && !bill && config.einvoice !== "EXEMPT",
  };
}
