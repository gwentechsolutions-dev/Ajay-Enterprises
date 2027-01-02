import { z } from "zod";
import {
  IndianMobileSchema,
  OptionalIndianMobileSchema,
  OptionalIndianPANSchema,
  OptionalIndianGSTINSchema,
  IndianIFSCCodeSchema,
  IndianPinCodeSchema,
} from "./common";

export const companyProfileSchema = z.object({
  legalName: z.string().min(2, "Legal business name is required"),
  tradeName: z.string().min(2, "Trade name is required"),
  entityType: z.enum(["PROPRIETORSHIP", "PARTNERSHIP", "PVT_LTD", "LTD", "LLP", "OTHER"]),
  establishmentDate: z.string().optional().or(z.literal("")),
  businessCategory: z.string().optional().or(z.literal("")),
  description: z.string().optional().or(z.literal("")),
  website: z.string().url("Invalid website URL").optional().or(z.literal("")),
  primaryMobile: IndianMobileSchema,
  alternateMobile: OptionalIndianMobileSchema,
  whatsappNumber: IndianMobileSchema,
  officialEmail: z.string().email("Invalid official email address"),
  alternateEmail: z.string().email("Invalid alternate email").optional().or(z.literal("")),
  contactPerson: z.string().min(2, "Contact person name is required"),
  telephone: z.string().optional().or(z.literal("")),
  pan: OptionalIndianPANSchema,
  gstin: OptionalIndianGSTINSchema,
  gstLegalName: z.string().optional().or(z.literal("")),
  gstTradeName: z.string().optional().or(z.literal("")),
  gstType: z.enum(["REGULAR", "COMPOSITION", "UNREGISTERED"]).default("REGULAR"),
  gstState: z.string().optional().or(z.literal("")),
  gstStateCode: z.string().max(2, "State code must be 2 digits (e.g. 29)").optional().or(z.literal("")),
  gstRegistrationDate: z.string().optional().or(z.literal("")),
  logoAssetUrl: z.string().optional().or(z.literal("")),
});

export type CompanyProfileInput = z.infer<typeof companyProfileSchema>;

export const companyAddressSchema = z.object({
  addressType: z.enum(["REGISTERED", "HEAD_OFFICE", "BILLING", "CORRESPONDENCE", "YARD"]),
  addressLine1: z.string().min(3, "Address line 1 is required"),
  addressLine2: z.string().optional().or(z.literal("")),
  areaLocality: z.string().optional().or(z.literal("")),
  city: z.string().min(2, "City is required"),
  district: z.string().min(2, "District is required"),
  state: z.string().min(2, "State is required"),
  stateCode: z.string().length(2, "State code must be 2 digits (e.g. 29 for Karnataka)"),
  pinCode: IndianPinCodeSchema,
  country: z.string().default("India"),
  isDefaultBilling: z.boolean().default(false),
  isDefaultCorrespondence: z.boolean().default(false),
});

export type CompanyAddressInput = z.infer<typeof companyAddressSchema>;

const upiIdField = z
  .string()
  .regex(/^[a-zA-Z0-9.\-_]{2,256}@[a-zA-Z]{2,64}$/, "Invalid UPI ID format (e.g. ajay@okaxis)")
  .optional()
  .or(z.literal(""));

const bankAccountBaseSchema = z.object({
  label: z.string().max(80, "Label too long").optional().or(z.literal("")),
  paymentMode: z.enum(["BANK_ONLY", "UPI_ONLY", "BANK_AND_UPI"]).default("BANK_AND_UPI"),
  bankName: z.string().optional().or(z.literal("")),
  accountHolderName: z.string().optional().or(z.literal("")),
  accountNumber: z.string().optional().or(z.literal("")),
  confirmAccountNumber: z.string().optional().or(z.literal("")),
  ifscCode: z.string().optional().or(z.literal("")),
  branchName: z.string().optional().or(z.literal("")),
  accountType: z.enum(["CURRENT", "SAVINGS", "OVERDRAFT"]).default("CURRENT"),
  upiId: upiIdField,
  upiMobile: OptionalIndianMobileSchema,
  qrAssetUrl: z.string().optional().or(z.literal("")),
  isPrimary: z.boolean().default(false),
  isActive: z.boolean().default(true),
});

