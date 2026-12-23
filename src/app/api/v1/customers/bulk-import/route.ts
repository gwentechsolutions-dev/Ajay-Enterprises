import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth";
import { requirePermission } from "@/lib/permissions";
import {
  validateBulkCustomerRows,
  executeBulkCustomerImport,
  validateBulkCustomerSiteRows,
  executeBulkCustomerSiteImport,
} from "@/lib/customers/bulk-import-service";

const bulkCustomerRequestSchema = z.object({
  mode: z.enum(["CUSTOMERS", "SITES"]).optional().default("CUSTOMERS"),
  action: z.enum(["validate", "import"]),
  rows: z.array(z.any()).min(1, "At least one row is required").max(2000, "Maximum 2,000 rows per import"),
  skipDuplicates: z.boolean().optional().default(true),
  createDefaultSite: z.boolean().optional().default(true),
});

export async function POST(req: NextRequest) {
  try {
    const session = await getSession();
    await requirePermission(session, "customers", "create");

    const body = await req.json();
    const parsed = bulkCustomerRequestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          success: false,
          error: {
            message: parsed.error.issues[0]?.message || "Invalid bulk customer import payload",
          },
        },
        { status: 400 }
      );
    }

    const { mode, action, rows, skipDuplicates, createDefaultSite } = parsed.data;

    if (mode === "SITES") {
      if (action === "validate") {
        const summary = await validateBulkCustomerSiteRows(rows);
        return NextResponse.json({ success: true, data: summary });
      }

      const result = await executeBulkCustomerSiteImport(
        rows,
        { skipDuplicates },
        {
          id: session!.id,
          name: session!.name,
          role: session!.role,
          ipAddress: req.headers.get("x-forwarded-for") || undefined,
        }
      );

      return NextResponse.json(
        {
          success: true,
          data: result,
          message: `Successfully imported ${result.importedCount} site(s).`,
        },
        { status: 201 }
      );
    }

    if (action === "validate") {
      const summary = await validateBulkCustomerRows(rows);
      return NextResponse.json({ success: true, data: summary });
    }

    const result = await executeBulkCustomerImport(
      rows,
      { skipDuplicates, createDefaultSite },
      {
        id: session!.id,
        name: session!.name,
        role: session!.role,
        ipAddress: req.headers.get("x-forwarded-for") || undefined,
      }
    );

    return NextResponse.json(
      {
        success: true,
        data: result,
        message: `Successfully imported ${result.importedCount} customer(s).`,
      },
      { status: 201 }
    );
  } catch (error: any) {
    const status = error.message?.startsWith("UNAUTHORIZED")
      ? 401
      : error.message?.startsWith("FORBIDDEN")
        ? 403
        : error.message?.includes("No valid non-duplicate")
          ? 400
          : 500;
    return NextResponse.json(
      { success: false, error: { message: error.message || "Bulk customer import failed" } },
      { status }
    );
  }
}
