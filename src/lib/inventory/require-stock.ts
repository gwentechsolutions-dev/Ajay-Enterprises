import { Prisma } from "@prisma/client";
import { checkStock, type Demand, type Balance } from "./check-stock";

export class StockError extends Error {}

export async function requireStock(tx: Prisma.TransactionClient, location: { warehouseId: string } | { siteId: string }, lines: Demand[]) {
  if (!Array.isArray(lines) || !lines.length || lines.some(l => typeof l?.materialVariantId !== "string" || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(l.materialVariantId)))
    throw new StockError("Select valid materials to check stock.");
  const scope = "warehouseId" in location
    ? Prisma.sql`"warehouseId" = ${location.warehouseId}::uuid AND "siteId" IS NULL AND "locationType" = 'WAREHOUSE'`
    : Prisma.sql`"siteId" = ${location.siteId}::uuid AND "warehouseId" IS NULL AND "locationType" = 'CUSTOMER_SITE'`;
  const ids = [...new Set(lines.map(l => l.materialVariantId))];
  const rows = await tx.$queryRaw<Balance[]>`
    SELECT "materialVariantId", "ownershipType", "availableQty" FROM "StockBalance"
    WHERE ${scope} AND "materialVariantId" IN (${Prisma.join(ids.map(id => Prisma.sql`${id}::uuid`))})
    ORDER BY id FOR UPDATE`;
  const problem = checkStock(lines, rows);
  if (problem) throw new StockError(problem);
}
