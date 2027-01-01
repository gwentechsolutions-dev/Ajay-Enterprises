import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { checkPermission, requirePermission } from "@/lib/permissions";
import { getTrialBalance } from "@/lib/accounting/reports";

export async function GET(req: NextRequest) {
  try {
    const session = await getSession();
    await requirePermission(session, "accounting", "view");

    const canExport=await checkPermission(session!.role,"accounting","export");
    const { searchParams } = new URL(req.url);
    const asOfDate = searchParams.get("asOfDate") || undefined;
    const fiscalYear = searchParams.get("fiscalYear") || undefined;

    const report = await getTrialBalance(asOfDate, fiscalYear);

    return NextResponse.json({ success: true, canExport, data: report });
  } catch (error: any) {
    const status = error.message?.startsWith("UNAUTHORIZED") ? 401 : error.message?.startsWith("FORBIDDEN") ? 403 : 500;
    return NextResponse.json({ success: false, error: { message: error.message } }, { status });
  }
}

