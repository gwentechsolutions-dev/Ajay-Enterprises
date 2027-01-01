import type { Prisma } from "@prisma/client";
import { months } from "./calendar";

export async function ensurePeriods(tx: Prisma.TransactionClient, fiscalYear: string) {
  const expected = months(fiscalYear);
  const existing = await tx.accountingPeriod.findMany({ where: { fiscalYear } });
  const missing = expected.filter(
    (p) =>
      !existing.some(
        (e) => e.startDate.getTime() === p.startDate.getTime() && e.endDate.getTime() === p.endDate.getTime(),
      ),
  );
  if (existing.length + missing.length !== 12)
    throw new Error("Existing periods differ from Indian calendar months. Review before continuing.");
  if (missing.length) await tx.accountingPeriod.createMany({ data: missing });
}
