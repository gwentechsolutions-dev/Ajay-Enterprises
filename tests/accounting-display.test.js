import test from "node:test";
import assert from "node:assert/strict";
import { inr, accountingSummary, accountBalance } from "../src/lib/accounting/report-display.ts";

test("Accounting Hub formats the report API decimal fields without losing paise", () => {
  const report = accountingSummary(
    { totalDebitSum: "123456.7", totalCreditSum: "123456.70", isBalanced: true },
    { netProfitOrLoss: "-1200.05" },
    false,
  );
  assert.equal(report.debits, "₹1,23,456.70");
  assert.equal(report.credits, report.debits);
  assert.equal(report.balanced, true);
  assert.equal(report.profit, "-₹1,200.05");
  assert.equal(report.profitLabel, "Operating deficit");
  assert.equal(inr("9007199254740993.01"), "₹9,00,71,99,25,47,40,993.01");
});

test("zero balances and break-even are distinct from unavailable data", () => {
  const zero = accountingSummary(
    { totalDebitSum: "0", totalCreditSum: 0, isBalanced: true },
    { netProfitOrLoss: "0.00" },
    false,
  );
  assert.equal(zero.profit, "₹0.00");
  assert.equal(zero.profitLabel, "Break-even");
  assert.equal(zero.balanced, true);
  assert.equal(accountingSummary(null, null, true).balanceLabel, "Loading…");
  for (const missing of [null, undefined, "", "NaN", Infinity, NaN, "invalid"]) {
    const report = accountingSummary(
      { totalDebitSum: missing, totalCreditSum: "0", isBalanced: true },
      { netProfitOrLoss: missing },
      false,
    );
    assert.equal(report.balanced, null);
    assert.equal(report.balanceLabel, "Unavailable");
    assert.equal(report.profit, "—");
    assert.equal(report.debits, "—");
  }
});

test("a one-paise discrepancy or failed server check cannot display as balanced", () => {
  for (const [credit, flag] of [["500.01", true], ["500.00", false]]) {
    const report = accountingSummary(
      { totalDebitSum: "500", totalCreditSum: credit, isBalanced: flag },
      { netProfitOrLoss: "0.01" },
      false,
    );
    assert.equal(report.balanceLabel, "UNBALANCED");
    assert.equal(report.profitLabel, "Operating surplus");
  }
});

test("balance sheet respects normal and reversed balances", () => {
  const account = { closingDebit: "0", closingCredit: "4321.20" };
  assert.equal(accountBalance(account, "debit"), "-₹4,321.20");
  assert.equal(accountBalance(account, "credit"), "₹4,321.20");
  assert.equal(accountBalance({}, "credit"), "—");
});