function validateBankAccountConditional(
  data: z.infer<typeof bankAccountBaseSchema>,
  ctx: z.RefinementCtx,
  requireConfirm: boolean
) {
  const bankRequired = data.paymentMode !== "UPI_ONLY";
  const hasUpi = Boolean(data.upiId?.trim() || data.upiMobile?.trim());

  if (data.paymentMode === "UPI_ONLY" && !hasUpi) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "Provide a GPay / UPI mobile number or a UPI ID",
      path: ["upiMobile"],
    });
  }

  if (bankRequired) {
    if (!data.bankName || data.bankName.trim().length < 2) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Bank name is required",
        path: ["bankName"],
      });
    }
    if (!data.accountHolderName || data.accountHolderName.trim().length < 2) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Account holder name is required",
        path: ["accountHolderName"],
      });
    }
    const acc = data.accountNumber?.trim() || "";
    if (!acc || acc.length < 9 || acc.length > 25 || !/^[0-9A-Za-z]+$/.test(acc)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Account number must be 9-25 alphanumeric characters",
        path: ["accountNumber"],
      });
    }
    if (requireConfirm && acc !== (data.confirmAccountNumber?.trim() || "")) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Account numbers do not match",
        path: ["confirmAccountNumber"],
      });
    }
    const ifsc = data.ifscCode?.trim().toUpperCase() || "";
    if (!IndianIFSCCodeSchema.safeParse(ifsc).success) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Enter a valid 11-character IFSC code (e.g. HDFC0001234)",
        path: ["ifscCode"],
      });
    }
  } else if (data.ifscCode?.trim()) {
    const ifsc = data.ifscCode.trim().toUpperCase();
    if (!IndianIFSCCodeSchema.safeParse(ifsc).success) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Enter a valid 11-character IFSC code (e.g. HDFC0001234)",
        path: ["ifscCode"],
      });
    }
  }
}

export const bankAccountSchema = bankAccountBaseSchema.superRefine((data, ctx) =>
  validateBankAccountConditional(data, ctx, true)
);

export const bankAccountPatchSchema = z.object({
  id: z.string().uuid("Valid account ID is required"),
  label: z.string().max(80).optional().or(z.literal("")),
  paymentMode: z.enum(["BANK_ONLY", "UPI_ONLY", "BANK_AND_UPI"]).optional(),
  bankName: z.string().optional().or(z.literal("")),
  accountHolderName: z.string().optional().or(z.literal("")),
  accountNumber: z.string().optional().or(z.literal("")),
  ifscCode: z.string().optional().or(z.literal("")),
  branchName: z.string().optional().or(z.literal("")),
  accountType: z.enum(["CURRENT", "SAVINGS", "OVERDRAFT"]).optional(),
  upiId: upiIdField,
  upiMobile: OptionalIndianMobileSchema,
  qrAssetUrl: z.string().optional().or(z.literal("")),
  isPrimary: z.boolean().optional(),
  isActive: z.boolean().optional(),
});

export type BankAccountInput = z.infer<typeof bankAccountSchema>;
export type BankAccountPatchInput = z.infer<typeof bankAccountPatchSchema>;

export const signatorySchema = z.object({
  name: z.string().min(2, "Signatory full name is required"),
  designation: z.string().min(2, "Designation is required (e.g. Proprietor, Managing Partner)"),
  signatureAssetUrl: z.string().min(1, "Signature image upload is required"),
  stampAssetUrl: z.string().optional().or(z.literal("")),
  isDefault: z.boolean().default(false),
  isActive: z.boolean().default(true),
  validFrom: z.string().min(1, "Valid from date is required"),
  validUntil: z.string().optional().or(z.literal("")),
});

export type SignatoryInput = z.infer<typeof signatorySchema>;

