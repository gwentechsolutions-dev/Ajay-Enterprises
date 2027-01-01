import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { getSession } from "@/lib/auth";
import { requirePermission } from "@/lib/permissions";

export async function GET(req: NextRequest) {
  try {
    const session = await getSession();
    await requirePermission(session, "inventory", "view");

    const warehouseId = req.nextUrl.searchParams.get("warehouseId");
    if (req.nextUrl.searchParams.get("compact") === "1") {
      const sourceSite = req.nextUrl.searchParams.get("siteId");
      const data = await db.stockBalance.findMany({
        where: sourceSite ? { siteId: sourceSite, warehouseId: null, locationType: "CUSTOMER_SITE" } : { warehouseId: warehouseId || { not: null }, siteId: null, locationType: "WAREHOUSE" },
        select: {
          warehouseId: true, materialVariantId: true, ownershipType: true, availableQty: true,
          warehouse: warehouseId || sourceSite ? false : { select: { name: true } },
        },
      });
      return NextResponse.json({ success: true, data }, { headers: { "Cache-Control": "private, no-store" } });
    }
    const siteId = req.nextUrl.searchParams.get("siteId");
    const materialVariantId = req.nextUrl.searchParams.get("materialVariantId");
    const locationType = req.nextUrl.searchParams.get("locationType");
    const ownershipType = req.nextUrl.searchParams.get("ownershipType");

    const where: Prisma.StockBalanceWhereInput = {
      ...(warehouseId ? { warehouseId } : {}),
      ...(siteId ? { siteId } : {}),
      ...(materialVariantId ? { materialVariantId } : {}),
      ...(locationType ? { locationType } : {}),
      ...(ownershipType ? { ownershipType } : {}),
    };

    const balances = await db.stockBalance.findMany({
      where,
      include: {
        materialVariant: {
          include: { materialType: { include: { category: true } } },
        },
        warehouse: { select: { id: true, name: true, warehouseCode: true } },
        site: {
          select: {
            id: true,
            siteName: true,
            siteCode: true,
            customer: { select: { id: true, name: true, customerCode: true } },
          },
        },
      },
      orderBy: { updatedAt: "desc" },
    });

    return NextResponse.json({ success: true, data: balances });
  } catch (error: any) {
    const status = error.message.startsWith("UNAUTHORIZED") ? 401 : error.message.startsWith("FORBIDDEN") ? 403 : 500;
    return NextResponse.json({ success: false, error: { message: error.message } }, { status });
  }
}

