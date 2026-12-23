import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { requirePermission } from "@/lib/permissions";
import { parseCustomerPdfBuffer } from "@/lib/customers/bulk-import-service";

const MAX_PDF_BYTES = 10 * 1024 * 1024; // 10MB

export async function POST(req: NextRequest) {
  try {
    const session = await getSession();
    await requirePermission(session, "customers", "create");

    const formData = await req.formData();
    const file = formData.get("file");

    if (!file || !(file instanceof File)) {
      return NextResponse.json(
        { success: false, error: { message: "No PDF file uploaded." } },
        { status: 400 }
      );
    }

    if (file.size > MAX_PDF_BYTES) {
      return NextResponse.json(
        { success: false, error: { message: "PDF file exceeds the 10 MB limit." } },
        { status: 400 }
      );
    }

    const isPdf =
      file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
    if (!isPdf) {
      return NextResponse.json(
        { success: false, error: { message: "Invalid file type. Please upload a .pdf file." } },
        { status: 400 }
      );
    }

    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);
    const { rows, rawTextLength } = await parseCustomerPdfBuffer(buffer);

    if (rows.length === 0) {
      return NextResponse.json(
        {
          success: false,
          error: {
            message:
              rawTextLength < 20
                ? "This PDF appears to be a scanned image with no selectable text. Please export as Excel/CSV or a text-based PDF."
                : "Could not detect tabular customer rows (S.No, Customer Name, Address, City, State, Pincode) in this PDF.",
          },
        },
        { status: 422 }
      );
    }

    return NextResponse.json({
      success: true,
      data: {
        fileName: file.name,
        rowCount: rows.length,
        rows,
      },
    });
  } catch (error: any) {
    const status = error.message?.startsWith("UNAUTHORIZED")
      ? 401
      : error.message?.startsWith("FORBIDDEN")
        ? 403
        : 500;
    return NextResponse.json(
      { success: false, error: { message: error.message || "Failed to parse PDF file" } },
      { status }
    );
  }
}
