import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { requirePermission } from "@/lib/permissions";
import { z } from "zod";
import { distanceEndpoints, calculatePincodeDistance } from "@/lib/pincode-distance";

export async function GET(req: NextRequest) {
  try {
    const session = await getSession();
    await requirePermission(session, "delivery_notes", "view");

    const searchParams = req.nextUrl.searchParams;
    const fromPincode = searchParams.get("fromPincode") || searchParams.get("from") || undefined;
    const toPincode = searchParams.get("toPincode") || searchParams.get("to") || undefined;

    const fromLat = searchParams.get("fromLat") ? parseFloat(searchParams.get("fromLat")!) : undefined;
    const fromLng = searchParams.get("fromLng") ? parseFloat(searchParams.get("fromLng")!) : undefined;
    const toLat = searchParams.get("toLat") ? parseFloat(searchParams.get("toLat")!) : undefined;
    const toLng = searchParams.get("toLng") ? parseFloat(searchParams.get("toLng")!) : undefined;

    const fromCoords =
      fromLat && fromLng && !isNaN(fromLat) && !isNaN(fromLng) ? { lat: fromLat, lng: fromLng } : undefined;
    const toCoords =
      toLat && toLng && !isNaN(toLat) && !isNaN(toLng) ? { lat: toLat, lng: toLng } : undefined;

    const result = calculatePincodeDistance({
      fromPincode,
      toPincode,
      fromCoords,
      toCoords,
    });

    return NextResponse.json({
      success: true,
      data: result,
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

const coords = z.object({ lat: z.number().min(6).max(38), lng: z.number().min(68).max(98) });
const pin = z.string().regex(/^[1-9]\d{5}$/);
const input = z.object({
  fromPincode: pin,
  toPincode: pin,
  fromCoords: coords.optional(),
  toCoords: coords.optional(),
});

export async function POST(req: NextRequest) {
  try {
    await requirePermission(await getSession(), "delivery_notes", "view");
    const parsed = input.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ success: false }, { status: 400 });
    const options = parsed.data;
    const estimate = calculatePincodeDistance(options);
    const { src, dst } = distanceEndpoints(options);
    const host = process.env.EWAY_OSRM_URL;
    if (host && src && dst && estimate.method !== "SAME_PINCODE") {
      try {
        const url = new URL(
          "/route/v1/driving/" +
            src.lng +
            "," +
            src.lat +
            ";" +
            dst.lng +
            "," +
            dst.lat +
            "?overview=false&steps=false",
          host,
        );
        if (url.protocol !== "https:") throw Error("HTTPS routing required");
        const res = await fetch(url, {
          signal: AbortSignal.timeout(3500),
          redirect: "error",
          cache: "no-store",
        });
        const route = res.ok ? await res.json() : null;
        const metres = route?.routes?.[0]?.distance;
        if (
          route?.code === "Ok" &&
          Number.isFinite(metres) &&
          metres > 0 &&
          metres <= 4000000 &&
          metres >= (estimate.straightLineKm ?? 0) * 900 &&
          route.waypoints?.length === 2 &&
          route.waypoints.every((w: { distance: number }) => Number.isFinite(w.distance) && w.distance < 500)
        ) {
          return NextResponse.json({
            success: true,
            data: { ...estimate, method: "ROUTE", distanceKm: Math.max(1, Math.round(metres / 1000)) },
          });
        }
      } catch {
        /* Route service unavailable. Use the labelled estimate. */
      }
    }
    return NextResponse.json({ success: true, data: estimate });
  } catch (e: any) {
    const status = e.message?.startsWith("UNAUTHORIZED")
      ? 401
      : e.message?.startsWith("FORBIDDEN")
        ? 403
        : 500;
    return NextResponse.json({ success: false }, { status });
  }
}
