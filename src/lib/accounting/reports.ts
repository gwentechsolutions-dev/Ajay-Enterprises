import {companyInfo} from "./gst-policy";
import {outwardGroup} from "./gst-reconcile";
import { boundary, months, indiaDay } from "./calendar";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { getCurrentFiscalYear } from "@/lib/document-series";

// ==============================================================================
// INVENTRA: FINANCIAL REPORTING & STATUTORY GST ENGINE
// Operating Business: AJAY ENTERPRISES | Base State: Tamil Nadu (33)
// ==============================================================================

/**
 * 1. Trial Balance Report
 * Reconciles closing debit and credit balances for all Chart of Accounts.
 */
export async function getTrialBalance(asOfDate?: Date | string, fiscalYear?: string) {
  const targetDate = asOfDate ? boundary(asOfDate, true) : new Date();
  const fy = fiscalYear || getCurrentFiscalYear(targetDate);
  const through = fiscalYear && targetDate > months(fy)[11].endDate ? months(fy)[11].endDate : targetDate;

  const accounts = await db.chartOfAccount.findMany({
    where: { OR: [{ isActive: true }, { journalLines: { some: {} } }] },
    orderBy: { accountCode: "asc" },
  });

  const lines = await db.journalEntryLine.findMany({
    where: {
      journalEntry: {
        status: { in: ["POSTED", "REVERSED"] },
        postingDate: { lte: through },
      },
    },
    include: {
      account: true,
    },
  });

  let totalDebitSum = new Prisma.Decimal(0);
  let totalCreditSum = new Prisma.Decimal(0);

  const reportItems = accounts.map((acc) => {
    const accLines = lines.filter((l) => l.accountId === acc.id);
    const lineDebits = accLines.reduce(
      (sum, l) => sum.plus(new Prisma.Decimal(l.debitAmount)),
      new Prisma.Decimal(0),
    );
    const lineCredits = accLines.reduce(
      (sum, l) => sum.plus(new Prisma.Decimal(l.creditAmount)),
      new Prisma.Decimal(0),
    );

    // Calculate closing balance
    let closingDebit = new Prisma.Decimal(0);
    let closingCredit = new Prisma.Decimal(0);

    if (acc.accountCategory === "ASSET" || acc.accountCategory === "EXPENSE") {
      const net = lineDebits.minus(lineCredits);
      if (net.gte(0)) {
        closingDebit = net;
      } else {
        closingCredit = net.abs();
      }
    } else {
      const net = lineCredits.minus(lineDebits);
      if (net.gte(0)) {
        closingCredit = net;
      } else {
        closingDebit = net.abs();
      }
    }

    totalDebitSum = totalDebitSum.plus(closingDebit);
    totalCreditSum = totalCreditSum.plus(closingCredit);

    return {
      accountId: acc.id,
      accountCode: acc.accountCode,
      accountName: acc.accountName,
      accountCategory: acc.accountCategory,
      totalDebits: lineDebits,
      totalCredits: lineCredits,
      closingDebit,
      closingCredit,
    };
  });

  const difference = totalDebitSum.minus(totalCreditSum).abs();
  const isBalanced = difference.isZero() || difference.equals(new Prisma.Decimal(0));

  return {
    asOfDate: through,
    fiscalYear: fy,
    items: reportItems,
    totalDebitSum,
    totalCreditSum,
    difference,
    isBalanced,
  };
}

/**
 * 2. Profit & Loss Statement (Income Statement)
 */
