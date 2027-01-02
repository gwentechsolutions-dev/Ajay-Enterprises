import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";

const upiIdField = z
  .string()
  .regex(/^[a-zA-Z0-9.\-_]{2,256}@[a-zA-Z]{2,64}$/, "Invalid UPI ID format")
  .optional()
  .nullable()
  .or(z.literal(""));

const paymentDetailsOverrideSchema = z
  .object({
    label: z.string().max(80).optional().nullable(),
    paymentMode: z.enum(["BANK_ONLY", "UPI_ONLY", "BANK_AND_UPI"]).default("UPI_ONLY"),
    bankName: z.string().max(120).optional().nullable(),
    accountHolderName: z.string().max(120).optional().nullable(),
    accountNumber: z.string().max(30).optional().nullable(),
    ifscCode: z.string().max(15).optional().nullable(),
    branchName: z.string().max(120).optional().nullable(),
    upiId: upiIdField,
    upiMobile: z
      .string()
      .regex(/^[6-9]\d{9}$/, "Enter a valid 10-digit GPay / UPI mobile number")
      .optional()
      .nullable()
      .or(z.literal("")),
  })
  .superRefine((data, ctx) => {
    const hasUpi = Boolean(data.upiId?.trim() || data.upiMobile?.trim());
    if (data.paymentMode === "UPI_ONLY" && !hasUpi) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Enter a GPay / UPI mobile number or UPI ID",
        path: ["upiMobile"],
      });
    }
    if (data.paymentMode === "BANK_ONLY" || data.paymentMode === "BANK_AND_UPI") {
      if (!data.bankName?.trim()) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Bank name is required", path: ["bankName"] });
      }
      if (!data.accountHolderName?.trim()) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Account holder name is required", path: ["accountHolderName"] });
      }
      const acc = data.accountNumber?.trim() || "";
      if (!acc || acc.length < 9 || acc.length > 25 || !/^[0-9A-Za-z]+$/.test(acc)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Invalid account number", path: ["accountNumber"] });
      }
      const ifsc = data.ifscCode?.trim().toUpperCase() || "";
      if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Invalid IFSC", path: ["ifscCode"] });
      }
    }
  });

const generateSchema = z
  .object({
    statementId: z.string().uuid(),
    taxTreatment: z.enum(["TAX_INVOICE", "BILL_OF_SUPPLY"]).default("TAX_INVOICE"),
    paymentBankAccountId: z.string().uuid().optional().nullable(),
    paymentDetailsOverride: paymentDetailsOverrideSchema.optional().nullable(),
  })
  .refine((d) => !(d.paymentBankAccountId && d.paymentDetailsOverride), {
    message: "Cannot supply both saved account and one-off override",
  });

function isEligibleForAlternatePaymentDetails(taxTreatment, customerGstStatus) {
  return taxTreatment === "BILL_OF_SUPPLY" && customerGstStatus === "UNREGISTERED";
}

function maskAccountNumber(acc) {
  if (!acc) return "";
  if (acc.length < 5) return acc;
  return "••••••••" + acc.slice(-4);
}

describe("Bill of Supply alternate payment details rules", () => {
  it("allows alternate payment details only for BILL_OF_SUPPLY + UNREGISTERED customers", () => {
    assert.equal(isEligibleForAlternatePaymentDetails("BILL_OF_SUPPLY", "UNREGISTERED"), true);
    assert.equal(isEligibleForAlternatePaymentDetails("TAX_INVOICE", "UNREGISTERED"), false);
    assert.equal(isEligibleForAlternatePaymentDetails("BILL_OF_SUPPLY", "REGISTERED"), false);
    assert.equal(isEligibleForAlternatePaymentDetails("BILL_OF_SUPPLY", "COMPOSITION"), false);
    assert.equal(isEligibleForAlternatePaymentDetails("TAX_INVOICE", "REGISTERED"), false);
  });

  it("accepts UPI_ONLY one-off GPay mobile without requiring bank details", () => {
    const res = generateSchema.safeParse({
      statementId: "e0000000-0000-4000-8000-000000000001",
      taxTreatment: "BILL_OF_SUPPLY",
      paymentDetailsOverride: {
        paymentMode: "UPI_ONLY",
        upiMobile: "9876543210",
      },
    });
    assert.equal(res.success, true);
  });

  it("rejects UPI_ONLY when neither GPay number nor UPI ID is provided", () => {
    const res = generateSchema.safeParse({
      statementId: "e0000000-0000-4000-8000-000000000001",
      taxTreatment: "BILL_OF_SUPPLY",
      paymentDetailsOverride: {
        paymentMode: "UPI_ONLY",
      },
    });
    assert.equal(res.success, false);
  });

  it("rejects BANK_ONLY override with invalid IFSC or missing bank fields", () => {
    const res = generateSchema.safeParse({
      statementId: "e0000000-0000-4000-8000-000000000001",
      taxTreatment: "BILL_OF_SUPPLY",
      paymentDetailsOverride: {
        paymentMode: "BANK_ONLY",
        bankName: "ICICI Bank",
        accountHolderName: "Ajay Enterprises",
        accountNumber: "123456789012",
        ifscCode: "BADIFSC",
      },
    });
    assert.equal(res.success, false);
  });

  it("rejects passing both saved paymentBankAccountId and one-off paymentDetailsOverride", () => {
    const res = generateSchema.safeParse({
      statementId: "e0000000-0000-4000-8000-000000000001",
      taxTreatment: "BILL_OF_SUPPLY",
      paymentBankAccountId: "e0000000-0000-4000-8000-000000000002",
      paymentDetailsOverride: {
        paymentMode: "UPI_ONLY",
        upiId: "alt@okaxis",
      },
    });
    assert.equal(res.success, false);
  });

  it("safely masks nullable account numbers for UPI-only records", () => {
    assert.equal(maskAccountNumber(null), "");
    assert.equal(maskAccountNumber(undefined), "");
    assert.equal(maskAccountNumber(""), "");
    assert.equal(maskAccountNumber("123456789012"), "••••••••9012");
  });
});
