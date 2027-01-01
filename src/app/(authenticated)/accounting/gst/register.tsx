"use client";
import { read2B, reconcile } from "@/lib/accounting/gst-reconcile";
import { handoff } from "./handoff";
import React, { useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { SearchableCombobox } from "@/components/ui/searchable-combobox";
import { WhatsAppIcon } from "@/components/ui/whatsapp-share-button";
import { display, inr, paise } from "@/lib/accounting/report-display";
import { indiaDay } from "@/lib/accounting/calendar";

export const tabs = [
  "Overview",
  "GSTR1",
  "GSTR3B",
  "Reconciliation",
  "ITC register",
  "Customer statements",
  "Filing history",
  "GST settings",
] as const;
type Data = Record<string, any>;
const endpoint = "/api/v1/accounting/gst-register";
const heads = ["cgst", "sgst", "igst"];
const returns = ["GSTR-1", "GSTR-3B", "IFF"];
const categories = [
  "RENTAL",
  "DAMAGE_CHARGE",
  "MISSING_CHARGE",
  "TRANSPORT",
  "SALES",
  "LABOUR",
  "SCRAP",
  "SERVICE",
  "DEPOSIT",
  "OTHER",
];
const money = "text";
const controls: Record<string, Record<string, string | string[]>> = {
  CONFIG: {
    frequency: ["MONTHLY", "QUARTERLY"],
    einvoice: ["REVIEW", "REQUIRED", "EXEMPT"],
    turnover: money,
    reason: "text",
  },
  RULE: {
    category: categories,
    code: "text",
    description: "text",
    rate: money,
    treatment: ["TAXABLE", "EXEMPT", "NIL", "NON_GST", "REVERSE_CHARGE"],
    basis: ["RECIPIENT", "SITE", "SUPPLIER"],
    effective: "date",
    credit: ["REVIEW", "ELIGIBLE", "BLOCKED"],
  },
  DUE: { form: returns, due: "date" },
  OPENING: { source: "text", cgst: money, sgst: money, igst: money },
  ADJUST: {
    type: ["Amendment", "Advance received", "Advance adjusted", "ITC reversal", "ITC reclaim", "RCM review"],
    reference: "text",
    reason: "text",
    taxable: money,
    cgst: money,
    sgst: money,
    igst: money,
  },
  FILING: { form: returns, arn: "text", filed: "date", payment: "text", paid: money },
  IMPORT: { source: ["2B", "IMS"] },
};
const titles: Record<string, string> = {
  CONFIG: "Filing preferences",
  RULE: "Add an effective tax rule",
  DUE: "Set a filing reminder",
  OPENING: "Confirm opening ITC",
  ADJUST: "Record a CA adjustment",
  FILING: "Record a filed return",
  IMPORT: "Import supplier invoices",
};
const labels: Record<string, string> = {
  code: "HSN / SAC",
  basis: "Place of supply basis",
  description: "Classification description",
  turnover: "Highest relevant annual turnover (₹)",
  einvoice: "E-invoice assessment by CA",
  frequency: "Return frequency",
  reason: "CA review / basis",
  effective: "Effective from",
  rate: "GST rate (%)",
  credit: "Purchase ITC guidance",
  arn: "Acknowledgement reference (ARN)",
  payment: "Challan / payment reference or N/A",
  paid: "Amount paid (₹)",
  filed: "Filing date",
  source: "Source",
  due: "Due date",
  reference: "Original document / reference",
  taxable: "Taxable amount (₹)",
};
const normalize = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
const headers = ["gstin", "number", "date", "taxable", "cgst", "sgst", "igst", "availability"];
async function readImport(file: File, source: string) {
  if (file.size > 10 * 1024 * 1024) throw Error("Choose a file under 10 MB");
  if (file.name.toLowerCase().endsWith(".json") && source === "2B")
    return { json: JSON.parse(await file.text()) };
  const x = await import("xlsx");
  const wb = x.read(await file.arrayBuffer(), { type: "array", cellDates: true, sheetRows: 10002 });
  const sheet = wb.Sheets[wb.SheetNames[0]];
  const rows = x.utils.sheet_to_json<any[]>(sheet, {
    header: 1,
    raw: false,
    dateNF: "yyyy-mm-dd",
    defval: "",
  });
  const cols = rows.shift()?.map((v) => normalize(String(v))) ?? [];
  if (headers.some((h) => !cols.includes(h)))
    throw Error("Use the import template. Dates must use YYYY-MM-DD.");
  if (rows.length > 10000) throw Error("Maximum 10,000 invoices. Import the complete month.");
  return {
    rows: rows
      .filter((row) => row.some(Boolean))
      .map((row) => Object.fromEntries(headers.map((k) => [k, String(row[cols.indexOf(k)]).trim()]))),
  };
}
export function Grid({ title, cols, rows }: { title: string; cols: string[]; rows: any[][] }) {
  return (
    <div className="rounded-xl border bg-white overflow-auto p-4">
      <h3 className="mb-3 text-sm font-bold text-[#0B1E36]">{title}</h3>
      <table className="w-full text-xs text-left tabular-nums">
        <thead className="bg-slate-50 text-slate-600">
          <tr>
            {cols.map((c) => (
              <th key={c} className="whitespace-nowrap p-2">
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="border-t">
              {r.map((v, j) => (
                <td className="p-2" key={j}>
                  {v ?? "—"}
                </td>
              ))}
            </tr>
          ))}
          {!rows.length && (
            <tr>
              <td className="p-3 text-slate-500" colSpan={cols.length}>
                No records for this selection.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
function Entry({
  kind,
  start,
  end,
  reload,
}: {
  kind: string;
  start: string;
  end: string;
  reload: () => void;
}) {
  const [values, set] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, fail] = useState("");
  const formType = values.form || "GSTR-1";
  const closing = kind === "FILING" && formType === "GSTR-3B";
  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    fail("");
    try {
      const data = new FormData(e.currentTarget);
      const payload: Data = {};
      for (const [key, field] of Object.entries(controls[kind]))
        payload[key] = Array.isArray(field) ? values[key] || field[0] : data.get(key);
      if (kind === "FILING") {
        payload.start = start;
        payload.confirmed = String(data.get("confirmed") || "")
          .split(/[,\n]/)
          .map((n) => n.trim())
          .filter(Boolean);
      }
      if (closing) payload.closing = Object.fromEntries(heads.map((h) => [h, data.get(h)]));
      if (kind === "IMPORT")
        Object.assign(payload, await readImport(data.get("import") as File, payload.source));
      const body = new FormData();
      body.set("kind", kind);
      body.set("period", kind === "OPENING" ? start : end);
      body.set("payload", JSON.stringify(payload));
      if (kind === "FILING") body.set("proof", data.get("proof")!);
      const res = await fetch(endpoint, { method: "POST", body });
      const result = await res.json();
      if (!res.ok) throw Error(result.error || "Could not save");
      toast.success("Saved to the GST register");
      reload();
    } catch (err: any) {
      fail(err.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <details className="rounded-xl border bg-white p-4 print:hidden">
      <summary className="cursor-pointer text-sm font-semibold text-[#0B1E36]">{titles[kind]}</summary>
      <form onSubmit={submit} className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3 text-xs">
        <p className="col-span-full text-slate-600">
          {
            (
              {
                CONFIG:
                  "Record your CA’s conclusion, including exemptions and applicable years. No IRN is generated here.",
                RULE: "The most recent effective version for a category applies to new invoices. For exempt or reverse charge, enter 0 for tax collected. Use site only where the supply requires it.",
                IMPORT:
                  "Select a single month. Use GSTR-2B B2B JSON or the spreadsheet layout below. Latest import replaces the comparison for that month. Earlier copies are retained. Portal actions remain manual.",
                FILING:
                  "Record only after manual filing. This confirms the return period, not inclusion of each invoice. Attach the portal acknowledgement. For GSTR-3B enter confirmed closing credits.",
                ADJUST:
                  "Append an adjustment for CA review. Only ITC reversal and reclaim amounts adjust this estimate. No posted document changes.",
                OPENING:
                  "Enter confirmed credits at the start of " +
                  start +
                  ". This overrides the preceding month’s recorded closing credit.",
                DUE: "Enter the applicable deadline confirmed by your CA. Reminders appear in the GST overview.",
              } as Data
            )[kind]
          }
        </p>
        {Object.entries(controls[kind]).map(([k, f]) => (
          <div key={k}>
            <label htmlFor={kind + k} className="block mb-1 font-medium">
              {labels[k] || k.toUpperCase()} *
            </label>
            {Array.isArray(f) ? (
              <SearchableCombobox
                value={values[k] || f[0]}
                options={f.map((value) => ({ value, label: value.replaceAll("_", " ") }))}
                onChange={(v) => set({ ...values, [k]: v })}
                allowClear={false}
              />
            ) : (
              <input
                id={kind + k}
                type={f}
                name={k}
                required
                className="w-full rounded-lg border p-2.5"
                placeholder={heads.includes(k) ? "0.00" : labels[k] || k}
              />
            )}
          </div>
        ))}
        {kind === "FILING" && !closing && (
          <label>
            Invoice numbers confirmed by CA (optional, comma separated)
            <textarea name="confirmed" className="block w-full rounded-lg border p-2" />
          </label>
        )}
        {closing &&
          heads.map((key) => (
            <label key={key}>
              Closing {key.toUpperCase()} *
              <input
                name={key}
                required
                placeholder="0.00"
                className="block w-full rounded-lg border p-2.5"
              />
            </label>
          ))}
        {kind === "FILING" && (
          <label>
            Acknowledgement and applicable challan in one PDF *
            <input type="file" name="proof" accept=".pdf" required className="block py-2" />
          </label>
        )}
        {kind === "IMPORT" && (
          <>
            <label>
              Portal data *
              <input type="file" name="import" accept=".json,.csv,.xlsx" required className="block py-2" />
            </label>
            <a
              className="text-blue-700 underline"
              download="GST-import.csv"
              href={"data:text/csv;charset=utf-8," + encodeURIComponent(headers.join(",") + "\n")}
            >
              Download import template
            </a>
          </>
        )}
        {error && (
          <p role="alert" className="col-span-full text-red-700">
            {error}
          </p>
        )}
        <div className="col-span-full">
          <Button disabled={busy || (kind === "IMPORT" && start !== end)} isLoading={busy} type="submit">
            {titles[kind]}
          </Button>
        </div>
      </form>
    </details>
  );
}
function CustomerMatch({ selected, issuer, period }: { selected: Data[]; issuer: string; period: string }) {
  const [matches, setMatches] = useState<ReturnType<typeof reconcile> | null>(null);
  const [error, setError] = useState("");
  const recipient = selected[0]?.customerGstin;
  if (
    !issuer ||
    !recipient ||
    !selected.every(
      (i) =>
        i.customerGstin === recipient &&
        (!i.snapshotPayload?.gstPolicy || i.snapshotPayload.gstPolicy.issuer.gstin === issuer),
    )
  )
    return null;
  async function compare(file: File) {
    setMatches(null);
    setError("");
    try {
      if (file.size > 10485760) throw Error("Maximum file size is 10 MB");
      const portal = read2B(JSON.parse(await file.text()), recipient, period).filter(
        (r) => r.gstin === issuer,
      );
      const books = selected.map((i) => ({
        gstin: issuer,
        number: i.invoiceNumber,
        date: indiaDay(new Date(i.invoiceDate)),
        taxable: i.taxableAmount,
        cgst: i.cgstAmount,
        sgst: i.sgstAmount,
        igst: i.igstAmount,
        availability: "OUTWARD",
      }));
      setMatches(reconcile(books, portal, true));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Check the JSON file");
    }
  }
  return (
    <div className="space-y-2">
      <div className="print:hidden text-xs">
        <label>
          Compare with customer-authorised GSTR-2B B2B JSON for {period}
          <input
            type="file"
            accept=".json"
            className="block my-2"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void compare(file);
              e.target.value = "";
            }}
          />
        </label>
        This comparison runs in your browser. Only invoices from this supplier are displayed. Review timing
        differences separately.
        {error && (
          <p role="alert" className="text-red-700">
            {error}
          </p>
        )}
      </div>
      {matches && (
        <Grid
          title="Customer GSTR-2B comparison · invoices only"
          cols={["Invoice", "Result", "Portal status"]}
          rows={matches.map((m) => [(m.books[0] || m.portal[0]).number, m.status, m.portal[0]?.availability])}
        />
      )}
    </div>
  );
}
export function Register({
  tab,
  start,
  end,
  data,
  gst,
  reload,
}: {
  tab: string;
  start: string;
  end: string;
  data: Data;
  gst: Data;
  reload: () => void;
}) {
  const [source, choose] = useState("2B");
  const [customer, select] = useState(
    () => new URLSearchParams(window.location.search).get("customer") || "",
  );
  const { company, records, books, comparisons } = data;
  const all = (kind: string): Data[] => records.filter((r: Data) => r.kind === kind);
  const inRange = (r: Data) => r.period >= start && r.period <= end;
  const entries = (...kinds: string[]) =>
    data.canEdit && ((company.testing && !company.staging) || !company.missing.length)
      ? kinds
          .filter(
            (k) =>
              !(company.testing && k === "FILING") && (!company.staging || ["RULE", "CONFIG"].includes(k)),
          )
          .map((kind) => <Entry key={kind} {...{ kind, start, end, reload }} />)
      : null;
  const invoices: Data[] = gst.gstr1.invoices,
    notes: Data[] = gst.gstr1.creditDebitNotes;
  const config = all("CONFIG")[0]?.payload;
  const filings = all("FILING");
  const due = all("DUE").filter(
    (r, i, a) =>
      a.findIndex((t) => t.period === r.period && t.payload.form === r.payload.form) === i &&
      !filings.some((f) => f.period === r.period && f.payload.form === r.payload.form),
  );
  const metadata = (
    <div data-summary className="rounded-xl bg-[#0B1E36] p-4 text-sm text-white">
      {company.legalName || "Company GST details incomplete"} · {company.gstin || "GSTIN pending"} · {start} –{" "}
      {end}
    </div>
  );
  const notices =
    company.testing && !company.staging ? (
      <p className="text-sm text-amber-900">
        Testing Mode · Demo rates are separate from live settings. Filing confirmations are disabled.
      </p>
    ) : company.staging && !company.missing.length ? (
      <p>Enter CA-approved live rules before activating Live Mode in Company Settings.</p>
    ) : company.missing.length ? (
      <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
        Before invoicing, complete{" "}
        <Link href="/company" className="underline">
          Company Profile
        </Link>{" "}
        · {company.missing.join(", ")}. GST register entries require a verified profile.
      </p>
    ) : null;
  if (tab === "Customer statements") {
    const people = new Map<string, string>();
    for (const i of invoices)
      people.set(i.customerId, i.snapshotPayload?.gstPolicy?.recipientName || i.customer.name);
    for (const n of notes) people.set(n.customerId, n.customerName);
    const selected = invoices.filter((i) => i.customerId === customer);
    const rows = [
      ...selected.map((i) => ({
        ...i,
        date: i.invoiceDate,
        number: i.invoiceNumber,
        total: i.grandTotal,
        sign: 1n,
      })),
      ...notes
        .filter((n) => n.customerId === customer)
        .map((n) => ({
          ...n,
          date: n.noteDate,
          number: n.noteNumber,
          total: n.grandTotal,
          sign: n.noteType === "CREDIT_NOTE" ? -1n : 1n,
        })),
    ].sort((a, b) => a.date.localeCompare(b.date));
    const keys = ["taxableAmount", "cgstAmount", "sgstAmount", "igstAmount", "total"];
    const totals = keys.map((k) =>
      display(rows.reduce((sum, r: Data) => sum + (paise(r[k]) ?? 0n) * BigInt(r.sign), 0n)),
    );
    const message = [
      ...(company.testing ? ["TEST DOCUMENT — NOT FOR TAX USE"] : []),
      company.legalName,
      people.get(customer),
      "GST statement " + start + " to " + end,
      ...rows.map(
        (r: Data) =>
          r.number +
          " · " +
          display((paise(r.total) ?? 0n) * BigInt(r.sign)) +
          (r.id ? " " + window.location.origin + "/slips/invoices/" + r.id : ""),
      ),
      "Net " + totals[4],
      "For reconciliation only. Check GSTR-2B and eligibility with your CA.",
    ].join("\n");
    return (
      <>
        {metadata}
        <div className="max-w-md print:hidden">
          <SearchableCombobox
            value={customer}
            onChange={select}
            placeholder="Find a customer with activity"
            options={[...people].map(([value, label]) => ({ value, label }))}
          />
        </div>
        {rows.length ? (
          <>
            <h2 className="font-bold">{people.get(customer)} · Customer GST statement</h2>
            {start === end && (
              <CustomerMatch
                key={customer + start}
                selected={selected}
                issuer={company.gstin}
                period={start}
              />
            )}
            <Grid
              title="Invoices and adjustments"
              cols={[
                "Date",
                "Document",
                "Original invoice",
                "Place of supply",
                "GSTIN",
                "Taxable",
                "CGST",
                "SGST",
                "IGST",
                "Total",
                "GSTR-1 period status",
              ]}
              rows={rows
                .map((r: Data) => {
                  const day = indiaDay(new Date(r.date));
                  const filing = filings.find(
                    (f) =>
                      f.payload.form === "GSTR-1" &&
                      f.payload.start <= day.slice(0, 7) &&
                      f.period >= day.slice(0, 7),
                  );
                  return [
                    day,
                    r.id ? (
                      <a
                        className="underline"
                        href={"/slips/invoices/" + r.id}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        {r.number}
                      </a>
                    ) : (
                      r.number
                    ),
                    r.originalInvoiceNumber || "—",
                    r.placeOfSupply || "—",
                    r.customerGstin || "Unregistered",
                    ...keys.map((k) => display((paise(r[k]) ?? 0n) * BigInt(r.sign))),
                    filing
                      ? (r.id && filing.payload.confirmed?.includes(r.number)
                          ? "CA confirmed · "
                          : "Period only · ") + filing.payload.arn
                      : "Unconfirmed",
                  ];
                })
                .concat([["Net", "", "", "", "", ...totals, ""]])}
            />
            <p data-summary className="text-xs">
              A period ARN does not confirm individual invoices or credit eligibility. Reconcile against
              GSTR-2B.
            </p>
            {data.canExport && (
              <a
                className="inline-flex gap-2 rounded-lg bg-emerald-700 text-white p-3 text-sm print:hidden"
                href={
                  "https://wa.me/?text=" +
                  encodeURIComponent(
                    message.length < 1600
                      ? message
                      : message.split("\n").slice(0, 3).join("\n") +
                          " · Net " +
                          totals[4] +
                          " · Please attach the exported statement.",
                  )
                }
                target="_blank"
                rel="noopener noreferrer"
              >
                <WhatsAppIcon className="w-5 h-5" />
                Share {message.length < 1600 ? "statement" : "summary"} on WhatsApp
              </a>
            )}
          </>
        ) : (
          <p>Select a customer with activity during the selected period.</p>
        )}
      </>
    );
  }
  const matches: Data[] = comparisons[source];
  const adjustments = all("ADJUST").filter(inRange);
  return (
    <>
      {metadata}
      {notices}
      {tab === "Overview" && (
        <>
          {data.canExport && (
            <Button
              className="print:hidden"
              onClick={() =>
                handoff(data, gst, start, end).catch(() => toast.error("Workbook export failed"))
              }
            >
              Download CA workbook
            </Button>
          )}
          <div data-summary className="grid gap-3 sm:grid-cols-3">
            {[
              ["Taxable value", inr(gst.gstr1.netTaxable)],
              ["Output tax", inr(gst.gstr1.netTotalTax)],
              ["Estimated cash due", inr(gst.gstr3b.netTaxPayable)],
              ["Purchase invoices", books.length],
              [
                "2B exceptions",
                comparisons["2B"].length
                  ? comparisons["2B"].filter((r: Data) => r.status !== "Matched").length
                  : "No import",
              ],
              ["Filing cycle", config?.frequency || "Set up required"],
            ].map(([label, value]) => (
              <div key={label} className="border rounded-xl p-4 bg-white text-sm">
                {label}
                <strong className="block mt-2 text-lg">{value}</strong>
              </div>
            ))}
          </div>
          <Grid
            title="Upcoming and overdue filings"
            cols={["Period", "Return", "Due", "Status"]}
            rows={due.map((r) => [
              r.period,
              r.payload.form,
              r.payload.due,
              r.payload.due < indiaDay() ? "Overdue" : "Upcoming",
            ])}
          />
          <Grid
            title="Invoice checks"
            cols={["Invoice", "Customer", "Review"]}
            rows={invoices.flatMap((i) => {
              const warnings = [
                !i.snapshotPayload?.gstPolicy && "Legacy issuer details",
                i.snapshotPayload?.gstPolicy?.eInvoiceReview && !i.irn && "Review IRN",
                i.customerGstin !== i.customer.gstin && "GSTIN differs from master",
                !i.customerGstin && i.customer.gstStatus === "REGISTERED" && "Missing GSTIN",
              ].filter(Boolean);
              return warnings.length ? [[i.invoiceNumber, i.customer.name, warnings.join(", ")]] : [];
            })}
          />
          <Grid
            title="Documents · Table 13 working register"
            cols={["Series", "Issued", "Cancelled", "Cancelled numbers"]}
            rows={[
              [
                "Invoices",
                invoices.length,
                data.cancelled.length,
                data.cancelled.map((i: Data) => i.invoiceNumber).join(", "),
              ],
              ["Credit notes", notes.filter((n) => n.noteType === "CREDIT_NOTE").length, "Review", ""],
              ["Debit notes", notes.filter((n) => n.noteType === "DEBIT_NOTE").length, "Review", ""],
            ]}
          />
        </>
      )}
      {tab === "Reconciliation" && (
        <>
          {entries("IMPORT")}
          <div className="flex gap-2 print:hidden">
            {["2B", "IMS"].map((v) => (
              <Button key={v} variant={v === source ? "default" : "outline"} onClick={() => choose(v)}>
                {v}
              </Button>
            ))}
          </div>
          <p data-summary className="text-xs">
            Imported periods · {data.imports.join(", ") || "None"}. Comparisons cover supplier B2B invoices
            only. Check notes, imports, timing and eligibility separately.
          </p>
          <Grid
            title={source + " reconciliation"}
            cols={[
              "Result",
              "Supplier GSTIN",
              "Invoice",
              "Source",
              "Date",
              "Taxable",
              "CGST",
              "SGST",
              "IGST",
              "Eligibility / action",
            ]}
            rows={matches.flatMap((r) =>
              ["books", "portal"].flatMap((side) =>
                r[side].map((b: Data) => [
                  r.status,
                  b.gstin,
                  b.number,
                  side,
                  b.date,
                  inr(b.taxable),
                  ...heads.map((h) => inr(b[h])),
                  b.availability,
                ]),
              ),
            )}
          />
        </>
      )}
      {tab === "ITC register" && (
        <>
          {entries("OPENING", "ADJUST")}
          <Grid
            title="Input credit estimate"
            cols={["Head", "Opening", "Book eligible", "Adjusted", "Estimated carry", "Cash due"]}
            rows={heads.map((h, i) => {
              const g = gst.gstr3b;
              return [
                h.toUpperCase(),
                inr(g.openingCredits?.[h]),
                inr(g.eligibleItc[h]),
                inr(g.adjustedCredits[i]),
                inr(g.itcCarriedForward[h]),
                inr(g.netPayable[h]),
              ];
            })}
          />
          <Grid
            title="Purchase register"
            cols={["Supplier GSTIN", "Invoice", "Date", "Taxable", "CGST", "SGST", "IGST", "Classification"]}
            rows={books.map((b: Data) => [
              b.gstin,
              b.number,
              b.date,
              inr(b.taxable),
              ...heads.map((h) => inr(b[h])),
              b.availability,
            ])}
          />
          <Grid
            title="CA adjustments · only ITC reversals and reclaims change the estimate"
            cols={["Period", "Type", "Reference", "Reason", "Taxable", "CGST", "SGST", "IGST"]}
            rows={adjustments.map((r) => [
              r.period,
              r.payload.type,
              r.payload.reference,
              r.payload.reason,
              inr(r.payload.taxable),
              ...heads.map((h) => inr(r.payload[h])),
            ])}
          />
        </>
      )}
      {tab === "Filing history" && (
        <>
          {company.testing && <p>Filing confirmations are disabled in Testing Mode.</p>}
          {entries("DUE", "FILING")}
          <Grid
            title="Manually recorded filings"
            cols={["From", "Through", "Return", "Filed", "ARN", "Payment", "Paid", "Proof"]}
            rows={filings.map((r) => [
              r.payload.start,
              r.period,
              r.payload.form,
              r.payload.filed,
              r.payload.arn,
              r.payload.payment,
              inr(r.payload.paid),
              r.proof ? (
                <a
                  href={endpoint + "?start=" + start + "&end=" + end + "&evidence=" + r.id}
                  className="underline"
                >
                  PDF
                </a>
              ) : (
                "—"
              ),
            ])}
          />
        </>
      )}
      {tab === "GST settings" && (
        <>
          {entries("CONFIG", "RULE")}
          <p data-summary className="text-sm">
            Cycle · {config?.frequency || "Unset"} · E-invoice review · {config?.einvoice || "Pending"} ·
            Turnover {inr(config?.turnover)} · {config?.reason}
          </p>
          <Grid
            title="Tax master · effective versions"
            cols={[
              "From",
              "Category",
              "HSN/SAC",
              "Description",
              "GST %",
              "Treatment",
              "Place rule",
              "Input guidance",
            ]}
            rows={[...all("RULE"), ...(company.defaults || []).map((payload: Data) => ({ payload }))].map(
              ({ payload: p }) => [
                p.effective,
                p.category,
                p.code,
                p.description,
                p.rate,
                p.treatment,
                p.basis,
                p.credit,
              ],
            )}
          />
        </>
      )}
    </>
  );
}
