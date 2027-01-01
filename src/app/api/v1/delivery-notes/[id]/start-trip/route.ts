import { deliveryScope, isDriver } from "@/lib/delivery-scope";
import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { getSession } from "@/lib/auth";
import { checkPermission } from "@/lib/permissions";
import { logAuditEvent } from "@/lib/audit";
import { generateNextDocumentNumber } from "@/lib/document-series";
import { startDeliveryTripSchema } from "@/lib/schemas/delivery-note";
import { validationErrorResponse } from "@/lib/api-validation";
import { validateOdometerNotLessThanPrevious } from "@/lib/fleet/odometer-validation";

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getSession();
    if (!session) {
      return NextResponse.json({ success: false, error: { message: "UNAUTHORIZED: Authentication required" } }, { status: 401 });
    }

    const canEditPortal = await checkPermission(session.role, "delivery_portal", "edit");
    const canEditDn = await checkPermission(session.role, "delivery_notes", "edit");
    if (!canEditPortal && !canEditDn) {
      return NextResponse.json(
        { success: false, error: { message: `FORBIDDEN: Role ${session.role} is not permitted to start delivery trips` } },
        { status: 403 }
      );
    }

    const { id } = await params;
    const { where: scope, driver: assignedDriver } = await deliveryScope(db, session);
    const body = await req.json();
    const parsed = startDeliveryTripSchema.safeParse(body);
    if (!parsed.success) {
      return validationErrorResponse(parsed.error);
    }

    const { startOdometer, startOdometerPhotoUrl } = parsed.data;

    const dn = await db.deliveryNote.findUnique({
      where: { id, AND: scope },
      include: {
        customer: { select: { name: true } },
        customerSite: { select: { id: true, siteName: true } },
        tripDeliveryNotes: {
          include: { trip: true },
          take: 1,
        },
      },
    });

    if (!dn) {
      return NextResponse.json(
        { success: false, error: { message: "Delivery Note not found" } },
        { status: 404 }
      );
    }

    if (dn.status === "DELIVERED" || dn.status === "CANCELLED") {
      return NextResponse.json(
        { success: false, error: { message: `Cannot start trip for Delivery Note ${dn.dnNumber} in ${dn.status} status.` } },
        { status: 400 }
      );
    }

    const odoCheck = await validateOdometerNotLessThanPrevious({
      newOdometer: startOdometer,
      vehicleId: dn.tripDeliveryNotes?.[0]?.trip?.vehicleId,
      vehicleNumber: dn.vehicleNumber,
      fieldLabel: "Start odometer",
    });
    if (!odoCheck.valid) {
      return NextResponse.json(
        { success: false, error: { code: "INVALID_ODOMETER", message: odoCheck.errorMessage } },
        { status: 422 }
      );
    }

    const odoDecimal = new Prisma.Decimal(startOdometer);
    const now = new Date();
    const actor = {
      id: session.id,
      name: session.name,
      role: session.role,
      ipAddress: req.headers.get("x-forwarded-for") || undefined,
    };

    const existingTripLink = dn.tripDeliveryNotes?.[0];
    const tripNumber = existingTripLink ? undefined : await generateNextDocumentNumber("TRIP");

    const result = await db.$transaction(async (tx) => {
      // 1. Update DeliveryNote with driver-verified start odometer
      const updatedDn = await tx.deliveryNote.update({
        where: { id: dn.id, AND: scope },
        data: {
          startOdometer: odoDecimal,
          ...(startOdometerPhotoUrl !== undefined ? { startOdometerPhotoUrl: startOdometerPhotoUrl || null } : {}),
          tripStartedAt: dn.tripStartedAt || now,
        },
      });

      // 2. Find matching Fleet Vehicle & Driver if available
      const vehicle = dn.vehicleNumber
        ? await tx.vehicle.findFirst({
            where: { vehicleNumber: { equals: dn.vehicleNumber.trim(), mode: "insensitive" } },
          })
        : null;

      const driver = isDriver(session) ? assignedDriver :
        (dn.driverPhone
          ? await tx.driver.findFirst({ where: { mobileNumber: dn.driverPhone.trim() } })
          : null) ||
        (dn.driverName
          ? await tx.driver.findFirst({ where: { name: { equals: dn.driverName.trim(), mode: "insensitive" } } })
          : null) ||
        (session.mobile
          ? await tx.driver.findFirst({ where: { mobileNumber: session.mobile } })
          : null);

      let linkedTrip = existingTripLink?.trip || null;

      if (linkedTrip) {
        linkedTrip = await tx.vehicleTrip.update({
          where: { id: linkedTrip.id },
          data: {
            startOdometer: odoDecimal,
            status: linkedTrip.status === "PLANNED" ? "IN_TRANSIT" : linkedTrip.status,
            departureTime: linkedTrip.departureTime || now,
          },
        });
      } else if (vehicle && tripNumber) {
        linkedTrip = await tx.vehicleTrip.create({
          data: {
            tripNumber,
            vehicleId: vehicle.id,
            driverId: driver?.id || null,
            originWarehouseId: dn.sourceWarehouseId,
            destinationSiteId: dn.customerSiteId,
            tripDate: now,
            departureTime: now,
            startOdometer: odoDecimal,
            tripPurpose: "DELIVERY",
            status: "IN_TRANSIT",
            remarks: `Auto-started for Delivery Note ${dn.dnNumber}`,
            createdById: actor.id,
          },
        });

        await tx.vehicleTripDeliveryNote.create({
          data: {
            tripId: linkedTrip.id,
            deliveryNoteId: dn.id,
          },
        });
      }

      // 3. Keep Vehicle.currentOdometer up-to-date with the verified start reading
      if (vehicle) {
        await tx.vehicle.update({
          where: { id: vehicle.id },
          data: { currentOdometer: odoDecimal },
        });
      }

      // 4. Audit Log
      await logAuditEvent(
        {
          userId: actor.id,
          userName: actor.name,
          userRole: actor.role,
          ipAddress: actor.ipAddress,
          action: "UPDATE",
          module: "DELIVERY_NOTES",
          entityType: "DeliveryNote",
          entityId: dn.id,
          afterState: {
            startOdometer: Number(odoDecimal),
            tripId: linkedTrip?.id || null,
            tripNumber: linkedTrip?.tripNumber || null,
          },
          notes: `Driver started delivery trip for ${dn.dnNumber} to ${dn.customerSite.siteName} with Start Odometer ${Number(odoDecimal)} KM.`,
        },
        tx
      );

      return { deliveryNote: updatedDn, trip: linkedTrip };
    });

    return NextResponse.json({
      success: true,
      data: result,
      message: `Delivery trip started for ${dn.dnNumber} at ${startOdometer} KM.`,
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
