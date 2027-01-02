import { describe, it } from "node:test";
import assert from "node:assert/strict";

const STATUTORY_TAX_PREFIXES = {
  INV_RENTAL: "AEI/",
  SALES_INV: "AES/",
  HIRING_INV: "AEH/",
  SERVICE_INV: "AERV/",
  CREDIT_NOTE: "AE/CN/",
  DEBIT_NOTE: "AEDN/",
};

function buildSampleNumber(defaultPrefix, fiscalYear = "2026-27", counter = 1, padding = 4) {
  const shortFy = fiscalYear.includes("-") ? fiscalYear.slice(-5) : fiscalYear;
  return `${defaultPrefix}${shortFy}/${String(counter).padStart(padding, "0")}`;
}

function validateStatutoryDocumentNumber(formatted) {
  if (formatted.length > 16) return false;
  return /^[A-Za-z0-9/-]+$/.test(formatted);
}

const ONES = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];
function twoDigits(n) {
  if (n < 20) return ONES[n];
  return n % 10 > 0 ? `${TENS[Math.floor(n / 10)]}-${ONES[n % 10]}` : TENS[Math.floor(n / 10)];
}
function threeDigits(n) {
  const h = Math.floor(n / 100);
  const r = n % 100;
  if (h > 0 && r > 0) return `${ONES[h]} Hundred ${twoDigits(r)}`;
  if (h > 0) return `${ONES[h]} Hundred`;
  return twoDigits(r);
}
function intWords(num) {
  if (num === 0) return "Zero";
  const parts = [];
  let rem = Math.floor(num);
  const cr = Math.floor(rem / 10000000);
  if (cr > 0) { parts.push(`${intWords(cr)} Crore`); rem %= 10000000; }
  const lk = Math.floor(rem / 100000);
  if (lk > 0) { parts.push(`${twoDigits(lk)} Lakh`); rem %= 100000; }
  const th = Math.floor(rem / 1000);
  if (th > 0) { parts.push(`${twoDigits(th)} Thousand`); rem %= 1000; }
  if (rem > 0) parts.push(threeDigits(rem));
  return parts.join(" ");
}
function amountToIndianWords(val) {
  const totalPaise = Math.round(Math.abs(Number(val || 0)) * 100);
  const rupees = Math.floor(totalPaise / 100);
  const paise = totalPaise % 100;
  return paise > 0
    ? `Rupees ${intWords(rupees)} and ${twoDigits(paise)} Paise Only`
    : `Rupees ${intWords(rupees)} Only`;
}

describe("CGST Rule 46(b) statutory invoice numbering", () => {
  it("generates default statutory invoice & note numbers strictly <= 16 characters", () => {
    for (const [docType, prefix] of Object.entries(STATUTORY_TAX_PREFIXES)) {
      const sample = buildSampleNumber(prefix, "2026-27", 9999, 4);
      assert.equal(
        validateStatutoryDocumentNumber(sample),
        true,
        `${docType} produced invalid number "${sample}" (len=${sample.length})`
      );
    }
  });

  it("rejects legacy numbers exceeding 16 characters", () => {
    assert.equal(validateStatutoryDocumentNumber("AE/INV/26-27/0001"), false);
    assert.equal(validateStatutoryDocumentNumber("AE/INV-S/26-27/0001"), false);
    assert.equal(validateStatutoryDocumentNumber("AE/INV-SRV/26-27/0001"), false);
    assert.equal(validateStatutoryDocumentNumber("AE/DN-ADJ/26-27/0001"), false);
  });
});

describe("Indian currency amount-to-words conversion", () => {
  it("formats zero, rupees, paise, lakhs, and crores cleanly", () => {
    assert.equal(amountToIndianWords(0), "Rupees Zero Only");
    assert.equal(amountToIndianWords(125450.5), "Rupees One Lakh Twenty-Five Thousand Four Hundred Fifty and Fifty Paise Only");
    assert.equal(amountToIndianWords(10000000), "Rupees One Crore Only");
    assert.equal(amountToIndianWords("45000.00"), "Rupees Forty-Five Thousand Only");
  });
});
