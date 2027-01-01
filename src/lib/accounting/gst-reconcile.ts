// Pure comparison of decimal strings. Never infer eligibility from an invoice match.
export type Row = {
  gstin: string;
  number: string;
  date: string;
  taxable: string;
  cgst: string;
  sgst: string;
  igst: string;
  availability: string;
};
export const fields = ["taxable", "cgst", "sgst", "igst"] as const;
export function rupeeKey(s: string) {
  if (!/^-?\d{1,15}(\.\d{1,2})?$/.test(s))
    throw Error("Expected a rupee amount with up to two decimal places");
  const [whole, part = ""] = s.split(".");
  return BigInt(whole + part.padEnd(2, "0"));
}
export function reconcile(books: Row[], portal: Row[], customerView = false) {
  const groups = new Map<string, { books: Row[]; portal: Row[] }>();
  for (const [side, rows] of [
    ["books", books],
    ["portal", portal],
  ] as const)
    for (const row of rows) {
      const key = row.gstin.trim().toUpperCase() + "|" + row.number.trim().toUpperCase();
      if (!groups.has(key)) groups.set(key, { books: [], portal: [] });
      groups.get(key)![side].push(row);
    }
  return [...groups.entries()].map(([key, pair]) => {
    const b = pair.books[0],
      p = pair.portal[0];
    const differences =
      b && p
        ? ["date", ...fields].filter((k) =>
            k === "date"
              ? b.date !== p.date
              : rupeeKey(b[k as (typeof fields)[number]]) !== rupeeKey(p[k as (typeof fields)[number]]),
          )
        : [];
    const status =
      pair.portal.length > 1 || pair.books.length > 1
        ? "Duplicate"
        : !b
          ? "Portal only"
          : !p
            ? "Books only"
            : differences.length
              ? "Mismatch · " + differences.join(", ")
              : !["Y", "YES", "AVAILABLE", "ACCEPTED"].includes(p.availability.toUpperCase())
                ? "Review portal status"
                : !customerView &&
                    !["INPUT_GOODS", "INPUT_SERVICES", "CAPITAL_GOODS", "ELIGIBLE"].includes(b.availability)
                  ? "Review book eligibility"
                  : "Matched";
    return { key, status, ...pair };
  });
}
export function read2B(raw: any, gstin: string, period: string): Row[] {
  const data = raw.data ?? raw;
  if (data.gstin !== gstin || String(data.rtnprd ?? data.ret_period) !== period.slice(5) + period.slice(0, 4))
    throw Error("GSTIN or GSTR-2B month does not match this registration and reporting period");
  if (!Array.isArray(data.docdata?.b2b)) throw Error("Expected GSTR-2B JSON with a B2B invoice section");
  return data.docdata.b2b.flatMap((supplier: any) =>
    supplier.inv.map((i: any) => {
      const date = String(i.dt ?? i.idt)
        .split("-")
        .reverse()
        .join("-");
      return {
        gstin: supplier.ctin,
        number: i.inum,
        date,
        taxable: String(i.txval),
        cgst: String(i.cgst ?? i.camt ?? 0),
        sgst: String(i.sgst ?? i.samt ?? 0),
        igst: String(i.igst ?? i.iamt ?? 0),
        availability:
          i.rev === "Y" || i.rchrg === "Y" || Number(i.cess ?? i.csamt ?? 0) !== 0
            ? "REVIEW"
            : String(i.itcavl ?? "REVIEW"),
      };
    }),
  );
}
export function outwardGroup(i: {
  customerGstin?: string | null;
  isInterState: boolean;
  grandTotal: unknown;
  invoiceDate: Date | string;
  snapshotPayload?: any;
}) {
  const rule = i.snapshotPayload?.gstPolicy?.rules?.[0];
  if (i.snapshotPayload?.isBillOfSupply || ["EXEMPT", "NON_GST", "NIL"].includes(rule?.treatment))
    return "8 · " + (rule?.treatment || "Bill of supply");
  if (i.customerGstin) return rule?.treatment === "REVERSE_CHARGE" ? "4B · Reverse charge" : "4A · B2B";
  const threshold =
    new Date(i.invoiceDate).getTime() >= Date.parse("2024-08-01T00:00:00+05:30") ? 10000000n : 25000000n;
  return i.isInterState && rupeeKey(String(i.grandTotal)) > threshold ? "5 · B2C large" : "7 · B2C other";
}
