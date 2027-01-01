import { serializeLedger } from "@/lib/accounting/ledger";
import { ensurePeriods } from "@/lib/accounting/periods";
import { months, boundary } from "@/lib/accounting/calendar";
import { logAuditEvent } from "@/lib/audit";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getSession } from "@/lib/auth";
import { requirePermission } from "@/lib/permissions";
import { getCurrentFiscalYear } from "@/lib/document-series";

export async function GET(req: NextRequest) {
  try {
    const session = await getSession();
    await requirePermission(session, "accounting", "view");

    if (!["OWNER", "ACCOUNTANT"].includes(session!.role))
      throw new Error("FORBIDDEN: Owner or authorised accountant only");
    const { searchParams } = new URL(req.url);
    const fiscalYear = searchParams.get("fiscalYear") || getCurrentFiscalYear();

    const periods = await db.accountingPeriod.findMany({
      where: { fiscalYear },
      orderBy: { startDate: "asc" },
    });

    return NextResponse.json({
      success: true,
      data: periods,
      closed: !!(await db.financialYearClosing.findUnique({ where: { fiscalYear } }))?.isClosed,
    });
  } catch (error: any) {
    const status = error.message?.startsWith("UNAUTHORIZED")
      ? 401
      : error.message?.startsWith("FORBIDDEN")
        ? 403
        : 500;
    return NextResponse.json({ success: false, error: { message: error.message } }, { status });
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await getSession();
    await requirePermission(session, "accounting", "approve");

    if (!["OWNER", "ACCOUNTANT"].includes(session!.role))
      throw new Error("FORBIDDEN: Owner or authorised accountant only");
    const { fiscalYear, periodName, startDate, endDate, notes } = await req.json();
    const calendar = months(fiscalYear);
    const created = await db.$transaction(async (tx) => {
      await serializeLedger(tx);
      if ((await tx.financialYearClosing.findUnique({ where: { fiscalYear } }))?.isClosed)
        throw new Error("Year already closed");
      let custom;
      if (periodName || startDate || endDate) {
        if (!periodName || !startDate || !endDate) throw new Error("Missing required period fields");
        const start = boundary(startDate),
          end = boundary(endDate, true);
        if (!(start <= end && start >= calendar[0].startDate && end <= calendar[11].endDate))
          throw new Error("Invalid period range");
        if (
          await tx.accountingPeriod.findFirst({
            where: { fiscalYear, startDate: { lte: end }, endDate: { gte: start } },
          })
        )
          throw new Error("Period overlaps an existing period");
        custom = await tx.accountingPeriod.create({
          data: { fiscalYear, periodName, startDate: start, endDate: end, notes },
        });
      } else await ensurePeriods(tx, fiscalYear);
      await logAuditEvent(
        {
          userId: session!.id,
          userRole: session!.role,
          userName: session!.name,
          action: "CREATE",
          module: "ACCOUNTING",
          entityType: "AccountingPeriod",
          notes: custom ? "Created " + periodName : "Prepared monthly periods for " + fiscalYear,
        },
        tx,
      );
      return custom;
    });
    return NextResponse.json({ success: true, data: created }, { status: created ? 201 : 200 });
  } catch (error: any) {
    const status = error.message?.startsWith("UNAUTHORIZED")
      ? 401
      : error.message?.startsWith("FORBIDDEN")
        ? 403
        : 500;
    return NextResponse.json({ success: false, error: { message: error.message } }, { status });
  }
}
