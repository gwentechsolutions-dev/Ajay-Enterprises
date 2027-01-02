export type PaymentCollectionMode = "BANK_ONLY" | "UPI_ONLY" | "BANK_AND_UPI";
export type PaymentDetailsSourceType = "PRIMARY_ACCOUNT" | "SAVED_ACCOUNT" | "ONE_OFF";

export type FrozenPaymentDetails = {
  sourceType: PaymentDetailsSourceType;
  sourceBankAccountId?: string | null;
  label?: string | null;
  paymentMode: PaymentCollectionMode;
  bankName?: string | null;
  accountHolderName?: string | null;
  accountNumber?: string | null;
  ifscCode?: string | null;
  branchName?: string | null;
  accountType?: string | null;
  upiId?: string | null;
  upiMobile?: string | null;
  qrAssetUrl?: string | null;
};

export interface PaymentDetailsRecordLike {
  id?: string | null;
  label?: string | null;
  paymentMode?: string | null;
  bankName?: string | null;
  accountHolderName?: string | null;
  accountNumber?: string | null;
  ifscCode?: string | null;
  branchName?: string | null;
  accountType?: string | null;
  upiId?: string | null;
  upiMobile?: string | null;
  qrAssetUrl?: string | null;
  isPrimary?: boolean | null;
}

export function normalizePaymentMode(mode?: string | null): PaymentCollectionMode {
  if (mode === "BANK_ONLY" || mode === "UPI_ONLY" || mode === "BANK_AND_UPI") {
    return mode;
  }
  return "BANK_AND_UPI";
}

export function freezePaymentDetailsFromBankAccount(
  account: PaymentDetailsRecordLike,
  sourceType?: PaymentDetailsSourceType
): FrozenPaymentDetails {
  return {
    sourceType: sourceType || (account.isPrimary ? "PRIMARY_ACCOUNT" : "SAVED_ACCOUNT"),
    sourceBankAccountId: account.id ?? null,
    label: account.label?.trim() || null,
    paymentMode: normalizePaymentMode(account.paymentMode),
    bankName: account.bankName?.trim() || null,
    accountHolderName: account.accountHolderName?.trim() || null,
    accountNumber: account.accountNumber?.trim() || null,
    ifscCode: account.ifscCode?.trim().toUpperCase() || null,
    branchName: account.branchName?.trim() || null,
    accountType: account.accountType?.trim() || null,
    upiId: account.upiId?.trim() || null,
    upiMobile: account.upiMobile?.trim() || null,
    qrAssetUrl: account.qrAssetUrl?.trim() || null,
  };
}

export function isEligibleForAlternatePaymentDetails(
  taxTreatment: string | null | undefined,
  customerGstStatus: string | null | undefined
): boolean {
  return taxTreatment === "BILL_OF_SUPPLY" && customerGstStatus === "UNREGISTERED";
}

export function formatPaymentAccountLabel(account: PaymentDetailsRecordLike): string {
  const parts: string[] = [];
  if (account.label?.trim()) {
    parts.push(account.label.trim());
  } else if (account.bankName?.trim()) {
    parts.push(account.bankName.trim());
  } else if (account.upiMobile?.trim()) {
    parts.push(`GPay ${account.upiMobile.trim()}`);
  } else if (account.upiId?.trim()) {
    parts.push(account.upiId.trim());
  } else {
    parts.push("Payment Account");
  }

  if (account.accountNumber?.trim()) {
    const tail = account.accountNumber.trim().slice(-4);
    parts.push(`A/C ••••${tail}`);
  }
  if (account.upiMobile?.trim() && !parts[0].includes(account.upiMobile.trim())) {
    parts.push(`GPay ${account.upiMobile.trim()}`);
  } else if (account.upiId?.trim() && !parts[0].includes(account.upiId.trim())) {
    parts.push(account.upiId.trim());
  }

  return parts.join(" · ");
}

export function getPaymentDetailsSummaryParts(details?: FrozenPaymentDetails | null): {
  hasBank: boolean;
  hasUpi: boolean;
  bankLine: string;
  upiLine: string;
} {
  if (!details) {
    return { hasBank: false, hasUpi: false, bankLine: "", upiLine: "" };
  }

  const bankBits: string[] = [];
  if (details.bankName) bankBits.push(`Bank: ${details.bankName}`);
  if (details.accountHolderName) bankBits.push(`A/C Holder: ${details.accountHolderName}`);
  if (details.accountNumber) bankBits.push(`A/C: ${details.accountNumber}`);
  if (details.ifscCode) bankBits.push(`IFSC: ${details.ifscCode}`);
  if (details.branchName) bankBits.push(`Branch: ${details.branchName}`);

  const upiBits: string[] = [];
  if (details.upiMobile) upiBits.push(`GPay / PhonePe: ${details.upiMobile}`);
  if (details.upiId) upiBits.push(`UPI ID: ${details.upiId}`);

  return {
    hasBank: bankBits.length > 0,
    hasUpi: upiBits.length > 0,
    bankLine: bankBits.join(" | "),
    upiLine: upiBits.join(" | "),
  };
}
