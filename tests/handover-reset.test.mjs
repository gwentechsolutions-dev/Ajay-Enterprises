import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";

const base = "postgresql://postgres@127.0.0.1:56492/";
const script = "scripts/handover-reset.mjs";
function exec(args, target) {
  return spawnSync(process.execPath, args, {
    encoding: "utf8",
    timeout: 60000,
    env: { ...process.env, DATABASE_URL: target, DIRECT_URL: target, INVENTRA_RESET_URL: target },
  });
}
test("rejects unscoped targets and mistaken production flags before connection", () => {
  for (const url of ["", base + "postgres", "postgresql://postgres@example.org:5432/postgres"]) {
    const r = exec([script, "--owner", "TEST"], url);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /Check INVENTRA_RESET_URL|Local targets|matching Supabase/);
  }
});
test(
  "isolated PostgreSQL rollback and one-time handover",
  { skip: process.env.INVENTRA_TEST_PG !== "local" },
  async () => {
    const name = "inventra_reset_test_" + randomBytes(8).toString("hex");
    const target = base + name;
    const admin = new PrismaClient({ datasourceUrl: base + "postgres" });
    const db = new PrismaClient({ datasourceUrl: target });
    const tmp = mkdtempSync(join(tmpdir(), "inventra-reset-"));
    const dir = join(tmp, "archive");
    function run(args = [], err) {
      const r = exec([script, "--owner", "TEST", "--disable", "TEMP", ...args], target);
      if (err) {
        assert.equal(r.status, 1, r.stdout);
        assert.match(r.stderr, err);
        return;
      }
      assert.equal(r.status, 0, r.stderr || r.error?.message);
      return JSON.parse(r.stdout);
    }
    let created = false;
    try {
      await admin.$executeRawUnsafe('CREATE DATABASE "' + name + '" TEMPLATE template0');
      created = true;
      const schema = join(tmp, "schema.prisma");
      writeFileSync(
        schema,
        readFileSync("prisma/schema.prisma", "utf8").replace("extensions = [postgis]", ""),
      );
      const push = exec(
        ["node_modules/prisma/build/index.js", "db", "push", "--skip-generate", "--schema", schema],
        target,
      );
      assert.equal(push.status, 0, push.stderr);
      const owner = await db.user.create({
        data: {
          userCode: "TEST",
          name: "Owner",
          email: "owner@example.invalid",
          role: "OWNER",
          mobile: "123",
        },
      });
      await db.user.create({
        data: { userCode: "TEMP", name: "Temp", email: "temp@example.invalid", mobile: "321" },
      });
      await db.companyProfile.create({ data: { gstLegalName: "Preserve" } });
      await db.auditEvent.create({
        data: { userId: owner.id, module: "AUTH", action: "LOGIN", entityType: "User" },
      });
      const party = {
        name: "Demo",
        primaryMobile: "123",
        billingAddress: "Test",
        state: "Tamil Nadu",
        stateCode: "33",
      };
      const supplier = await db.supplier.create({
        data: { ...party, supplierCode: "S", contactPerson: "Test", pinCode: "600001" },
      });
      const material = await db.materialVariant.create({
        data: {
          materialCode: "MAT",
          preferredSupplier: { connect: { id: supplier.id } },
          size: "1",
          name: "Item",
          defaultRentalRate: "12.34",
          materialType: {
            create: {
              typeCode: "T",
              name: "Type",
              category: { create: { categoryCode: "C", name: "Category" } },
            },
          },
        },
      });
      await db.stockBalance.create({
        data: { materialVariantId: material.id, locationType: "WAREHOUSE", totalQty: "14" },
      });
      const customer = await db.customer.create({ data: { ...party, customerCode: "C" } });
      await db.invoice.create({
        data: {
          invoiceNumber: "TEST",
          invoiceType: "RENTAL",
          customerId: customer.id,
          status: "POSTED",
          dueDate: new Date(),
          fiscalYear: "2026-27",
          grandTotal: "100.50",
        },
      });
      await db.journalEntry.create({
        data: {
          journalNumber: "TEST",
          fiscalYear: "2026-27",
          narration: "Test",
          totalDebit: "100.50",
          totalCredit: "100.50",
        },
      });
      await db.demoDataRun.create({ data: { runNumber: "test" } });
      await db.chartOfAccount.create({
        data: {
          accountCode: "100",
          accountName: "Cash",
          accountCategory: "ASSET",
          accountSubcategory: "CASH_IN_HAND",
          openingBalance: "100.50",
          currentBalance: "17.82",
        },
      });
      for (const documentType of ["DN", "MAT"])
        await db.documentSeries.create({
          data: { documentType, prefix: documentType, fiscalYear: "2026-27", currentCounter: 45 },
        });
      for (const kind of ["RULE", "CONFIG", "IMPORT", "FILING"])
        await db.gstRecord.create({
          data: {
            id: randomUUID(),
            actorId: owner.id,
            kind,
            period: "2026-02",
            registration: "TEST",
            payload: kind === "FILING" ? { proof: { storagePath: "gst-evidence/a.pdf" } } : {},
          },
        });
      await db.$executeRawUnsafe('CREATE TABLE public."Unreviewed" (id uuid)');
      run([], /Schema differs/);
      await db.$executeRawUnsafe('DROP TABLE public."Unreviewed"');
      const preview = run();
      assert.equal(preview.mode, "preview");
      assert.equal(preview.counts.Customer, 1);
      assert.equal(preview.accountsToZero, 1);
      assert.deepEqual(preview.reviewFiles, ["gst-evidence/a.pdf"]);
      assert.equal(await db.stockBalance.count(), 1);
      run(["--disable", "TEST"], /protected user/);
      const plan = run(["--prepare", dir]);
      assert.equal(preview.token, plan.token);
      assert.ok(existsSync(join(dir, "review.json")));
      assert.match(readFileSync(join(dir, "inventra.jsonl"), "utf8"), /100\.50/);
      const apply = ["--apply", dir, "--confirm", "RESET-" + plan.token, "--backup-verified"];
      run(apply.slice(0, -1), /verified backup/);
      const audit = await db.auditEvent.create({
        data: { module: "AUTH", action: "LOGIN", entityType: "User" },
      });
      run(apply, /changed since backup/);
      // New archive after the simulated change. Never edit audit history.
      const fresh = join(tmp, "fresh");
      const next = run(["--prepare", fresh]);
      apply[1] = fresh;
      apply[3] = "RESET-" + next.token;
      await db.$executeRawUnsafe(
        `ALTER TABLE "ChartOfAccount" ADD CONSTRAINT force_failure CHECK ("currentBalance" <> 0)`,
      );
      run(apply, /Reset stopped/);
      assert.equal(await db.stockBalance.count(), 1);
      assert.equal(await db.supplier.count(), 1);
      assert.equal(await db.gstRecord.count(), 4);
      assert.equal(await db.invoice.count(), 1);
      assert.equal(await db.journalEntry.count(), 1);
      assert.equal((await db.materialVariant.findFirst()).preferredSupplierId, supplier.id);
      await db.$executeRawUnsafe('ALTER TABLE "ChartOfAccount" DROP CONSTRAINT force_failure');
      assert.equal(run(apply).mode, "committed");
      for (const table of ["stockBalance", "customer", "supplier", "demoDataRun", "journalEntry", "invoice"])
        assert.equal(await db[table].count(), 0);
      assert.equal(await db.auditEvent.count(), 3);
      assert.ok(await db.auditEvent.findUnique({ where: { id: audit.id } }));
      assert.equal((await db.companyProfile.findFirst()).gstLegalName, "Preserve");
      assert.equal((await db.materialVariant.findFirst()).preferredSupplierId, null);
      assert.equal((await db.materialVariant.findFirst()).defaultRentalRate.toFixed(2), "12.34");
      assert.deepEqual((await db.gstRecord.findMany()).map((x) => x.kind).sort(), ["CONFIG", "RULE"]);
      for (const field of ["currentBalance", "openingBalance"])
        assert.equal((await db.chartOfAccount.findFirst())[field].toString(), "0");
      for (const [type, value] of [
        ["DN", 0],
        ["MAT", 45],
      ])
        assert.equal(
          (await db.documentSeries.findFirst({ where: { documentType: type } })).currentCounter,
          value,
        );
      for (const [userCode, active] of [
        ["TEST", true],
        ["TEMP", false],
      ])
        assert.equal((await db.user.findUnique({ where: { userCode } })).isActive, active);
      run(apply, /already recorded/);
    } finally {
      await db.$disconnect();
      if (created) await admin.$executeRawUnsafe('DROP DATABASE "' + name + '"');
      await admin.$disconnect();
    }
  },
);

