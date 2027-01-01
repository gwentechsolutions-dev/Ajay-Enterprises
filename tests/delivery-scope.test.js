import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";

const source = readFileSync(new URL("../src/lib/delivery-scope.ts", import.meta.url), "utf8");
const js = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const { deliveryScope } = await import("data:text/javascript;base64," + Buffer.from(js).toString("base64"));

const session = { id: "a", role: "DELIVERY_PERSONNEL", mobile: "+919876543210" };
const db = (users = [{ id: "a" }], drivers = [{ id: "d" }]) => ({
  user: { findMany: async () => users },
  driver: { findMany: async () => drivers },
});

test("both driver roles require a matching phone without a trip or an unambiguous trip driver", async () => {
  for (const role of ["DELIVERY_PERSONNEL", "DELIVERY_DRIVER"]) {
    const { where } = await deliveryScope(db(), { ...session, role });
    const [phone, trip] = where.OR;
    assert.equal(where.OR.length, 2);
    assert.ok(phone.driverPhone.in.includes("9876543210"));
    assert.deepEqual(phone.tripDeliveryNotes.none, { trip: { driverId: { not: null } } });
    assert.deepEqual(trip.tripDeliveryNotes, {
      some: { trip: { driverId: "d" } },
      none: { trip: { driverId: { not: "d" } } },
    });
  }
});

test("missing, conflicting and ambiguous driver identities fail closed", async () => {
  for (const [client, actor] of [
    [db(), null], [db(), { ...session, mobile: "" }], [db([{ id: "other" }]), session],
    [db([{ id: "a" }, { id: "b" }]), session], [db(undefined, [{ id: "d" }, { id: "e" }]), session],
  ]) assert.deepEqual((await deliveryScope(client, actor)).where, { id: { in: [] } });
});

test("owner retains access without a driver lookup", async () => {
  assert.deepEqual((await deliveryScope({}, { role: "OWNER" })).where, {});
});
