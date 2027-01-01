export const common = ["customerCode","customerName","address","city","state","pincode","district","notes"];
export const fields = {
  customer: [...common,"primaryMobile","alternateMobile","whatsappNumber","email","gstin","pan","customerType","gstStatus","legalBusinessName","communicationAddress","businessType","openingBalance"],
  site: ["customerCode","customerName","siteName","siteCode",...common.slice(2),"siteInCharge","phone","email","siteOwnerName","siteOwnerContact","deliveryInstructions","projectType","customerMobile","customerGstin"],
};
export type Kind = keyof typeof fields;
export type Row = { kind: Kind; source: string; values: Record<string,string> };
export type Account = { id: string; name: string; customerCode: string; gstin?: string | null; primaryMobile?: string };
type Site = { customerId: string; siteCode: string; siteName: string; fullAddress: string };
export type Review = { error: string; match: string; target: string; skip: boolean };
const clean = (s?: string | null) => (s || "").normalize("NFKC").trim().replace(/\s+/g," ").toUpperCase();
const nameKey = (s: string) => clean(s).replace(/[.,]/g,"");

export function matchRows(rows: Row[], accounts: Account[], sites: Site[]) {
  const plan: Review[] = rows.map(() => ({ error: "", match: "", target: "", skip: false }));
  const pool = [...accounts];
  const seen = new Set<string>();
  // Customers always resolve first, independently of file or sheet order.
  for (const kind of ["customer","site"] as const) rows.forEach(({ kind: type, values: v }, i) => {
    if (type !== kind) return;
    const p = plan[i];
    const code = clean(v.customerCode);
    const name = nameKey(v.customerName);
    const gst = clean(kind === "customer" ? v.gstin : v.customerGstin);
    const byName = name ? pool.filter(c => nameKey(c.name) === name) : [];
    if (code && code === clean(v.pincode)) { p.error = "Customer code equals PIN. Verify the mapping."; return; }
    const byCode = code ? pool.filter(c => clean(c.customerCode) === code) : [];
    const byGst = gst ? pool.filter(c => clean(c.gstin) === gst) : [];
    if (!name && !code && !gst) { p.error = "Missing customer identity"; return; }
    const candidates = code ? byCode : byGst.length ? byGst : byName;
    if (candidates.length > 1) { p.error = "Ambiguous customer. Specify the correct customer code."; return; }
    const found = candidates[0];
    if (found && ((name && nameKey(found.name) !== name) ||
        (gst && found.gstin && clean(found.gstin) !== gst) || byGst.some(c => c.id !== found.id))) {
      p.error = "Customer identifiers disagree. Verify code, name and GSTIN."; return;
    }
    if (kind === "customer") {
      if (!found && (byName.some(c => !code || !c.customerCode || !c.id.startsWith("new:")) || byGst.length)) { p.error = "Existing name or GSTIN has another code. Verify the code."; return; }
      if (found) {
        if (v.primaryMobile && found.primaryMobile && !/^0+$/.test(found.primaryMobile) && v.primaryMobile.replace(/\D/g,"").slice(-10) !== found.primaryMobile.replace(/\D/g,"").slice(-10)) { p.error = "Customer phone conflicts with existing account"; return; }
        p.target = found.id;
        p.match = found.name + " " + found.customerCode;
        if (found.id.startsWith("new:")) p.error = "Repeated customer in upload. Keep one row.";
        else p.skip = true;
        return;
      }
      if (!name) { p.error = "Customer name required"; return; }
      p.target = "new:" + i;
      p.match = "New customer";
      pool.push({ id: p.target, name: v.customerName, customerCode: code, gstin: gst, primaryMobile: v.primaryMobile });
      return;
    }
    if (!found) { p.error = "No customer match. Check the code or supply an exact unique name."; return; }
    if (v.customerMobile && found.primaryMobile && !/^0+$/.test(found.primaryMobile) && v.customerMobile.replace(/\D/g,"").slice(-10) !== found.primaryMobile.replace(/\D/g,"").slice(-10)) { p.error = "Customer phone conflicts with site export"; return; }
    p.target = found.id;
    p.match = found.name + (found.customerCode ? " · " + found.customerCode : " · new") ;
    const siteCode = clean(v.siteCode);
    const key = JSON.stringify([found.id, nameKey(v.siteName), clean(v.address)]);
    const duplicate = sites.find(s => s.customerId === found.id && nameKey(s.siteName) === nameKey(v.siteName) && clean(s.fullAddress) === clean(v.address));
    if (siteCode && sites.some(s => clean(s.siteCode) === siteCode && s !== duplicate)) {
      p.error = "Site code already assigned"; return;
    }
    if (duplicate) { p.skip = true; return; }
    if (seen.has(key) || (siteCode && seen.has(siteCode))) p.error = "Repeated site in upload";
    seen.add(key);
    if (siteCode) seen.add(siteCode);
  });
  return plan;
}

export function mapSheet(kind: Kind, source: string, grid: string[][], header: number, columns: Record<string,number>): Row[] {
  const keys = Object.keys(columns);
  if (!grid[header] || !keys.length || new Set(Object.values(columns)).size !== keys.length ||
      keys.some(k => !fields[kind].includes(k) || !Number.isInteger(columns[k]) || columns[k] < 0 ||
        columns[k] >= grid[header].length)) throw Error("Invalid column mapping for " + source);
  const rows: Row[] = [];
  grid.forEach((cells,i) => {
    if (i <= header || !cells.some(Boolean) || cells.join("\t") === grid[header].join("\t")) return;
    const values = Object.fromEntries(keys.map(k => [k, String(cells[columns[k]] ?? "").trim()]));
    rows.push({ kind, source: source + " · row " + (i + 1), values });
  });
  return rows;
}