export async function getProfitAndLoss(startDate?: Date | string, endDate?: Date | string) {
  const end = endDate ? boundary(endDate, true) : new Date();
  const start = startDate ? boundary(startDate) : months(getCurrentFiscalYear(end))[0].startDate;
  if (!(start <= end)) throw new Error("Invalid reporting interval");

  const lines = await db.journalEntryLine.findMany({
    where: {
      journalEntry: {
        status: { in: ["POSTED", "REVERSED"] },
        journalType: { not: "YEAR_END_CLOSING" },
        postingDate: { gte: start, lte: end },
      },
      account: {
        accountCategory: { in: ["INCOME", "EXPENSE"] },
      },
    },
    include: {
      account: true,
    },
  });

  const incomeMap: Record<string, { code: string; name: string; amount: Prisma.Decimal }> = {};
  const expenseMap: Record<string, { code: string; name: string; amount: Prisma.Decimal }> = {};

  let totalIncome = new Prisma.Decimal(0);
  let totalExpenses = new Prisma.Decimal(0);

  for (const l of lines) {
    const acc = l.account;
    if (acc.accountCategory === "INCOME") {
      // Income increases on Credit
      const net = new Prisma.Decimal(l.creditAmount).minus(new Prisma.Decimal(l.debitAmount));
      if (!incomeMap[acc.id]) {
        incomeMap[acc.id] = { code: acc.accountCode, name: acc.accountName, amount: new Prisma.Decimal(0) };
      }
      incomeMap[acc.id].amount = incomeMap[acc.id].amount.plus(net);
      totalIncome = totalIncome.plus(net);
    } else if (acc.accountCategory === "EXPENSE") {
      // Expense increases on Debit
      const net = new Prisma.Decimal(l.debitAmount).minus(new Prisma.Decimal(l.creditAmount));
      if (!expenseMap[acc.id]) {
        expenseMap[acc.id] = { code: acc.accountCode, name: acc.accountName, amount: new Prisma.Decimal(0) };
      }
      expenseMap[acc.id].amount = expenseMap[acc.id].amount.plus(net);
      totalExpenses = totalExpenses.plus(net);
    }
  }

  const netProfitOrLoss = totalIncome.minus(totalExpenses);

  return {
    periodStart: start,
    periodEnd: end,
    incomeAccounts: Object.values(incomeMap),
    expenseAccounts: Object.values(expenseMap),
    totalIncome,
    totalExpenses,
    netProfitOrLoss,
    isProfit: netProfitOrLoss.gte(0),
  };
}

/**
 * 3. Balance Sheet
 * Assets = Liabilities + Equity (including current period Net Profit)
 */
export async function getBalanceSheet(asOfDate?: Date | string) {
  const targetDate = asOfDate ? boundary(asOfDate, true) : new Date();
  const trial = await getTrialBalance(targetDate);
  // Only unclosed earnings belong here. Closing journals already transfer earnings into equity.
  const unclosed = trial.items
    .filter((i) => ["INCOME", "EXPENSE"].includes(i.accountCategory))
    .reduce((sum, i) => sum.plus(i.closingCredit).minus(i.closingDebit), new Prisma.Decimal(0));

  const assetItems = trial.items.filter((i) => i.accountCategory === "ASSET");
  const liabilityItems = trial.items.filter((i) => i.accountCategory === "LIABILITY");
  const equityItems = trial.items.filter((i) => i.accountCategory === "EQUITY");

  const totalAssets = assetItems.reduce(
    (acc, i) => acc.plus(i.closingDebit).minus(i.closingCredit),
    new Prisma.Decimal(0),
  );
  const totalLiabilities = liabilityItems.reduce(
    (acc, i) => acc.plus(i.closingCredit).minus(i.closingDebit),
    new Prisma.Decimal(0),
  );
  const baseEquity = equityItems.reduce(
    (acc, i) => acc.plus(i.closingCredit).minus(i.closingDebit),
    new Prisma.Decimal(0),
  );

  const totalEquity = baseEquity.plus(unclosed);
  const totalLiabilitiesAndEquity = totalLiabilities.plus(totalEquity);
  const difference = totalAssets.minus(totalLiabilitiesAndEquity).abs();
  const isBalanced = difference.isZero() || difference.equals(new Prisma.Decimal(0));

  return {
    asOfDate: targetDate,
    assets: assetItems,
    liabilities: liabilityItems,
    equity: equityItems,
    currentPeriodProfit: unclosed,
    totalAssets,
    totalLiabilities,
    totalEquity,
    totalLiabilitiesAndEquity,
    isBalanced,
    difference,
  };
}

/**
 * 4. Customer Outstanding Ageing (0-30, 31-60, 61-90, 90+ days)
 */
