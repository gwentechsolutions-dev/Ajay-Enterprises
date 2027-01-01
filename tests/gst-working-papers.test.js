import test from "node:test";
import assert from "node:assert/strict";
import { read2B, reconcile, outwardGroup, rupeeKey } from "../src/lib/accounting/gst-reconcile.ts";
const row = {
  gstin: "supplier",
  number: "AA/12",
  date: "2026-09-01",
  availability: "INPUT_GOODS",
  taxable: "100.1",
  cgst: "9",
  sgst: "9",
  igst: "0",
};
const p = { ...row, number: " aa/12 ", availability: "Y", taxable: "100.10" };
test("exact matching and ITC review", () => {
  const status = (a, b) => reconcile(a, b)[0].status;
  assert.equal(status([row], [p]), "Matched");
  assert.equal(status([row], [p, p]), "Duplicate");
  assert.equal(status([], [p]), "Portal only");
  assert.equal(status([row], []), "Books only");
  assert.equal(status([row], [{ ...p, availability: "REJECTED" }]), "Review portal status");
  assert.equal(status([{ ...row, availability: "BLOCKED" }], [p]), "Review book eligibility");
  assert.match(status([row], [{ ...p, taxable: "100.11" }]), /Mismatch.*taxable/);
  assert.equal(rupeeKey("999999999999999.99"), 99999999999999999n);
  assert.throws(() => rupeeKey("0.001"));
});
test("2B validates recipient and month", () => {
  const file = {
    gstin: "company",
    rtnprd: "092026",
    docdata: {
      b2b: [
        {
          ctin: "supplier",
          inv: [{ dt: "01-09-2026", inum: "AA/12", itcavl: "Y", txval: 100.1, cgst: 9, sgst: 9 }],
        },
      ],
    },
  };
  assert.throws(() => read2B(file, "company", "2026-10"));
  assert.throws(() => read2B(file, "other", "2026-09"));
  assert.deepEqual(read2B(file, "company", "2026-09"), [{ ...row, availability: "Y" }]);
});
test("supply classification respects invoice date, place, value and treatment", () => {
  const group = (v) =>
    outwardGroup({ isInterState: true, grandTotal: "100000.01", invoiceDate: "2024-08-01", ...v }).split(
      " ",
    )[0];
  assert.equal(group({}), "5");
  assert.equal(group({ grandTotal: "100000" }), "7");
  assert.equal(group({ invoiceDate: "2024-07-31" }), "7");
  assert.equal(group({ isInterState: false }), "7");
  assert.equal(group({ customerGstin: "registered" }), "4A");
  assert.equal(group({ snapshotPayload: { isBillOfSupply: true } }), "8");
  assert.equal(
    group({
      customerGstin: "registered",
      snapshotPayload: { gstPolicy: { rules: [{ treatment: "REVERSE_CHARGE" }] } },
    }),
    "4B",
  );
});

test("customer comparison checks amounts and portal status without inferring ITC",()=>{
 const sales=[{...row,availability:"OUTWARD"}]
 assert.equal(reconcile(sales,[p],true)[0].status,"Matched")
 assert.equal(reconcile(sales,[{...p,availability:"N"}],true)[0].status,"Review portal status")
 assert.match(reconcile(sales,[{...p,cgst:"8.99"}],true)[0].status,/cgst/)
})
