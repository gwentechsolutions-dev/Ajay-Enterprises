const ONES = [
  "",
  "One",
  "Two",
  "Three",
  "Four",
  "Five",
  "Six",
  "Seven",
  "Eight",
  "Nine",
  "Ten",
  "Eleven",
  "Twelve",
  "Thirteen",
  "Fourteen",
  "Fifteen",
  "Sixteen",
  "Seventeen",
  "Eighteen",
  "Nineteen",
];

const TENS = [
  "",
  "",
  "Twenty",
  "Thirty",
  "Forty",
  "Fifty",
  "Sixty",
  "Seventy",
  "Eighty",
  "Ninety",
];

function twoDigitsToWords(n: number): string {
  if (n < 20) return ONES[n];
  const t = Math.floor(n / 10);
  const o = n % 10;
  return o > 0 ? `${TENS[t]}-${ONES[o]}` : TENS[t];
}

function threeDigitsToWords(n: number): string {
  const h = Math.floor(n / 100);
  const rem = n % 100;
  if (h > 0 && rem > 0) return `${ONES[h]} Hundred ${twoDigitsToWords(rem)}`;
  if (h > 0) return `${ONES[h]} Hundred`;
  return twoDigitsToWords(rem);
}

function integerToIndianWords(num: number): string {
  if (num === 0) return "Zero";

  const parts: string[] = [];
  let remaining = Math.floor(num);

  const crore = Math.floor(remaining / 10000000);
  if (crore > 0) {
    parts.push(`${integerToIndianWords(crore)} Crore`);
    remaining %= 10000000;
  }

  const lakh = Math.floor(remaining / 100000);
  if (lakh > 0) {
    parts.push(`${twoDigitsToWords(lakh)} Lakh`);
    remaining %= 100000;
  }

  const thousand = Math.floor(remaining / 1000);
  if (thousand > 0) {
    parts.push(`${twoDigitsToWords(thousand)} Thousand`);
    remaining %= 1000;
  }

  if (remaining > 0) {
    parts.push(threeDigitsToWords(remaining));
  }

  return parts.join(" ");
}

/**
 * Converts a monetary amount (INR) into formal Indian numbering words
 * using integer paise arithmetic to avoid floating-point drift.
 */
export function amountToIndianWords(amount: number | string | { toString(): string } | null | undefined): string {
  const numeric = Number(amount?.toString() ?? 0);
  if (!Number.isFinite(numeric)) return "Rupees Zero Only";

  const isNegative = numeric < 0;
  const totalPaise = Math.round(Math.abs(numeric) * 100);
  const rupees = Math.floor(totalPaise / 100);
  const paise = totalPaise % 100;

  const prefix = isNegative ? "Minus Rupees " : "Rupees ";
  const rupeesWords = integerToIndianWords(rupees);

  if (paise > 0) {
    return `${prefix}${rupeesWords} and ${twoDigitsToWords(paise)} Paise Only`;
  }
  return `${prefix}${rupeesWords} Only`;
}