export async function getCustomerAgeing(asOfDate?: Date | string) {
  const now = asOfDate ? boundary(asOfDate, true) : new Date();

  const unpaidInvoices = await db.invoice.findMany({
    where: {
      invoiceDate: { lte: now },
      status: { in: ["ISSUED", "POSTED", "PAID", "PARTIALLY_PAID"] },
      paymentStatus: { in: ["UNPAID", "PARTIAL"] },
      outstandingAmount: { gt: 0 },
    },
    include: {
      customer: { select: { id: true, name: true, customerCode: true, primaryMobile: true } },
      customerSite: { select: { id: true, siteName: true, siteCode: true } },
    },
    orderBy: { dueDate: "asc" },
  });

  const customerMap: Record<string, any> = {};

  for (const inv of unpaidInvoices) {
    const custId = inv.customerId;
    if (!customerMap[custId]) {
      customerMap[custId] = {
        customerId: custId,
        customerName: inv.customer.name,
        customerCode: inv.customer.customerCode,
        mobile: inv.customer.primaryMobile,
        totalOutstanding: new Prisma.Decimal(0),
        bucket0_30: new Prisma.Decimal(0),
        bucket31_60: new Prisma.Decimal(0),
        bucket61_90: new Prisma.Decimal(0),
        bucket90Plus: new Prisma.Decimal(0),
        invoices: [],
      };
    }

    const due = new Date(inv.dueDate);
    const diffDays = Math.floor((now.getTime() - due.getTime()) / (1000 * 60 * 60 * 24));
    const out = new Prisma.Decimal(inv.outstandingAmount);

    customerMap[custId].totalOutstanding = customerMap[custId].totalOutstanding.plus(out);

    if (diffDays <= 30) {
      customerMap[custId].bucket0_30 = customerMap[custId].bucket0_30.plus(out);
    } else if (diffDays <= 60) {
      customerMap[custId].bucket31_60 = customerMap[custId].bucket31_60.plus(out);
    } else if (diffDays <= 90) {
      customerMap[custId].bucket61_90 = customerMap[custId].bucket61_90.plus(out);
    } else {
      customerMap[custId].bucket90Plus = customerMap[custId].bucket90Plus.plus(out);
    }

    customerMap[custId].invoices.push({
      id: inv.id,
      invoiceNumber: inv.invoiceNumber,
      invoiceDate: inv.invoiceDate,
      dueDate: inv.dueDate,
      grandTotal: inv.grandTotal,
      outstandingAmount: inv.outstandingAmount,
      daysOverdue: Math.max(0, diffDays),
    });
  }

  return Object.values(customerMap);
}

/**
 * 5. Supplier Outstanding Ageing
 */
export async function getSupplierAgeing(asOfDate?: Date | string) {
  const now = asOfDate ? boundary(asOfDate, true) : new Date();

  const unpaidBills = await db.purchaseBill.findMany({
    where: {
      billDate: { lte: now },
      status: { in: ["APPROVED", "POSTED"] },
      paymentStatus: { in: ["UNPAID", "PARTIAL"] },
      outstandingAmount: { gt: 0 },
    },
    include: {
      supplier: { select: { id: true, name: true, supplierCode: true, primaryMobile: true } },
    },
    orderBy: { dueDate: "asc" },
  });

  const supplierMap: Record<string, any> = {};

  for (const bill of unpaidBills) {
    const supId = bill.supplierId;
    if (!supplierMap[supId]) {
      supplierMap[supId] = {
        supplierId: supId,
        supplierName: bill.supplier.name,
        supplierCode: bill.supplier.supplierCode,
        mobile: bill.supplier.primaryMobile,
        totalOutstanding: new Prisma.Decimal(0),
        bucket0_30: new Prisma.Decimal(0),
        bucket31_60: new Prisma.Decimal(0),
        bucket61_90: new Prisma.Decimal(0),
        bucket90Plus: new Prisma.Decimal(0),
        bills: [],
      };
    }

    const due = new Date(bill.dueDate);
    const diffDays = Math.floor((now.getTime() - due.getTime()) / (1000 * 60 * 60 * 24));
    const out = new Prisma.Decimal(bill.outstandingAmount);

    supplierMap[supId].totalOutstanding = supplierMap[supId].totalOutstanding.plus(out);

    if (diffDays <= 30) {
      supplierMap[supId].bucket0_30 = supplierMap[supId].bucket0_30.plus(out);
    } else if (diffDays <= 60) {
      supplierMap[supId].bucket31_60 = supplierMap[supId].bucket31_60.plus(out);
    } else if (diffDays <= 90) {
      supplierMap[supId].bucket61_90 = supplierMap[supId].bucket61_90.plus(out);
    } else {
      supplierMap[supId].bucket90Plus = supplierMap[supId].bucket90Plus.plus(out);
    }

    supplierMap[supId].bills.push({
      id: bill.id,
      billNumber: bill.billNumber,
      supplierInvoiceNumber: bill.supplierInvoiceNumber,
      billDate: bill.billDate,
      dueDate: bill.dueDate,
      grandTotal: bill.grandTotal,
      outstandingAmount: bill.outstandingAmount,
      daysOverdue: Math.max(0, diffDays),
    });
  }

  return Object.values(supplierMap);
}

