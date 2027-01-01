import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { db } from "@/lib/db";
import { getSession } from "@/lib/auth";
import { checkPermission, requirePermission } from "@/lib/permissions";
import { companyInfo, ruleSchema, validId } from "@/lib/accounting/gst-policy";
import { boundary, indiaDay } from "@/lib/accounting/calendar";
import { reconcile, read2B } from "@/lib/accounting/gst-reconcile";
import { logAuditEvent } from "@/lib/audit";
import { savePrivateFile, createSignedDownloadUrl } from "@/lib/storage";

const period = z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/);
const amount = z.string().regex(/^\d{1,13}(\.\d{1,2})?$/);
const heads = z.object({ cgst: amount, sgst: amount, igst: amount });
const item = z.object({
  gstin: z.string().refine(validId, "Invalid supplier GSTIN"),
  number: z.string().trim().min(1).max(80),
  date: z.string().date(),
  taxable: amount,
  cgst: amount,
  sgst: amount,
  igst: amount,
  availability: z.string().min(1).max(64),
});
const types = {
  CONFIG: z.object({
    frequency: z.enum(["MONTHLY", "QUARTERLY"]),
    einvoice: z.enum(["REQUIRED", "EXEMPT", "REVIEW"]),
    turnover: amount,
    reason: z.string().trim().min(5).max(300),
  }),
  RULE: ruleSchema,
  OPENING: heads.extend({ source: z.string().trim().min(3).max(180) }),
  FILING: z.object({
    form: z.enum(["GSTR-1", "GSTR-3B", "IFF"]),
    start: period,
    confirmed: z.array(z.string().min(1).max(100)).max(10000).default([]),
    arn: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9]{15}$/),
    filed: z.string().date(),
    payment: z.string().max(80),
    paid: amount,
    closing: heads.optional(),
  }),
  DUE: z.object({ form: z.enum(["GSTR-1", "GSTR-3B", "IFF"]), due: z.string().date() }),
  IMPORT: z.object({ source: z.enum(["2B", "IMS"]), rows: z.array(item).min(1).max(10000) }),
  ADJUST: z.object({
    type: z.enum([
      "Amendment",
      "Advance received",
      "Advance adjusted",
      "ITC reversal",
      "ITC reclaim",
      "RCM review",
    ]),
    reference: z.string().min(1).max(80),
    reason: z.string().min(3).max(300),
    taxable: amount,
    ...heads.shape,
  }),
};
function uuid7() {
  const bytes = randomBytes(16);
  bytes.writeUIntBE(Date.now(), 0, 6);
  bytes[6] = (bytes[6] & 15) | 112;
  bytes[8] = (bytes[8] & 63) | 128;
  return bytes.toString("hex").replace(/(.{8})(.{4})(.{4})(.{4})(.*)/, "$1-$2-$3-$4-$5");
}
function failure(e: any) {
  const status = e.message?.startsWith("UNAUTHORIZED")
    ? 401
    : e.message?.startsWith("FORBIDDEN")
      ? 403
      : e.code === "P2021"
        ? 503
        : 422;
  return NextResponse.json(
    {
      error:
        e instanceof z.ZodError
          ? e.issues
              .map((i) => i.path.join(".") + " " + i.message)
              .slice(0, 3)
              .join("; ")
          : e.code
            ? "GST register unavailable. Check the database migration."
            : e.message,
    },
    { status },
  );
}
export async function GET(req: NextRequest) {
  try {
    const user = await getSession();
    await requirePermission(user, "accounting", "view");
    const company = await companyInfo();
    const registration = company.registration;
    const q = req.nextUrl.searchParams;
    const start = period.parse(q.get("start")),
      end = period.parse(q.get("end"));
    const first = boundary(start + "-01"),
      last = new Date(Date.UTC(+end.slice(0, 4), +end.slice(5), 1) - 19800001);
    if (first > last || +last - +first > 366 * 86400000) throw Error("Choose up to 12 months");
    const evidence = q.get("evidence");
    if (evidence) {
      if (company.testing) return NextResponse.json({ error: "Filing evidence disabled" }, { status: 403 });
      const record = await db.gstRecord.findFirstOrThrow({
        where: { id: evidence, registration, kind: "FILING" },
      });
      const path = (record.payload as any).proof?.storagePath;
      if (!path) throw Error("No evidence");
      return NextResponse.redirect(await createSignedDownloadUrl(path, 90));
    }
    const all = await db.gstRecord.findMany({
      where: { registration, kind: { not: "IMPORT" } },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    });
    const records = all.map((r) => {
      const { proof, ...payload } = r.payload as any;
      return { id: r.id, kind: r.kind, period: r.period, created: r.createdAt, payload, proof: !!proof };
    });
    const bills = await db.purchaseBill.findMany({
      where: { billDate: { gte: first, lte: last }, status: { in: ["POSTED", "APPROVED"] } },
      select: {
        supplierInvoiceNumber: true,
        supplierInvoiceDate: true,
        supplierGstin: true,
        taxableAmount: true,
        cgstAmount: true,
        sgstAmount: true,
        igstAmount: true,
        itcEligibility: true,
      },
    });
    const books = bills.map((b) => ({
      gstin: b.supplierGstin || "",
      number: b.supplierInvoiceNumber,
      date: indiaDay(b.supplierInvoiceDate),
      taxable: b.taxableAmount.toFixed(2),
      cgst: b.cgstAmount.toFixed(2),
      sgst: b.sgstAmount.toFixed(2),
      igst: b.igstAmount.toFixed(2),
      availability: b.itcEligibility,
    }));
    const imports = await db.gstRecord.findMany({
      where: { registration, kind: "IMPORT", period: { gte: start, lte: end } },
      orderBy: { createdAt: "desc" },
    });
    const seen = new Set<string>();
    const comparison = (source: string) => {
      const rows = imports.flatMap((r) => {
        const data = r.payload as any;
        const key = source + r.period;
        if (data.source !== source || seen.has(key)) return [];
        seen.add(key);
        return data.rows;
      });
      return rows.length ? reconcile(books, rows) : [];
    };
    const cancelled = await db.invoice.findMany({
      where: { status: "CANCELLED", invoiceDate: { gte: first, lte: last } },
      select: { invoiceNumber: true },
    });
    return NextResponse.json({
      company,
      records,
      cancelled,
      books,
      comparisons: { "2B": comparison("2B"), IMS: comparison("IMS") },
      imports: [...seen],
      canEdit: await checkPermission(user!.role, "accounting", "approve"),
      canExport: await checkPermission(user!.role, "accounting", "export"),
    });
  } catch (e) {
    return failure(e);
  }
}
export async function POST(req: NextRequest) {
  try {
    const user = await getSession();
    await requirePermission(user, "accounting", "approve");
    const company = await companyInfo();
    if ((!company.testing || company.staging) && company.missing.length)
      throw Error("Complete Company Profile: " + company.missing.join(", "));
    const registration = company.registration;
    if (Number(req.headers.get("content-length")) > 11000000) throw Error("Maximum 10 MB");
    const form = await req.formData();
    const month = period.parse(form.get("period"));
    const kind = z
      .enum(["CONFIG", "RULE", "OPENING", "FILING", "DUE", "IMPORT", "ADJUST"])
      .parse(form.get("kind"));
    if (company.testing && kind === "FILING")
      return NextResponse.json(
        { error: "Filing confirmations are disabled in Testing Mode" },
        { status: 403 },
      );
    if (company.staging && kind !== "CONFIG" && kind !== "RULE")
      throw Error("Only live GST setup is allowed after reset");
    const raw = JSON.parse(String(form.get("payload")));
    if (kind === "IMPORT" && raw.json) raw.rows = read2B(raw.json, company.gstin, month);
    const payload: any = types[kind].parse(raw);
    if (kind === "FILING") {
      if (
        payload.start > month ||
        month >= indiaDay().slice(0, 7) ||
        payload.filed > indiaDay() ||
        payload.filed.slice(0, 7) <= month
      )
        throw Error("Check the completed period and filing date");
      if (payload.form === "GSTR-3B" && !payload.closing) throw Error("Enter confirmed closing credits");
      if (payload.confirmed.length) {
        const confirmed = await db.invoice.findMany({
          where: { invoiceNumber: { in: payload.confirmed }, status: { in: ["ISSUED", "POSTED"] } },
          select: { invoiceDate: true, snapshotPayload: true },
        });
        if (
          payload.form === "GSTR-3B" ||
          confirmed.length !== payload.confirmed.length ||
          confirmed.some((i) => {
            const m = indiaDay(i.invoiceDate).slice(0, 7);
            const issuer = (i.snapshotPayload as any)?.gstPolicy?.issuer?.gstin;
            return m < payload.start || m > month || (issuer && issuer !== registration);
          })
        )
          throw Error("Check invoice numbers, registration, duplicates and period");
      }
      const file = form.get("proof");
      if (!(file instanceof File) || file.size > 10485760 || file.type !== "application/pdf")
        throw Error("Attach the acknowledgement PDF (max 10 MB)");
      const bytes = Buffer.from(await file.arrayBuffer());
      if (
        bytes.subarray(0, 5).toString() !== "%PDF-" ||
        !process.env.NEXT_PUBLIC_SUPABASE_URL ||
        process.env.NEXT_PUBLIC_SUPABASE_URL.includes("placeholder")
      )
        throw Error("Valid PDF and private storage required");
      const saved = await savePrivateFile(bytes, "acknowledgement.pdf", "application/pdf", "gst-evidence");
      payload.proof = { storagePath: saved.storagePath, hash: saved.sha256 };
    }
    const id = uuid7();
    await db.$transaction(async (tx) => {
      await tx.gstRecord.create({
        data: {
          id,
          registration,
          period: month,
          kind,
          actorId: user!.id,
          payload: payload as Prisma.InputJsonValue,
        },
      });
      await logAuditEvent(
        {
          userId: user!.id,
          userName: user!.name,
          userRole: user!.role,
          ipAddress: req.headers.get("x-forwarded-for") || undefined,
          module: "ACCOUNTING",
          action: "CREATE",
          entityType: "GstRecord",
          entityId: id,
          notes: kind + " · " + month,
        },
        tx,
      );
    });
    return NextResponse.json({ success: true });
  } catch (e) {
    return failure(e);
  }
}
