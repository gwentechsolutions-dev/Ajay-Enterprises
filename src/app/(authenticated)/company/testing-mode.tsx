"use client";
import { useState } from "react";
import { useCurrentUser } from "@/lib/auth-context";
import { Button } from "@/components/ui/button";
import Link from "next/link";
export function TestingMode({ testing }: { testing: boolean }) {
  const { role } = useCurrentUser();
  const [confirm, set] = useState("");
  const [busy, wait] = useState(false);
  const [error, fail] = useState("");
  if (role !== "OWNER") return null;
  if (!testing)
    return (
      <p className="rounded-xl border bg-emerald-50 p-4 text-sm text-emerald-900">
        Live Mode · Testing is locked after handover.
      </p>
    );
  async function activate() {
    wait(true);
    try {
      const res = await fetch("/api/v1/company/go-live", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirmation: confirm }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw Error(data.error || "Activation failed");
      window.location.reload();
    } catch (e) {
      fail(e instanceof Error ? e.message : "Check your connection");
      wait(false);
    }
  }
  return (
    <section className="space-y-2 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
      <h2 className="font-semibold">Testing Mode is on</h2>
      <p>
        Invoices use test rates and carry a watermark. Filing confirmations are disabled. Review rates in{" "}
        <Link className="underline" href="/accounting/gst">
          GST Reports → GST settings
        </Link>
        .
      </p>
      <details>
        <summary className="cursor-pointer font-semibold">Prepare for Live Mode</summary>
        <p className="my-2">
          Complete the separate handover reset first. Save the verified company profile and enter CA-approved
          GST settings and rental rules. Activation is permanent and does not clear records.
        </p>
        <label>
          After CA approval, type GO LIVE
          <input
            className="mx-2 rounded border p-2"
            value={confirm}
            onChange={(e) => set(e.target.value)}
            autoComplete="off"
          />
        </label>
        <Button type="button" disabled={busy || confirm !== "GO LIVE"} isLoading={busy} onClick={activate}>
          Activate Live Mode
        </Button>
        {error && (
          <p role="alert" className="mt-2 text-red-700">
            {error}
          </p>
        )}
      </details>
    </section>
  );
}