/**
 * 6. GSTR-1 Outward Supply Summary (Tax liability on sales & rentals)
 * Includes outward invoices, Table 9B Credit/Debit Note adjustments, and HSN summary.
 */
export async function getGstr1Summary(startDate?: Date | string, endDate?: Date | string) {
  const end = endDate ? boundary(endDate, true) : new Date();
  const start = startDate ? boundary(startDate) : boundary(indiaDay(end).slice(0, 7) + "-01");
  if (!(start <= end)) throw new Error("Invalid reporting interval");

  const invoices = await db.invoice.findMany({
    where: {
      status: { in: ["ISSUED", "POSTED", "PAID", "PARTIALLY_PAID"] },
      invoiceDate: { gte: start, lte: end },
    },
    include: {
      customer: true,
      items: true,
    },
    orderBy: { invoiceDate: "asc" },
  });

  const creditDebitNotes = await db.creditDebitNote.findMany({
    where: {
      status: { in: ["ISSUED", "POSTED", "PAID", "PARTIALLY_PAID"] },
      noteDate: { gte: start, lte: end },
    },
    include: {
      customer: true,
      invoice: true,
      items: true,
    },
    orderBy: { noteDate: "asc" },
  });

  const b2bInvoices: any[] = [];
  const b2cInvoices: any[] = [];
  const hsnSummaryMap: Record<string, any> = {};

  let totalTaxable = new Prisma.Decimal(0);
  let totalCgst = new Prisma.Decimal(0);
  let totalSgst = new Prisma.Decimal(0);
  let totalIgst = new Prisma.Decimal(0);
  let grandTotal = new Prisma.Decimal(0);

  for (const inv of invoices) {
    if(!outwardGroup(inv).startsWith("8 ")) totalTaxable = totalTaxable.plus(inv.taxableAmount);
    totalCgst = totalCgst.plus(inv.cgstAmount);
    totalSgst = totalSgst.plus(inv.sgstAmount);
    totalIgst = totalIgst.plus(inv.igstAmount);
    grandTotal = grandTotal.plus(inv.grandTotal);

    const isB2B = !!inv.customerGstin && inv.customerGstin.trim().length === 15;

    if (isB2B) {
      b2bInvoices.push({
        invoiceNumber: inv.invoiceNumber,
        invoiceDate: inv.invoiceDate,
        customerName: inv.customer.name,
        customerGstin: inv.customerGstin,
        placeOfSupply: inv.placeOfSupply,
        isInterState: inv.isInterState,
        taxableValue: inv.taxableAmount,
        cgstAmount: inv.cgstAmount,
        sgstAmount: inv.sgstAmount,
        igstAmount: inv.igstAmount,
        invoiceTotal: inv.grandTotal,
      });
    } else {
      b2cInvoices.push({
        invoiceNumber: inv.invoiceNumber,
        invoiceDate: inv.invoiceDate,
        customerName: inv.customer.name,
        placeOfSupply: inv.placeOfSupply,
        taxableValue: inv.taxableAmount,
        cgstAmount: inv.cgstAmount,
        sgstAmount: inv.sgstAmount,
        igstAmount: inv.igstAmount,
        invoiceTotal: inv.grandTotal,
      });
    }

    for (const it of inv.items) {
      const code = [isB2B?"B2B":"B2C",it.hsnSacCode,it.uom,it.gstRatePercent].join("|");
      if (!hsnSummaryMap[code]) {
        hsnSummaryMap[code] = {
          hsnSac: it.hsnSacCode,segment:isB2B?"B2B":"B2C",rate:it.gstRatePercent,
          description: it.itemDescription,
          uom: it.uom,
          totalQty: new Prisma.Decimal(0),
          taxableValue: new Prisma.Decimal(0),
          cgstAmount: new Prisma.Decimal(0),
          sgstAmount: new Prisma.Decimal(0),
          igstAmount: new Prisma.Decimal(0),
          totalTax: new Prisma.Decimal(0),
        };
      }
      hsnSummaryMap[code].totalQty = hsnSummaryMap[code].totalQty.plus(it.quantity);
      hsnSummaryMap[code].taxableValue = hsnSummaryMap[code].taxableValue.plus(it.taxableValue);
      hsnSummaryMap[code].cgstAmount = hsnSummaryMap[code].cgstAmount.plus(it.cgstAmount);
      hsnSummaryMap[code].sgstAmount = hsnSummaryMap[code].sgstAmount.plus(it.sgstAmount);
      hsnSummaryMap[code].igstAmount = hsnSummaryMap[code].igstAmount.plus(it.igstAmount);
      hsnSummaryMap[code].totalTax = hsnSummaryMap[code].totalTax
        .plus(it.cgstAmount)
        .plus(it.sgstAmount)
        .plus(it.igstAmount);
    }
  }

  // Factor in Credit / Debit Notes (Table 9B of GSTR-1)
  let cdnNetTaxable = new Prisma.Decimal(0);
  let cdnNetCgst = new Prisma.Decimal(0);
  let cdnNetSgst = new Prisma.Decimal(0);
  let cdnNetIgst = new Prisma.Decimal(0);

  const formattedCdnNotes = creditDebitNotes.map((cdn) => {
    const isCredit = cdn.noteType.includes("CREDIT");
    const sign = isCredit ? new Prisma.Decimal(-1) : new Prisma.Decimal(1);

    if(!outwardGroup(cdn.invoice).startsWith("8 ")) cdnNetTaxable = cdnNetTaxable.plus(cdn.taxableAmount.mul(sign));
    cdnNetCgst = cdnNetCgst.plus(cdn.cgstAmount.mul(sign));
    cdnNetSgst = cdnNetSgst.plus(cdn.sgstAmount.mul(sign));
    cdnNetIgst = cdnNetIgst.plus(cdn.igstAmount.mul(sign));

    return {
      noteNumber: cdn.noteNumber,customerId:cdn.customerId,invoiceId:cdn.invoiceId,group:cdn.invoice.customerGstin?"9B · Registered":"9B / B2C review",
      noteType: cdn.noteType,
      noteDate: cdn.noteDate,
      originalInvoiceNumber: cdn.invoice.invoiceNumber,placeOfSupply:cdn.invoice.placeOfSupply,
      customerName: cdn.customer.name,
      customerGstin: cdn.invoice.customerGstin,
      taxableAmount: cdn.taxableAmount,
      cgstAmount: cdn.cgstAmount,
      sgstAmount: cdn.sgstAmount,
      igstAmount: cdn.igstAmount,
      grandTotal: cdn.totalAmount,
    };
  });

  const netTaxable = totalTaxable.plus(cdnNetTaxable);
  const netCgst = totalCgst.plus(cdnNetCgst);
  const netSgst = totalSgst.plus(cdnNetSgst);
  const netIgst = totalIgst.plus(cdnNetIgst);
  const netTotalTax = netCgst.plus(netSgst).plus(netIgst);

  return {
    periodStart: start,
    periodEnd: end,
    grossTaxable: totalTaxable,
    grossCgst: totalCgst,
    grossSgst: totalSgst,
    grossIgst: totalIgst,
    grossTotal: grandTotal,
    netGrandTotal:formattedCdnNotes.reduce((v,n)=>n.noteType.includes("CREDIT")?v.minus(n.grandTotal):v.plus(n.grandTotal),grandTotal),
    netTaxable,
    netCgst,
    netSgst,
    netIgst,
    netTotalTax,
    totalTaxableValue: totalTaxable,
    totalCgst,
    totalSgst,
    totalIgst,
    totalTax: totalCgst.plus(totalSgst).plus(totalIgst),
    invoices: invoices.map(inv=>({...inv,group:outwardGroup(inv)})),
    b2bCount: b2bInvoices.length,
    b2cCount: b2cInvoices.length,
    b2bInvoices,
    b2cInvoices,
    creditDebitNotes: formattedCdnNotes,
    hsnSummary: Object.values(hsnSummaryMap),
    filingStatus: "PREPARATION_REPORT",
    isReturnPreparationOnly: true,
    statutoryDisclaimer:
      "This report is generated for GST return preparation and reconciliation. Filing must be completed directly via the authorized GSTN portal or an approved GSP.",
  };
}

