import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getSession } from "@/lib/auth";
import { requirePermission } from "@/lib/permissions";
import { maskAccountNumber } from "@/lib/utils";

export async function GET() {
  try {
    const session = await getSession();
    await requirePermission(session, "billing", "create");

    const accounts = await db.bankAccount.findMany({
      where: { isActive: true },
      orderBy: [{ isPrimary: "desc" }, { createdAt: "asc" }],
      select: {
        id: true,
        label: true,
        paymentMode: true,
        bankName: true,
        accountHolderName: true,
        accountNumber: true,
        ifscCode: true,
        branchName: true,
        accountType: true,
        upiId: true,
        upiMobile: true,
        isPrimary: true,
        isActive: true,
      },
    });

    return NextResponse.json({
      success: true,
      data: accounts.map((acc) => ({
        ...acc,
        accountNumberMasked: maskAccountNumber(acc.accountNumber),
      })),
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
