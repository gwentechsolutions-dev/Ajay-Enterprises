import { INDIAN_STATES } from "@/lib/constants/geo-locations";
import { rupeeKey } from "@/lib/accounting/gst-reconcile";
import { indiaDay } from "@/lib/accounting/calendar";
type RecordData = Record<string, any>;
export async function handoff(data: RecordData, gst: RecordData, start: string, end: string) {
  const x = await import("xlsx");
  const book = x.utils.book_new();
  function sheet(name: string, headers: string[], rows: unknown[][]) {
    const ws = x.utils.aoa_to_sheet([
      ...(data.company.testing ? [["TEST DOCUMENT — NOT FOR TAX USE"]] : []),
      headers,
      ...rows,
    ]);
    ws["!cols"] = headers.map((h) => ({ wch: Math.max(18, h.length + 3) }));
    x.utils.book_append_sheet(book, ws, name);
  }
  const { gstr1: r, gstr3b: b } = gst;
  const day = (s: string) => indiaDay(new Date(s)).split("-").reverse().join("-");
  sheet(
    "CA review",
    ["Manual preparation", "Value"],
    [
      ["Supplier", data.company.legalName],
      ["GSTIN", data.company.gstin],
      ["Address", data.company.address],
      ["Period", start + " to " + end],
      ["Profile checks", data.company.missing.join(", ")],
      ["Portal comparisons", data.imports.join(", ")],
      [
        "Review before filing",
        "Verify completeness, tax treatment, IRNs, credit eligibility, adjustments and document series. Transfer reviewed figures to the latest portal utility.",
      ],
      [
        "Basis",
        "INR decimal strings. Invoice lines before notes. Only ITC reversal and reclaim adjustments enter estimates.",
      ],
    ],
  );
  const heads = ["Taxable", "CGST", "SGST", "IGST"];
  const tax = (v: RecordData) => [
    v.taxableAmount ?? v.taxableValue,
    v.cgstAmount,
    v.sgstAmount,
    v.igstAmount,
  ];
  const lines = r.invoices.flatMap((i: RecordData) =>
    i.items.map((v: RecordData) => [
      i.group,
      i.invoiceNumber,
      day(i.invoiceDate),
      i.customerGstin,
      i.snapshotPayload?.gstPolicy?.recipientName || i.customer.name,
      i.placeOfSupply,
      i.grandTotal,
      v.hsnSacCode,
      v.gstRatePercent,
      ...tax(v),
      i.irn || "",
      i.snapshotPayload?.gstPolicy?.issuer?.gstin || "Verify issuer",
    ]),
  );
  for (const [key, title] of [
    ["4", "B2B"],
    ["5", "B2CL"],
    ["7", "B2CS detail"],
    ["8", "Exempt nil non-GST"],
  ]) {
    sheet(
      title,
      [
        "Section",
        "Invoice",
        "Date",
        "GSTIN",
        "Recipient",
        "POS",
        "Invoice total (repeated)",
        "HSN or SAC",
        "Rate",
        ...heads,
        "IRN",
        "Issuer GSTIN",
      ],
      lines.filter((row: string[]) => row[0].startsWith(key)),
    );
  }
  const b2b = r.invoices
    .filter((i: RecordData) => i.group.startsWith("4A"))
    .flatMap((i: RecordData) => {
      const state = INDIAN_STATES.find((v) => v.code === i.placeOfSupply);
      const buckets = new Map<string, bigint>();
      for (const item of i.items)
        buckets.set(
          item.gstRatePercent,
          (buckets.get(item.gstRatePercent) ?? 0n) + rupeeKey(item.taxableValue),
        );
      return Array.from(buckets, ([rate, value]) => [
        i.customerGstin,
        i.snapshotPayload?.gstPolicy?.recipientName || i.customer.name,
        i.invoiceNumber,
        day(i.invoiceDate),
        i.grandTotal,
        state ? state.code + "-" + state.name : "VERIFY",
        "N",
        "",
        "Regular B2B",
        "",
        rate,
        String(value / 100n) + "." + String(value % 100n).padStart(2, "0"),
        "",
      ]);
    });
  sheet(
    "Regular B2B draft",
    [
      "GSTIN/UIN of Recipient",
      "Receiver Name",
      "Invoice Number",
      "Invoice date",
      "Invoice Value",
      "Place Of Supply",
      "Reverse Charge",
      "Applicable % of Tax Rate",
      "Invoice Type",
      "E-Commerce GSTIN",
      "Rate",
      "Taxable Value",
      "Cess Amount",
    ],
    b2b,
  );
  sheet(
    "Notes",
    ["Section", "Type", "Number", "Date", "Original", "GSTIN", ...heads, "Total"],
    r.creditDebitNotes.map((n: RecordData) => [
      n.group,
      n.noteType,
      n.noteNumber,
      day(n.noteDate),
      n.originalInvoiceNumber,
      n.customerGstin,
      ...tax(n),
      n.grandTotal,
    ]),
  );
  for (const segment of ["B2B", "B2C"])
    sheet(
      "HSN " + segment,
      ["HSN", "Description", "Unit", "Quantity", "Rate", ...heads],
      r.hsnSummary
        .filter((v: RecordData) => v.segment === segment)
        .map((v: RecordData) => [v.hsnSac, v.description, v.uom, v.totalQty, v.rate, ...tax(v)]),
    );
  sheet(
    "Documents",
    ["Type", "Number"],
    [
      ...r.invoices.map((i: RecordData) => ["Invoice", i.invoiceNumber]),
      ...data.cancelled.map((i: RecordData) => ["Cancelled invoice", i.invoiceNumber]),
      ...r.creditDebitNotes.map((n: RecordData) => [n.noteType, n.noteNumber]),
    ],
  );
  sheet(
    "3B estimate",
    ["Basis", ...heads],
    [
      ["Outward", ...tax(b.outwardSupplies)],
      ["Book ITC", ...tax(b.eligibleItc)],
      ["Blocked", ...tax(b.ineligibleItcSec17_5)],
      ...["openingCredits", "adjustedCredits", "itcCarriedForward"].map((k) => [
        k,
        "",
        ...(Array.isArray(b[k]) ? b[k] : [b[k]?.cgst, b[k]?.sgst, b[k]?.igst]),
      ]),
      ["Estimated cash due (total)", b.netTaxPayable],
    ],
  );
  sheet(
    "Adjustments",
    ["Month", "Type", "Reference", "Reason", ...heads],
    data.records
      .filter((v: RecordData) => v.kind === "ADJUST" && v.period >= start && v.period <= end)
      .map(({ period, payload: p }: RecordData) => [
        period,
        p.type,
        p.reference,
        p.reason,
        p.taxable,
        p.cgst,
        p.sgst,
        p.igst,
      ]),
  );
  const bill = (v: RecordData) => [
    v.gstin,
    v.number,
    v.date,
    v.taxable,
    v.cgst,
    v.sgst,
    v.igst,
    v.availability,
  ];
  const columns = ["Supplier", "Invoice", "Date", ...heads, "Status"];
  sheet("Purchases", columns, data.books.map(bill));
  for (const source of ["2B", "IMS"])
    sheet(
      source,
      ["Comparison", "Source", ...columns],
      data.comparisons[source].flatMap((m: RecordData) =>
        ["books", "portal"].flatMap((side) => m[side].map((v: RecordData) => [m.status, side, ...bill(v)])),
      ),
    );
  sheet(
    "Filing history",
    ["Return", "From", "Through", "Filed", "ARN", "Payment reference", "Paid", "Confirmed invoices"],
    data.records
      .filter((v: RecordData) => v.kind === "FILING" && v.period >= start && v.payload.start <= end)
      .map(({ period, payload: p }: RecordData) => [
        p.form,
        p.start,
        period,
        p.filed,
        p.arn,
        p.payment,
        p.paid,
        p.confirmed?.join(", "),
      ]),
  );
  x.writeFile(book, (data.company.testing ? "TEST-" : "") + "GST-CA-review-" + start + "-" + end + ".xlsx");
}
