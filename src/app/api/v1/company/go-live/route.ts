import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getSession } from "@/lib/auth";
import { logAuditEvent } from "@/lib/audit";
import { companyInfo, ruleSchema } from "@/lib/accounting/gst-policy";
import { indiaDay } from "@/lib/accounting/calendar";

export async function POST(req: Request) {
  const user = await getSession();
  if (user?.role !== "OWNER")
    return NextResponse.json({ error: "Only the owner can activate Live Mode." }, { status: 403 });
  if (
    !req.headers.get("content-type")?.startsWith("application/json") ||
    (await req.json().catch(() => null))?.confirmation !== "GO LIVE"
  )
    return NextResponse.json({ error: "Type GO LIVE to confirm." }, { status: 400 });
  try {
    const reason = await db.$transaction(
      async (tx) => {
        const owner = await tx.user.findFirst({ where: { id: user.id, isActive: true, role: "OWNER" } });
        if (!owner) return "Active owner access required.";
        const company = await companyInfo(tx);
        if (!company.staging) return "Complete the approved handover reset before activating Live Mode.";
        if (company.missing.length) return "Complete Company Profile: " + company.missing.join(", ");
        if (company.date > indiaDay() || company.type !== "REGULAR")
          return "Review GST registration type and effective date.";
        if ((await tx.invoice.count()) || (await tx.journalEntry.count()) || (await tx.purchaseBill.count()))
          return "Unexpected activity after reset. Review with the accountant.";
        const records = await tx.gstRecord.findMany({
          where: { registration: company.gstin, kind: { in: ["CONFIG", "RULE"] } },
          orderBy: { createdAt: "desc" },
        });
        const config = records.find((r) => r.kind === "CONFIG")?.payload as any;
        const rental = records.some((r) => {
          const rule = ruleSchema.safeParse(r.payload);
          return (
            r.kind === "RULE" &&
            rule.success &&
            rule.data.category === "RENTAL" &&
            rule.data.effective <= indiaDay()
          );
        });
        if (!config || config.einvoice === "REVIEW" || !rental)
          return "Complete GST settings, the CA e-invoice assessment and an effective rental rule.";
        const profile = await tx.companyProfile.findFirstOrThrow();
        await tx.companyProfile.update({
          where: { id: profile.id, testingMode: true },
          data: { testingMode: false },
        });
        await logAuditEvent(
          {
            userId: user.id,
            userName: user.name,
            userRole: user.role,
            ipAddress: req.headers.get("x-forwarded-for") || undefined,
            module: "COMPANY",
            action: "UPDATE",
            entityType: "CompanyProfile",
            entityId: profile.id,
            notes: "Owner confirmed CA review and activated Live Mode",
          },
          tx,
        );
        return null;
      },
      { isolationLevel: "Serializable", timeout: 15000 },
    );
    return reason
      ? NextResponse.json({ error: reason }, { status: 409 })
      : NextResponse.json({ success: true });
  } catch {
    return NextResponse.json(
      { error: "Could not activate Live Mode. Refresh and check the setup." },
      { status: 409 },
    );
  }
}
