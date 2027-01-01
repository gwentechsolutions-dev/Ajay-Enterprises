import test from "node:test";
import assert from "node:assert/strict";
import ts from "typescript";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
function load(name, deps = {}) {
  const source = readFileSync(new URL("../src/lib/inventory/" + name, import.meta.url), "utf8");
  const js = ts.transpile(source, { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX });
  const exports = {};
  new Function("exports", "require", js)(exports, id => deps[id] ?? require(id));
  return exports;
}
const rules = load("check-stock.ts");
const { checkStock } = rules;
const item = { materialVariantId: "01234567-89ab-7cde-8123-123456789abc", ownershipType: "OWNED", dispatchedQty: 10 };
const row = { ...item, availableQty: "10.000" };
test("missing or ambiguous balances block the save, exact stock passes", () => {
  assert.match(checkStock([item], []), /Available 0/);
  assert.ok(checkStock([item], [row, row]));
  assert.equal(checkStock([item], [row]), "");
  assert.ok(checkStock([], [row]));
});
test("hired stock cannot cover an owned shortage", () => {
  assert.ok(checkStock([item], [{ ...row, availableQty: 9 }, { ...row, ownershipType: "HIRED_IN" }]));
});
test("combine repeated lines exactly at three decimal places", () => {
  const lines = [0.1, 0.2].map(quantity => ({ ...item, quantity }));
  assert.equal(checkStock(lines, [{ ...row, availableQty: "0.3" }]), "");
  assert.ok(checkStock(lines, [{ ...row, availableQty: "0.299" }]));
  for (const quantity of [0, -1, 0.0001, NaN, Infinity]) assert.ok(checkStock([{ ...item, quantity }], [row]));
});
test("transaction rechecks all lines together and fails closed on database errors", async () => {
  const { requireStock, StockError } = load("require-stock.ts", { "./check-stock": rules });
  const scope = { warehouseId: item.materialVariantId };
  let calls = 0;
  const tx = { $queryRaw: async () => { calls++; return [row]; } };
  await assert.rejects(requireStock(tx, scope, [item, item]), StockError);
  assert.equal(calls, 1);
  await assert.rejects(requireStock({ $queryRaw: async () => { throw Error("offline"); } }, scope, [item]), /offline/);
});
test("pending, failed and stale yard responses block submission", () => {
  let result;
  const hook = load("use-yard-stock.tsx", {
    "./check-stock": rules,
    react: { useEffect() {}, useState: initial => [initial === undefined ? result : initial, () => {}] },
  });
  const blocked = () => Boolean(hook.useYardStock(true, "a", [item]).problem);
  assert.ok(blocked());
  result = { yard: "warehouseId=a" };
  assert.ok(blocked());
  result = { yard: "warehouseId=b", rows: [row] };
  assert.ok(blocked());
  result = { yard: "warehouseId=a", rows: [row] };
  assert.equal(blocked(), false);
});

test("manual outbound movements require a matching source location", () => {
  const { createMovementSchema } = load("../schemas/inventory.ts");
  const movement = { ...item, movementType: "DELIVERY_TO_CUSTOMER", quantity: 1 };
  assert.equal(createMovementSchema.safeParse(movement).success, false);
  const yard = { ...movement, sourceLocationType: "WAREHOUSE" };
  assert.equal(createMovementSchema.safeParse(yard).success, false);
  assert.equal(createMovementSchema.safeParse({ ...yard, sourceWarehouseId: item.materialVariantId }).success, true);
  assert.equal(createMovementSchema.safeParse({ ...movement, movementType: "CUSTOMER_RETURN", sourceLocationType: "CUSTOMER_SITE" }).success, false);
});
