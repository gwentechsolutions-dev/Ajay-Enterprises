"use client";

import { useEffect, useState } from "react";
import { checkStock, stockKey, type Balance, type Demand } from "./check-stock";

export function useYardStock(open: boolean, yard: string, items: Demand[], site = false) {
  const key = (site ? "siteId=" : "warehouseId=") + encodeURIComponent(yard);
  const [result, setResult] = useState<{ yard: string; rows?: Balance[] }>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    setResult(undefined);
    if (!open || !yard) return;
    const controller = new AbortController();
    let active = true;
    const timer = setTimeout(() => controller.abort(), 12000);
    fetch("/api/v1/inventory/stock-balances?compact=1&" + key,
      { cache: "no-store", signal: controller.signal })
      .then(async res => {
        const json = await res.json();
        if (!res.ok || !json.success || !Array.isArray(json.data)) throw Error();
        if (active) setResult({ yard: key, rows: json.data });
      })
      .catch(() => { if (active) setResult({ yard: key }); })
      .finally(() => clearTimeout(timer));
    return () => { active = false; clearTimeout(timer); controller.abort(); };
  }, [open, yard, key, attempt]);
  const current = open && yard && result?.yard === key ? result : undefined;
  const pending = Boolean(yard && !current);
  const error = Boolean(current && !current.rows);
  const stocks: Record<string, number> = {};
  for (const row of current?.rows ?? []) stocks[stockKey(row)] = Number(row.availableQty);
  const problem = !yard ? "Select a source location." : pending ? "Checking stock…" :
    error ? "Unable to verify stock." : checkStock(items, current?.rows ?? []);
  return { stocks, pending, error, problem, retry: () => { setResult(undefined); setAttempt(n => n + 1); } };
}

export function StockNotice({ check }: { check: ReturnType<typeof useYardStock> }) {
  if (!check.problem) return null;
  return <div role="status" className={check.pending ? "text-sm text-slate-600" : "text-sm text-red-700"}>
    {check.problem} {!check.pending && <button type="button" className="underline" onClick={check.retry}>Recheck stock</button>}
  </div>;
}
