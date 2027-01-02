import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getSession } from "@/lib/auth";
import { requirePermission } from "@/lib/permissions";
import { bankAccountSchema, bankAccountPatchSchema } from "@/lib/schemas/company";
import { maskAccountNumber } from "@/lib/utils";
import { logAuditEvent } from "@/lib/audit";

function formatAccountForResponse(acc: any, role?: string | null) {
  const masked = maskAccountNumber(acc.accountNumber);
  const canSeeFull = role === "OWNER" || role === "ACCOUNTANT" || role === "ADMINISTRATOR";
  return {
    ...acc,
    accountNumberMasked: masked,
    accountNumber: canSeeFull ? acc.accountNumber : masked,
  };
}

export async function GET() {
  try {
    const session = await getSession();
    await requirePermission(session, "company", "view");

    const accounts = await db.bankAccount.findMany({
      orderBy: [{ isActive: "desc" }, { isPrimary: "desc" }, { createdAt: "asc" }],
    });

    return NextResponse.json({
      success: true,
      data: accounts.map((acc) => formatAccountForResponse(acc, session?.role)),
    });
  } catch (error: any) {
    const status = error.message.startsWith("UNAUTHORIZED") ? 401 : error.message.startsWith("FORBIDDEN") ? 403 : 500;
    return NextResponse.json({ success: false, error: { message: error.message } }, { status });
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await getSession();
    await requirePermission(session, "company", "edit");

    const company = await db.companyProfile.findFirst();
    if (!company) {
      return NextResponse.json({ success: false, error: { message: "Company profile missing" } }, { status: 404 });
    }

    const body = await req.json();
    const parsed = bankAccountSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: { code: "VALIDATION_FAILED", message: "Invalid payment account details", details: parsed.error.issues } },
        { status: 422 }
      );
    }

    const data = parsed.data;
    const isBankRequired = data.paymentMode !== "UPI_ONLY";

    // If marked primary, unset other primaries
    if (data.isPrimary) {
      await db.bankAccount.updateMany({
        where: { companyId: company.id },
        data: { isPrimary: false },
      });
    }

    const newAccount = await db.bankAccount.create({
      data: {
        companyId: company.id,
        label: data.label?.trim() || null,
        paymentMode: data.paymentMode,
        bankName: data.bankName?.trim() || null,
        accountHolderName: data.accountHolderName?.trim() || null,
        accountNumber: isBankRequired ? data.accountNumber?.trim() || null : data.accountNumber?.trim() || null,
        ifscCode: data.ifscCode?.trim() ? data.ifscCode.trim().toUpperCase() : null,
        branchName: data.branchName?.trim() || null,
        accountType: data.accountType,
        upiId: data.upiId?.trim() || null,
        upiMobile: data.upiMobile?.trim() || null,
        qrAssetUrl: data.qrAssetUrl?.trim() || null,
        isPrimary: data.isPrimary,
        isActive: data.isActive,
      },
    });

    await logAuditEvent({
      userId: session?.id,
      userName: session?.name,
      userRole: session?.role,
      action: "CREATE",
      module: "COMPANY",
      entityType: "BankAccount",
      entityId: newAccount.id,
      afterState: newAccount,
      notes: `Added payment account: ${newAccount.label || newAccount.bankName || newAccount.upiMobile || newAccount.upiId}`,
    });

    return NextResponse.json(
      {
        success: true,
        data: formatAccountForResponse(newAccount, session?.role),
        message: "Payment account added successfully",
      },
      { status: 201 }
    );
  } catch (error: any) {
    const status = error.message.startsWith("UNAUTHORIZED") ? 401 : error.message.startsWith("FORBIDDEN") ? 403 : 500;
    return NextResponse.json({ success: false, error: { message: error.message } }, { status });
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const session = await getSession();
    await requirePermission(session, "company", "edit");

    const body = await req.json();
    const parsed = bankAccountPatchSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: { code: "VALIDATION_FAILED", message: "Invalid payment account update", details: parsed.error.issues } },
        { status: 422 }
      );
    }

    const { id, ...updates } = parsed.data;
    const existing = await db.bankAccount.findUnique({ where: { id } });
    if (!existing) {
      return NextResponse.json({ success: false, error: { message: "Payment account not found" } }, { status: 404 });
    }

    if (updates.isPrimary === true) {
      await db.bankAccount.updateMany({
        where: { companyId: existing.companyId, id: { not: id } },
        data: { isPrimary: false },
      });
    }

    const updated = await db.bankAccount.update({
      where: { id },
      data: {
        ...(updates.label !== undefined ? { label: updates.label?.trim() || null } : {}),
        ...(updates.paymentMode !== undefined ? { paymentMode: updates.paymentMode } : {}),
        ...(updates.bankName !== undefined ? { bankName: updates.bankName?.trim() || null } : {}),
        ...(updates.accountHolderName !== undefined ? { accountHolderName: updates.accountHolderName?.trim() || null } : {}),
        ...(updates.accountNumber !== undefined ? { accountNumber: updates.accountNumber?.trim() || null } : {}),
        ...(updates.ifscCode !== undefined ? { ifscCode: updates.ifscCode?.trim() ? updates.ifscCode.trim().toUpperCase() : null } : {}),
        ...(updates.branchName !== undefined ? { branchName: updates.branchName?.trim() || null } : {}),
        ...(updates.accountType !== undefined ? { accountType: updates.accountType } : {}),
        ...(updates.upiId !== undefined ? { upiId: updates.upiId?.trim() || null } : {}),
        ...(updates.upiMobile !== undefined ? { upiMobile: updates.upiMobile?.trim() || null } : {}),
        ...(updates.qrAssetUrl !== undefined ? { qrAssetUrl: updates.qrAssetUrl?.trim() || null } : {}),
        ...(updates.isPrimary !== undefined ? { isPrimary: updates.isPrimary } : {}),
        ...(updates.isActive !== undefined ? { isActive: updates.isActive } : {}),
      },
    });

    await logAuditEvent({
      userId: session?.id,
      userName: session?.name,
      userRole: session?.role,
      action: "UPDATE",
      module: "COMPANY",
      entityType: "BankAccount",
      entityId: updated.id,
      beforeState: existing,
      afterState: updated,
      notes: `Updated payment account: ${updated.label || updated.bankName || updated.upiMobile || updated.upiId}`,
    });

    return NextResponse.json({
      success: true,
      data: formatAccountForResponse(updated, session?.role),
      message: "Payment account updated successfully",
    });
  } catch (error: any) {
    const status = error.message.startsWith("UNAUTHORIZED") ? 401 : error.message.startsWith("FORBIDDEN") ? 403 : 500;
    return NextResponse.json({ success: false, error: { message: error.message } }, { status });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const session = await getSession();
    await requirePermission(session, "company", "edit");

    const { searchParams } = new URL(req.url);
    const id = searchParams.get("id");
    if (!id) {
      return NextResponse.json({ success: false, error: { message: "Account ID required" } }, { status: 400 });
    }

    const existing = await db.bankAccount.findUnique({ where: { id } });
    if (!existing) {
      return NextResponse.json({ success: false, error: { message: "Account not found" } }, { status: 404 });
    }

    const linkedInvoiceCount = await db.invoice.count({
      where: { paymentBankAccountId: id },
    });
    if (linkedInvoiceCount > 0) {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: "ACCOUNT_IN_USE",
            message: `This payment account is linked to ${linkedInvoiceCount} invoice(s). Deactivate it instead of deleting to preserve document history.`,
          },
        },
        { status: 409 }
      );
    }

    await db.bankAccount.delete({ where: { id } });

    await logAuditEvent({
      userId: session?.id,
      userName: session?.name,
      userRole: session?.role,
      action: "DELETE",
      module: "COMPANY",
      entityType: "BankAccount",
      entityId: id,
      beforeState: existing,
      notes: `Deleted payment account: ${existing.label || existing.bankName || existing.upiMobile || existing.upiId} (${maskAccountNumber(existing.accountNumber)})`,
    });

    return NextResponse.json({ success: true, message: "Payment account deleted successfully" });
  } catch (error: any) {
    const status = error.message.startsWith("UNAUTHORIZED") ? 401 : error.message.startsWith("FORBIDDEN") ? 403 : 500;
    return NextResponse.json({ success: false, error: { message: error.message } }, { status });
  }
}
