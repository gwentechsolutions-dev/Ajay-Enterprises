import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";

const source = readFileSync(new URL("../src/lib/client-cache.ts", import.meta.url), "utf8");
const js = ts.transpile(source, { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 });
const { fetchWithClientCache: read, invalidateClientCache: invalidate } =
  await import("data:text/javascript;base64," + Buffer.from(js).toString("base64"));

const response = data => ({ ok: true, json: async () => ({ success: true, data }) });

test("a delayed list response cannot undo a confirmed save", async t => {
  let finish;
  const mock = t.mock.method(globalThis, "fetch", () => new Promise(resolve => { finish = resolve; }));
  const key = "/api/v1/materials/variants";
  const old = read(key);
  const duplicate = read(key);
  assert.equal(mock.mock.callCount(), 1);
  invalidate("/api/v1/materials");
  mock.mock.mockImplementation(async () => response("updated"));
  assert.equal(await read(key, { forceRefresh: true }), "updated");
  finish(response("old"));
  assert.deepEqual(await Promise.all([old, duplicate, read(key)]), Array(3).fill("updated"));
  assert.equal(mock.mock.callCount(), 2);
});

test("a stock transfer clears dashboard and inventory projections", async t => {
  let version = 1;
  t.mock.method(globalThis, "fetch", async () => response(version));
  const keys = ["/api/v1/dashboard?period=THIS_MONTH", "/api/v1/inventory/dashboard-summary"];
  for (const key of keys) assert.equal(await read(key), 1);
  version++;
  invalidate("/api/v1/stock-transfers");
  for (const key of keys) assert.equal(await read(key), 2);
});
