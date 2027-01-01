import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import ts from "typescript";

// Load the actual navigation and role checks without booting Next or connecting to a database.
function moduleUrl(path, replace = (source) => source) {
  const source = replace(readFileSync(path, "utf8"));
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  });
  return "data:text/javascript;base64," + Buffer.from(outputText).toString("base64");
}
const routing = moduleUrl("src/lib/portal-routing.ts");
const { isNavItemAllowedForRole, isExecutiveRole, isRouteAllowedForRole } = await import(routing);
const { navigationForRole, activeHref, portals } = await import(
  moduleUrl("src/components/layout/navigation.ts", (source) =>
    source.replace("@/lib/portal-routing", routing),
  )
);

const previousRoutes = [
  "/dashboard",
  "/inventory",
  "/delivery-notes",
  "/return-notes",
  "/operations/direct-transfers",
  "/stock-transfers",
  "/purchases",
  "/hiring-notes",
  "/movements",
  "/rentals",
  "/rentals/agreements",
  "/rentals/held-stock",
  "/rentals/statements",
  "/rentals/damage-loss",
  "/rentals/closures",
  "/invoices",
  "/purchases/bills",
  "/accounting",
  "/accounting/journals",
  "/accounting/payments",
  "/accounting/gst",
  "/accounting/reports",
  "/accounting/periods",
  "/customers",
  "/materials",
  "/suppliers",
  "/warehouses",
  "/branches",
  "/fleet",
  "/fleet/vehicles",
  "/fleet/drivers",
  "/fleet/trips",
  "/fleet/fuel",
  "/fleet/maintenance",
  "/labour",
  "/labour/workers",
  "/labour/attendance",
  "/labour/wages",
  "/labour/advances",
  "/material-maintenance",
  "/warehouse-portal",
  "/delivery-portal",
  "/reports",
  "/reports/rentals",
  "/reports/customers",
  "/reports/inventory",
  "/reports/financial",
  "/reports/fleet",
  "/reports/labour",
  "/reports/maintenance",
  "/company",
  "/users",
  "/roles",
  "/document-settings",
  "/audit-logs",
];

test("Owner has 15 modules and one active destination on nested pages", () => {
  const groups = navigationForRole("OWNER");
  assert.equal(groups.length, 7);
  assert.equal(groups.flatMap((g) => g.items).length, 15);
  for (const path of [
    "/rentals/held-stock",
    "/accounting/payments",
    "/purchases/bills",
    "/fleet/trips",
  ]) {
    assert.equal(activeHref(groups, path + "/detail"), path);
  }
});

for (const role of [
  "OWNER",
  "ADMIN",
  "ADMINISTRATOR",
  "ACCOUNTANT",
  "READ_ONLY",
  "AUDITOR",
  "WAREHOUSE_STAFF",
  "WAREHOUSE_OPERATOR",
  "WAREHOUSE_MANAGER",
  "DELIVERY_DRIVER",
  "DELIVERY_PERSONNEL",
  "DELIVERY_MANAGER",
  "LABOUR_SUPERVISOR",
]) {
  test(role + " keeps every authorised destination exactly once", () => {
    const items = navigationForRole(role).flatMap((g) => g.items);
    const links = items.flatMap((item) => item.links);
    if (isExecutiveRole(role)) links.push(...portals.filter((p) => isRouteAllowedForRole(role, p.href)));
    assert.deepEqual(
      links.map((link) => link.href).sort(),
      previousRoutes.filter((path) => isNavItemAllowedForRole(role, path)).sort(),
    );
    for (const { href } of links) {
      assert.ok(isRouteAllowedForRole(role, href));
      assert.ok(existsSync("src/app/(authenticated)" + href + "/page.tsx"), href);
    }
  });
}

test("Demo manager and its endpoints are retired", () => {
  for (const file of [
    "(authenticated)/demo-data/page.tsx",
    "api/v1/demo-data/route.ts",
    "api/v1/demo-data/clear/route.ts",
  ]) {
    assert.equal(existsSync("src/app/" + file), false);
  }
});
