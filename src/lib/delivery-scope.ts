import type { Prisma, PrismaClient } from "@prisma/client";
import type { SessionUser } from "@/lib/auth";

export function isDriver(session: SessionUser | null) {
  return session?.role === "DELIVERY_PERSONNEL" || session?.role === "DELIVERY_DRIVER";
}

export async function deliveryScope(db: Pick<PrismaClient, "user" | "driver">, session: SessionUser | null) {
  const deny = { where: { id: { in: [] } } as Prisma.DeliveryNoteWhereInput, driver: null };
  if (!session) return deny;
  if (!isDriver(session)) return { where: {} as Prisma.DeliveryNoteWhereInput, driver: null };

  // Neither names nor mobile numbers are unique in the schema.
  const phone = session.mobile?.replace(/[\s()-]/g, "").match(/^(?:\+?91|0)?([6-9]\d{9})$/)?.[1];
  if (!phone) return deny;
  const numbers = [...new Set([phone, "+91" + phone, "91" + phone, "0" + phone, "+91 " + phone, session.mobile!])];
  const [users, drivers] = await Promise.all([
    db.user.findMany({
      where: { isActive: true, role: { in: ["DELIVERY_PERSONNEL", "DELIVERY_DRIVER"] }, mobile: { in: numbers } },
      select: { id: true }, take: 2,
    }),
    db.driver.findMany({
      where: { mobileNumber: { in: numbers }, status: "ACTIVE" },
      select: { id: true }, take: 2,
    }),
  ]);
  if (users.length !== 1 || users[0].id !== session.id || drivers.length > 1) return deny;
  const driver = drivers[0] ?? null;
  // A trip assignment overrides the original DN phone. Conflicting trips fail closed.
  const assigned = { trip: { driverId: { not: null } } };
  const where: Prisma.DeliveryNoteWhereInput = {
    OR: [
      { tripDeliveryNotes: { none: assigned }, driverPhone: { in: numbers } },
      ...(driver ? [{ tripDeliveryNotes: {
        some: { trip: { driverId: driver.id } },
        none: { trip: { driverId: { not: driver.id } } },
      } }] : []),
    ],
  };
  return { where, driver };
}
