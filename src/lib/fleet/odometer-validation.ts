import { db } from "@/lib/db";

export interface VehicleOdometerInfo {
  vehicleId: string | null;
  vehicleNumber: string | null;
  previousOdometer: number | null;
}

export interface OdometerValidationCheckResult {
  valid: boolean;
  previousOdometer: number | null;
  vehicleId: string | null;
  vehicleNumber: string | null;
  errorMessage?: string;
}

/**
 * Resolves a vehicle by ID or registration number and computes its highest
 * previously recorded odometer reading across Vehicle.currentOdometer,
 * VehicleTrip, and VehicleFuelLog.
 */
export async function getVehiclePreviousOdometer(params: {
  vehicleId?: string | null;
  vehicleNumber?: string | null;
}): Promise<VehicleOdometerInfo> {
  const { vehicleId, vehicleNumber } = params;
  const trimmedNumber = vehicleNumber?.trim();

  if (!vehicleId && !trimmedNumber) {
    return { vehicleId: null, vehicleNumber: null, previousOdometer: null };
  }

  const vehicle = await db.vehicle.findFirst({
    where: vehicleId
      ? { id: vehicleId }
      : { vehicleNumber: { equals: trimmedNumber!, mode: "insensitive" } },
    select: {
      id: true,
      vehicleNumber: true,
      currentOdometer: true,
    },
  });

  if (!vehicle) {
    return { vehicleId: null, vehicleNumber: trimmedNumber || null, previousOdometer: null };
  }

  const [latestTrip, latestFuelLog] = await Promise.all([
    db.vehicleTrip.findFirst({
      where: { vehicleId: vehicle.id, status: { not: "CANCELLED" } },
      orderBy: [{ createdAt: "desc" }],
      select: { startOdometer: true, endOdometer: true },
    }),
    db.vehicleFuelLog.findFirst({
      where: { vehicleId: vehicle.id },
      orderBy: [{ fuelDate: "desc" }, { createdAt: "desc" }],
      select: { odometerReading: true },
    }),
  ]);

  const candidates: number[] = [];
  if (vehicle.currentOdometer != null) candidates.push(Number(vehicle.currentOdometer));
  if (latestTrip?.endOdometer != null) candidates.push(Number(latestTrip.endOdometer));
  if (latestTrip?.startOdometer != null) candidates.push(Number(latestTrip.startOdometer));
  if (latestFuelLog?.odometerReading != null) candidates.push(Number(latestFuelLog.odometerReading));

  const maxOdo = candidates.length > 0 ? Math.max(...candidates.filter((n) => !Number.isNaN(n))) : null;

  return {
    vehicleId: vehicle.id,
    vehicleNumber: vehicle.vehicleNumber,
    previousOdometer: maxOdo,
  };
}

/**
 * Validates that a newly entered odometer reading is strictly >= the vehicle's
 * previous odometer reading (and >= any explicit floor such as trip.startOdometer).
 */
export async function validateOdometerNotLessThanPrevious(params: {
  newOdometer: number;
  vehicleId?: string | null;
  vehicleNumber?: string | null;
  minFloor?: number | null;
  fieldLabel?: string;
}): Promise<OdometerValidationCheckResult> {
  const { newOdometer, vehicleId, vehicleNumber, minFloor, fieldLabel = "Odometer reading" } = params;

  if (Number.isNaN(newOdometer) || newOdometer < 0) {
    return {
      valid: false,
      previousOdometer: null,
      vehicleId: vehicleId || null,
      vehicleNumber: vehicleNumber || null,
      errorMessage: `${fieldLabel} cannot be negative.`,
    };
  }

  const info = await getVehiclePreviousOdometer({ vehicleId, vehicleNumber });
  const effectivePrev = Math.max(
    info.previousOdometer ?? 0,
    minFloor != null && !Number.isNaN(minFloor) ? minFloor : 0
  );

  if (effectivePrev > 0 && newOdometer < effectivePrev) {
    const vehicleLabel = info.vehicleNumber ? ` for vehicle ${info.vehicleNumber}` : "";
    return {
      valid: false,
      previousOdometer: effectivePrev,
      vehicleId: info.vehicleId,
      vehicleNumber: info.vehicleNumber,
      errorMessage: `${fieldLabel} (${newOdometer.toLocaleString("en-IN")} KM) cannot be less than previous odometer reading (${effectivePrev.toLocaleString("en-IN")} KM)${vehicleLabel}.`,
    };
  }

  return {
    valid: true,
    previousOdometer: effectivePrev > 0 ? effectivePrev : info.previousOdometer,
    vehicleId: info.vehicleId,
    vehicleNumber: info.vehicleNumber,
  };
}