/**
 * 7. GSTR-3B Summary (Net Outward Liability vs Inward ITC Available)
 * Reconciles outward liability (less credit notes) against eligible ITC and Table 4(D) blocked credits.
 */
export async function getGstr3bSummary(startDate?: Date | string, endDate?: Date | string, summary?:Awaited<ReturnType<typeof getGstr1Summary>>) {
  const end = endDate ? boundary(endDate, true) : new Date();
  const start = startDate ? boundary(startDate) : boundary(indiaDay(end).slice(0, 7) + "-01");
  if (!(start <= end)) throw new Error("Invalid reporting interval");

  const outward=summary??await getGstr1Summary(startDate,endDate);
  // Inward Supplies & Eligible ITC (Purchase Bills)
  const inwardEligible = await db.purchaseBill.aggregate({
    where: {
      status: { in: ["APPROVED", "POSTED"] },
      billDate: { gte: start, lte: end },
      itcEligibility: { in: ["INPUT_GOODS", "INPUT_SERVICES", "CAPITAL_GOODS", "ELIGIBLE"] },
    },
    _sum: {
      taxableAmount: true,
      cgstAmount: true,
      sgstAmount: true,
      igstAmount: true,
      grandTotal: true,
    },
  });

  // Inward Supplies with Ineligible / Blocked ITC under Section 17(5) (Table 4(D))
  const inwardIneligible = await db.purchaseBill.aggregate({
    where: {
      status: { in: ["APPROVED", "POSTED"] },
      billDate: { gte: start, lte: end },
      itcEligibility: { in: ["INELIGIBLE_SEC_17_5", "BLOCKED"] },
    },
    _sum: {
      taxableAmount: true,
      cgstAmount: true,
      sgstAmount: true,
      igstAmount: true,
      grandTotal: true,
    },
  });

  const {netTaxable:outTaxable,netCgst:outCgst,netSgst:outSgst,netIgst:outIgst,netGrandTotal:outTotal}=outward;

  const inCgst = inwardEligible._sum.cgstAmount || new Prisma.Decimal(0);
  const inSgst = inwardEligible._sum.sgstAmount || new Prisma.Decimal(0);
  const inIgst = inwardEligible._sum.igstAmount || new Prisma.Decimal(0);

  // Only CA-confirmed balances carry forward. Never turn an estimate into claimed credit.
  const {registration}=await companyInfo();
  const first=indiaDay(start).slice(0,7);
  const previous=indiaDay(new Date(boundary(first+"-01").getTime()-1)).slice(0,7);
  const papers=registration?await db.gstRecord.findMany({where:{registration,OR:[{kind:"OPENING",period:first},{kind:"FILING",period:previous},{kind:"ADJUST",period:{gte:first,lte:indiaDay(end).slice(0,7)}}]},orderBy:{createdAt:"desc"}}):[];
  const opening=papers.find(r=>r.kind==="OPENING")?.payload as any;
  const filed=papers.find(r=>r.kind==="FILING"&&(r.payload as any).form==="GSTR-3B")?.payload as any;
  const credits=opening??filed?.closing;
  const adjusted=["cgst","sgst","igst"].map((key,i)=>{
    let amount=[inCgst,inSgst,inIgst][i].plus(credits?.[key]??0);
    for(const p of papers.filter(p=>p.kind==="ADJUST")){
      const v=p.payload as any;
      if(v.type==="ITC reversal")amount=amount.minus(v[key]);
      if(v.type==="ITC reclaim")amount=amount.plus(v[key]);
    }
    return amount;
  });
  // Net Tax Payable
  const [netCgstPayable, netSgstPayable, netIgstPayable] = offsetTax(
    [outCgst, outSgst, outIgst],
    adjusted,
  );
  const totalNetPayable = [netCgstPayable, netSgstPayable, netIgstPayable].reduce(
    (sum, v) => (v.gt(0) ? sum.plus(v) : sum),
    new Prisma.Decimal(0),
  );

  return {
    periodStart: start,
    periodEnd: end,
    openingCredits:credits??null,adjustedCredits:adjusted,
    outwardSupplies: {
      taxableValue: outTaxable,
      cgstAmount: outCgst,
      sgstAmount: outSgst,
      igstAmount: outIgst,
      cgst: outCgst,
      sgst: outSgst,
      igst: outIgst,
      totalTax: outCgst.plus(outSgst).plus(outIgst),
      totalAmount: outTotal,
    },
    outwardTaxableSupplies: {
      taxableValue: outTaxable,
      cgstAmount: outCgst,
      sgstAmount: outSgst,
      igstAmount: outIgst,
      cgst: outCgst,
      sgst: outSgst,
      igst: outIgst,
      totalTax: outCgst.plus(outSgst).plus(outIgst),
      totalAmount: outTotal,
    },
    eligibleItc: {
      taxableValue: inwardEligible._sum.taxableAmount || new Prisma.Decimal(0),
      cgstAmount: inCgst,
      sgstAmount: inSgst,
      igstAmount: inIgst,
      cgst: inCgst,
      sgst: inSgst,
      igst: inIgst,
      totalTax: inCgst.plus(inSgst).plus(inIgst),
      totalAmount: inwardEligible._sum.grandTotal || new Prisma.Decimal(0),
    },
    ineligibleItcSec17_5: {
      taxableValue: inwardIneligible._sum.taxableAmount || new Prisma.Decimal(0),
      cgstAmount: inwardIneligible._sum.cgstAmount || new Prisma.Decimal(0),
      sgstAmount: inwardIneligible._sum.sgstAmount || new Prisma.Decimal(0),
      igstAmount: inwardIneligible._sum.igstAmount || new Prisma.Decimal(0),
      totalAmount: inwardIneligible._sum.grandTotal || new Prisma.Decimal(0),
    },
    netPayable: {
      cgst: netCgstPayable.lt(0) ? new Prisma.Decimal(0) : netCgstPayable,
      sgst: netSgstPayable.lt(0) ? new Prisma.Decimal(0) : netSgstPayable,
      igst: netIgstPayable.lt(0) ? new Prisma.Decimal(0) : netIgstPayable,
      total: totalNetPayable.lt(0) ? new Prisma.Decimal(0) : totalNetPayable,
    },
    netTaxPayable: totalNetPayable.lt(0) ? new Prisma.Decimal(0) : totalNetPayable,
    itcCarriedForward: {
      cgst: netCgstPayable.lt(0) ? netCgstPayable.abs() : new Prisma.Decimal(0),
      sgst: netSgstPayable.lt(0) ? netSgstPayable.abs() : new Prisma.Decimal(0),
      igst: netIgstPayable.lt(0) ? netIgstPayable.abs() : new Prisma.Decimal(0),
    },
    filingStatus: "PREPARATION_REPORT",
    isReturnPreparationOnly: true,
    statutoryDisclaimer:
      "This report is generated for GST return preparation and reconciliation. Live filing requires authorized GSTN portal connectivity.",
  };
}

// Current-period estimate. Apply IGST first, then own-head credits, then residual IGST liability.
export function offsetTax(output: Prisma.Decimal[], input: Prisma.Decimal[]) {
  const due = output.map((v) => Prisma.Decimal.max(0, v));
  const credit = input.map((v) => Prisma.Decimal.max(0, v));
  for (const [from, to] of [
    [2, 2],
    [2, 0],
    [2, 1],
    [0, 0],
    [1, 1],
    [0, 2],
    [1, 2],
  ]) {
    const used = Prisma.Decimal.min(credit[from], due[to]);
    due[to] = due[to].minus(used);
    credit[from] = credit[from].minus(used);
  }
  return due.map((v, i) => v.minus(credit[i]));
}
