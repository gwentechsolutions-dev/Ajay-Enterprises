import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { requirePermission } from "@/lib/permissions";
import { scanExport, scanSchema } from "@/lib/customers/import-ai";
import { batchSchema, runBatch } from "@/lib/customers/smart-import";

export const maxDuration = 90;

export async function POST(req: Request) {
  try {
    const user = await getSession();
    await requirePermission(user, "customers", "create");
    await requirePermission(user, "customers", "view");
    if (user?.scope !== "ALL_BUSINESS") throw Error("FORBIDDEN: Import requires business-wide customer access");
    const body = await req.json();
    if (body?.action === "scan") {
      const parsed = scanSchema.safeParse(body);
      if (!parsed.success) return NextResponse.json({error:"Invalid or oversized scan. Check the file."},{status:400});
      try {
        return NextResponse.json(await scanExport(parsed.data));
      } catch (err) {
        const message = err instanceof Error && /^(DeepSeek|No reliable|Incomplete AI)/.test(err.message)
          ? err.message : "Unable to extract a complete result. Retry or use manual import.";
        return NextResponse.json({error:message},{status:422});
      }
    }
    const parsed = batchSchema.safeParse(body);
    if (!parsed.success) return NextResponse.json({error:"Check row formats and keep each import within 2,000 rows."},{status:400});
    const data = await runBatch(parsed.data,{
      userId:user!.id,userRole:user!.role,userName:user!.name,ipAddress:req.headers.get("x-forwarded-for"),
      module:"CUSTOMERS",action:"CREATE",entityType:"Customer",notes:"Reviewed customer and site import",
    });
    return NextResponse.json(data);
  } catch (err) {
    const message = err instanceof Error ? err.message : "";
    const status = message.startsWith("UNAUTHORIZED") ? 401 : message.startsWith("FORBIDDEN") ? 403 : 409;
    return NextResponse.json({error:status === 409 ? "Import could not be confirmed. Refresh the preview and check for conflicts." : "Customer import access required."},{status});
  }
}
