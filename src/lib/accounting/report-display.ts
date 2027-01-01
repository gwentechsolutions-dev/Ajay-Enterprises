// Prisma decimals arrive as strings. Keep the full paise value even above Number.MAX_SAFE_INTEGER.
export function paise(value: unknown): bigint | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(String(value));
  if (!match) return null;
  return BigInt(match[1] + match[2] + (match[3] ?? "").padEnd(2, "0"));
}

export function display(amount: bigint | null) {
  if (amount === null) return "—";
  const absolute = amount < 0n ? -amount : amount;
  const rupees = (absolute / 100n).toLocaleString("en-IN");
  const fraction = String(absolute % 100n).padStart(2, "0");
  return (amount < 0n ? "-₹" : "₹") + rupees + "." + fraction;
}

export function inr(value: unknown) {
  return display(paise(value));
}

type ClosingBalance = { closingDebit: unknown; closingCredit: unknown };

export function accountBalance(row: ClosingBalance, normalSide: "debit" | "credit") {
  const debit = paise(row.closingDebit);
  const credit = paise(row.closingCredit);
  if (debit === null || credit === null) return "—";
  return display(normalSide === "debit" ? debit - credit : credit - debit);
}

export function accountingSummary(
  trial: { totalDebitSum: unknown; totalCreditSum: unknown; isBalanced: boolean } | null,
  pnl: { netProfitOrLoss: unknown } | null,
  loading: boolean,
) {
  const debit = paise(trial?.totalDebitSum);
  const credit = paise(trial?.totalCreditSum);
  const profit = paise(pnl?.netProfitOrLoss);
  const unavailable = loading ? "Loading…" : "Unavailable";
  const balanced =
    debit === null || credit === null || typeof trial?.isBalanced !== "boolean"
      ? null
      : trial.isBalanced && debit === credit;
  return {
    debits: display(debit),
    credits: display(credit),
    balanced,
    balanceLabel:
      balanced === null ? unavailable : balanced ? "BALANCED (Σ Debits == Σ Credits)" : "UNBALANCED",
    profit: display(profit),
    profitLabel:
      profit === null
        ? unavailable
        : profit === 0n
          ? "Break-even"
          : profit > 0n
            ? "Operating surplus"
            : "Operating deficit",
    profitClass:
      profit === null || profit === 0n
        ? "text-slate-600"
        : profit > 0n
          ? "text-emerald-600"
          : "text-rose-600",
  };
}
