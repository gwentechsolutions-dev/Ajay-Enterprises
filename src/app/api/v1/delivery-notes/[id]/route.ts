import { deliveryScope, isDriver } from "@/lib/delivery-scope";
import { requireStock, StockError } from "@/lib/inventory/require-stock";
import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { getSession } from "@/lib/auth";
import { requirePermission } from "@/lib/permissions";
import { logAuditEvent } from "@/lib/audit";
import { validateOdometerNotLessThanPrevious } from "@/lib/fleet/odometer-validation";

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await getSession();
    await requirePermission(session, "delivery_notes", "view");
    const { id } = await params;
    const { where: scope } = await deliveryScope(db, session);

    const dn = await db.deliveryNote.findUnique({
      where: { id, AND: scope },
      include: {
        customer: true,
        customerSite: true,
        sourceWarehouse: true,
        contactPerson: true,
        items: {
          include: {
            materialVariant: true,
          },
        },
        evidences: true,
        eWayBills: true,
        returnNotes: {
          include: {
            items: true,
          },
        },
      },
    });

    if (!dn) {
      return NextResponse.json({ success: false, error: { message: "Delivery Note not found" } }, { status: 404 });
    }

    return NextResponse.json({ success: true, data: dn });
  } catch (error: any) {
    const status = error instanceof StockError ? 409 : error.message.startsWith("UNAUTHORIZED") ? 401 : error.message.startsWith("FORBIDDEN") ? 403 : 500;
    return NextResponse.json({ success: false, error: { message: error.message } }, { status });
  }
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await getSession();
    await requirePermission(session, "delivery_notes", "edit");
    if (isDriver(session)) return NextResponse.json({ success: false, error: { message: "Drivers cannot edit DN assignments." } }, { status: 403 });
    const { id } = await params;

    const dn = await db.deliveryNote.findUnique({
      where: { id },
      include: { items: true },
    });

    if (!dn) {
      return NextResponse.json({ success: false, error: { message: "Delivery Note not found" } }, { status: 404 });
    }

    if (dn.status !== "DRAFT") {
      return NextResponse.json(
        { success: false, error: { message: `Cannot modify a Delivery Note in ${dn.status} status. Only DRAFT delivery notes can be edited.` } },
        { status: 400 }
      );
    }

    const body = await req.json();
    const {
      sourceWarehouseId,
      customerId,
      customerSiteId,
      deliveryDate,
      vehicleNumber,
      driverName,
      driverPhone,
      startOdometer,
      startOdometerPhotoUrl,
      notes,
      includeDeliveryDate,
      transportCharges,
      items,
    } = body;

    if (startOdometer !== undefined && startOdometer !== null && startOdometer !== "") {
      const odoCheck = await validateOdometerNotLessThanPrevious({
        newOdometer: Number(startOdometer),
        vehicleNumber: vehicleNumber !== undefined ? vehicleNumber : dn.vehicleNumber,
        fieldLabel: "Start odometer",
      });
      if (!odoCheck.valid) {
        return NextResponse.json(
          { success: false, error: { code: "INVALID_ODOMETER", message: odoCheck.errorMessage } },
          { status: 422 }
        );
      }
    }

    const updated = await db.$transaction(async (tx) => {
      const lines = items === undefined ? dn.items : items;
      await requireStock(tx, { warehouseId: sourceWarehouseId || dn.sourceWarehouseId }, lines);
      // If items are provided, replace them
      if (Array.isArray(items) && items.length > 0) {
        await tx.deliveryNoteItem.deleteMany({
          where: { deliveryNoteId: id },
        });

        await tx.deliveryNoteItem.createMany({
          data: items.map((it: any) => ({
            deliveryNoteId: id,
            materialVariantId: it.materialVariantId,
            quantity: new Prisma.Decimal(it.quantity ?? it.dispatchedQty),
            ownershipType: it.ownershipType || "OWNED",
            dailyRate: it.dailyRate || it.dailyRentalRate ? new Prisma.Decimal(it.dailyRate || it.dailyRentalRate) : null,
            condition: it.condition || "GOOD",
            remarks: it.remarks || null,
          })),
        });
      }

      const result = await tx.deliveryNote.update({
        where: { id },
        data: {
          ...(sourceWarehouseId ? { sourceWarehouseId } : {}),
          ...(customerId ? { customerId } : {}),
          ...(customerSiteId ? { customerSiteId } : {}),
          ...(deliveryDate ? { deliveryDate: new Date(deliveryDate) } : {}),
          ...(vehicleNumber !== undefined ? { vehicleNumber } : {}),
          ...(driverName !== undefined ? { driverName } : {}),
          ...(driverPhone !== undefined ? { driverPhone } : {}),
          ...(startOdometer !== undefined
            ? {
                startOdometer:
                  startOdometer !== null && startOdometer !== ""
                    ? new Prisma.Decimal(startOdometer)
                    : null,
              }
            : {}),
          ...(startOdometerPhotoUrl !== undefined ? { startOdometerPhotoUrl: startOdometerPhotoUrl || null } : {}),
          ...(notes !== undefined ? { notes } : {}),
          ...(includeDeliveryDate !== undefined ? { includeDeliveryDate } : {}),
          ...(transportCharges !== undefined
            ? { transportCharges: transportCharges ? new Prisma.Decimal(transportCharges) : new Prisma.Decimal(0) }
            : {}),
        },
        include: {
          customer: { select: { id: true, name: true, customerCode: true } },
          customerSite: { select: { id: true, siteName: true, siteCode: true, fullAddress: true } },
          sourceWarehouse: { select: { id: true, name: true, warehouseCode: true } },
          items: {
            include: {
              materialVariant: { select: { id: true, name: true, size: true, materialCode: true, uom: true } },
            },
          },
        },
      });

      return result;
    });

    await logAuditEvent({
      userId: session!.id,
      userName: session!.name,
      userRole: session!.role,
      action: "UPDATE",
      module: "DELIVERY_NOTES",
      entityType: "DeliveryNote",
      entityId: dn.id,
      notes: `Updated draft delivery note ${dn.dnNumber}.`,
    });

    return NextResponse.json({ success: true, data: updated });
  } catch (error: any) {
    const status = error instanceof StockError ? 409 : error.message.startsWith("UNAUTHORIZED") ? 401 : error.message.startsWith("FORBIDDEN") ? 403 : 500;
    return NextResponse.json({ success: false, error: { message: error.message } }, { status });
  }
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await getSession();
    await requirePermission(session, "delivery_notes", "delete");
    const { id } = await params;

    const dn = await db.deliveryNote.findUnique({
      where: { id },
    });

    if (!dn) {
      return NextResponse.json({ success: false, error: { message: "Delivery Note not found" } }, { status: 404 });
    }

    if (dn.status !== "DRAFT") {
      return NextResponse.json(
        { success: false, error: { message: `Cannot delete Delivery Note ${dn.dnNumber} in ${dn.status} status. Only DRAFT delivery notes can be discarded.` } },
        { status: 400 }
      );
    }

    await db.$transaction(async (tx) => {
      await tx.deliveryNoteItem.deleteMany({ where: { deliveryNoteId: id } });
      await tx.deliveryNote.delete({ where: { id } });
    });

    await logAuditEvent({
      userId: session!.id,
      userName: session!.name,
      userRole: session!.role,
      action: "DELETE",
      module: "DELIVERY_NOTES",
      entityType: "DeliveryNote",
      entityId: dn.id,
      notes: `Discarded draft delivery note ${dn.dnNumber}.`,
    });

    return NextResponse.json({ success: true, message: `Draft Delivery Note ${dn.dnNumber} discarded.` });
  } catch (error: any) {
    const status = error instanceof StockError ? 409 : error.message.startsWith("UNAUTHORIZED") ? 401 : error.message.startsWith("FORBIDDEN") ? 403 : 500;
    return NextResponse.json({ success: false, error: { message: error.message } }, { status });
  }
}