import { backupFiles, purgeFiles, verifyFiles } from "../scripts/handover-files.mjs";
test("storage requires verified local copies and exact approvals", async () => {
  const dir = mkdtempSync(join(tmpdir(), "inventra-file-test-"));
  const paths = ["test/a.pdf", "test/b.jpg"];
  const review = { target: "fake", token: "test", bucket: "test", reviewFiles: paths, liveFiles: new Set() };
  const removed = [];
  let changed = false;
  const bucket = {
    download: async (path) => ({ data: new Blob([path + (changed ? "changed" : "")]) }),
    remove: async (list) => {
      removed.push(...list);
      return { data: list };
    },
  };
  const hash = await backupFiles(bucket, dir, review);
  verifyFiles(dir, { ...review, fileDigest: hash });
  assert.throws(() => verifyFiles(dir, { ...review, fileDigest: hash, reviewFiles: [] }), /archive differs/);
  await assert.rejects(purgeFiles(bucket, dir, ["company/logo.png"], hash, review), /Unapproved/);
  await assert.rejects(purgeFiles(bucket, dir, paths, "bad", review), /manifest changed/);
  review.liveFiles.add(paths[1]);
  await assert.rejects(purgeFiles(bucket, dir, paths, hash, review), /still referenced/);
  review.liveFiles.clear();
  changed = true;
  await assert.rejects(purgeFiles(bucket, dir, paths, hash, review), /Stored object changed/);
  changed = false;
  assert.deepEqual(removed, []);
  await purgeFiles(bucket, dir, [paths[1]], hash, review);
  assert.deepEqual(removed, [paths[1]]);
});
