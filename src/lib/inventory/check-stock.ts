export type Demand = {
  materialVariantId: string;
  ownershipType?: string;
  quantity?: unknown;
  dispatchedQty?: unknown;
  transferQty?: unknown;
};
export type Balance = Demand & { availableQty: unknown };

export function stockKey(line: Demand) {
  return line.materialVariantId.toLowerCase() + ":" + (line.ownershipType ?? "OWNED");
}

// Compare integer thousandths, matching DECIMAL(12,3) without float rounding.
function units(value: unknown) {
  const match = /^(\d{1,9})(?:\.(\d{1,3}))?$/.exec(String(value));
  return match ? BigInt(match[1] + (match[2] ?? "").padEnd(3, "0")) : null;
}

export function checkStock(lines: Demand[], rows: Balance[]) {
  const available = new Map<string, bigint>();
  const required = new Map<string, bigint>();
  if (!lines.length) return "Add a material to check stock.";
  const keys = new Set(lines.filter(line => line?.materialVariantId).map(stockKey));
  for (const row of rows) {
    const key = stockKey(row);
    if (!keys.has(key)) continue;
    const qty = units(row.availableQty);
    if (qty === null || available.has(key)) return "Stock balance is ambiguous. Verify inventory before proceeding.";
    available.set(key, qty);
  }
  for (const [index, line] of lines.entries()) {
    const qty = units(line?.quantity ?? line?.dispatchedQty ?? line?.transferQty);
    if (!line?.materialVariantId || !qty || !["OWNED", "HIRED_IN"].includes(line.ownershipType ?? "OWNED"))
      return "Select a material and enter a positive quantity with up to three decimal places.";
    const key = stockKey(line);
    const total = (required.get(key) ?? 0n) + qty;
    required.set(key, total);
    const stock = available.get(key) ?? 0n;
    if (total > stock) return "Insufficient stock on line " + (index + 1) + " (" + (line.ownershipType ?? "OWNED") +
      "). Available " + Number(stock) / 1000 + ", requested across lines " + Number(total) / 1000 + ".";
  }
  return "";
}
