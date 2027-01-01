import { serializeLedger } from "@/lib/accounting/ledger";
import { ensurePeriods } from "@/lib/accounting/periods";
import { months } from "@/lib/accounting/calendar";
import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { getSession } from "@/lib/auth";
import { requirePermission } from "@/lib/permissions";
import { logAuditEvent } from "@/lib/audit";
import { closeFinancialYearSchema } from "@/lib/schemas/accounting";
import { postJournalEntry } from "@/lib/accounting/ledger";
import { validationErrorResponse } from "@/lib/api-validation";

export async function POST(req: NextRequest) {
  try {
    const session = await getSession();
    await requirePermission(session, "accounting", "admin");

    const body = await req.json();
    const parsed = closeFinancialYearSchema.safeParse(body);
    if (!parsed.success) {
      return validationErrorResponse(parsed.error);
    }

    const { fiscalYear, retainedEarningsAccountId, remarks } = parsed.data;

    const actor = {
      id: session!.id,
      name: session!.name,
      role: session!.role,
      ipAddress: req.headers.get("x-forwarded-for") || undefined,
    };

    if (!["OWNER"].includes(session!.role)) throw new Error("FORBIDDEN: Owner only");
    const periods = months(fiscalYear);
    const startDate = periods[0].startDate,
      endDate = periods[11].endDate;
    if (endDate >= new Date())
      return NextResponse.json(
        { success: false, error: { message: "Only completed financial years may be closed" } },
        { status: 422 },
      );
    return await db.$transaction(
      async (tx) => {
        await serializeLedger(tx);
        // 1. Check if this FY is already closed
        const existingClosing = await tx.financialYearClosing.findUnique({
          where: { fiscalYear },
        });
        if (existingClosing && existingClosing.isClosed) {
          return NextResponse.json(
            { success: false, error: { message: `Financial Year ${fiscalYear} is already closed.` } },
            { status: 400 },
          );
        }

        // 2. Validate Retained Earnings account
        const retainedEarningsAccount = await tx.chartOfAccount.findUnique({
          where: { id: retainedEarningsAccountId },
        });
        if (
          !retainedEarningsAccount ||
          !retainedEarningsAccount.isActive ||
          retainedEarningsAccount.accountCategory !== "EQUITY" ||
          retainedEarningsAccount.accountCode !== "3020"
        ) {
          return NextResponse.json(
            {
              success: false,
              error: { message: "Invalid Retained Earnings account. Must be an EQUITY account." },
            },
            { status: 400 },
          );
        }

        await ensurePeriods(tx, fiscalYear);
        const totals = await tx.journalEntryLine.groupBy({
          by: ["accountId"],
          where: {
            journalEntry: {
              postingDate: { gte: startDate, lte: endDate },
              status: { in: ["POSTED", "REVERSED"] },
            },
            account: { accountCategory: { in: ["INCOME", "EXPENSE"] } },
          },
          _sum: { debitAmount: true, creditAmount: true },
        });
        let netProfitOrLoss = new Prisma.Decimal(0);
        const closingLines = [];
        for (const row of totals) {
          const balance = new Prisma.Decimal(row._sum.creditAmount ?? 0).minus(row._sum.debitAmount ?? 0);
          if (balance.isZero()) continue;
          netProfitOrLoss = netProfitOrLoss.plus(balance);
          closingLines.push({
            accountId: row.accountId,
            debitAmount: balance.gt(0) ? balance : 0,
            creditAmount: balance.lt(0) ? balance.abs() : 0,
            description: "Close FY " + fiscalYear,
          });
        }

        // If there are closing lines, balance them against Retained Earnings
        let journal = null;
        if (closingLines.length > 0) {
          if (netProfitOrLoss.gt(0)) {
            // Net Profit: Credit Retained Earnings
            closingLines.push({
              accountId: retainedEarningsAccount.id,
              debitAmount: 0,
              creditAmount: netProfitOrLoss,
              description: `Net Profit transfer to Retained Earnings for FY ${fiscalYear}`,
            });
          } else if (netProfitOrLoss.lt(0)) {
            // Net Loss: Debit Retained Earnings
            closingLines.push({
              accountId: retainedEarningsAccount.id,
              debitAmount: netProfitOrLoss.abs(),
              creditAmount: 0,
              description: `Net Loss absorption from Retained Earnings for FY ${fiscalYear}`,
            });
          }

          // Post the Year-End Closing Journal
          journal = await postJournalEntry(
            {
              journalType: "YEAR_END_CLOSING",
              narration:
                `Annual Financial Year Closing for FY ${fiscalYear}. Net Profit/Loss: ₹${netProfitOrLoss.toFixed(2)}. ${remarks || ""}`.trim(),
              postingDate: endDate,
              referenceDocumentType: "FY_CLOSING",
              referenceNumber: `FY-CLOSE-${fiscalYear}`,
              lines: closingLines,
            },
            actor,
            tx,
          );
        }

        // 5. Lock all periods belonging to this fiscal year
        await tx.accountingPeriod.updateMany({
          where: { fiscalYear },
          data: {
            isLocked: true,
            lockedAt: new Date(),
            lockedById: actor.id,
          },
        });

        // 6. Record FinancialYearClosing
        const closingRecord = await tx.financialYearClosing.upsert({
          where: { fiscalYear },
          create: {
            fiscalYear,
            startDate,
            endDate,
            isClosed: true,
            closedAt: new Date(),
            closedById: actor.id,
            retainedEarningsTransferred: netProfitOrLoss,
            closingJournalId: journal?.id || null,
            remarks,
          },
          update: {
            isClosed: true,
            closedAt: new Date(),
            closedById: actor.id,
            retainedEarningsTransferred: netProfitOrLoss,
            closingJournalId: journal?.id || null,
            remarks,
          },
        });

        await logAuditEvent(
          {
            userId: actor.id,
            userName: actor.name,
            userRole: actor.role,
            ipAddress: actor.ipAddress,
            action: "CLOSE_FINANCIAL_YEAR",
            module: "accounting",
            entityType: "FinancialYearClosing",
            entityId: closingRecord.id,
            notes: `Financial Year ${fiscalYear} closed. Net Profit/Loss: ₹${netProfitOrLoss.toFixed(2)}`,
          },
          tx,
        );

        return NextResponse.json({
          success: true,
          data: {
            closing: closingRecord,
            netProfitOrLoss: netProfitOrLoss.toFixed(2),
            closingJournal: journal,
          },
        });
      },
      { timeout: 30000 },
    );
  } catch (error: any) {
    const status = error.message.startsWith("UNAUTHORIZED")
      ? 401
      : error.message.startsWith("FORBIDDEN")
        ? 403
        : error.message.includes("Invalid financial year") || error.message.includes("Existing periods")
          ? 422
          : 500;
    return NextResponse.json({ success: false, error: { message: error.message } }, { status });
  }
}
