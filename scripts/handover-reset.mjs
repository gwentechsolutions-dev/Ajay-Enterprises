import { backupFiles, purgeFiles, verifyFiles } from "./handover-files.mjs";
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";
// Offline operator command. Never import into the web app or take a target from its .env.
import { PrismaClient, Prisma } from "@prisma/client";
import { createHash, randomBytes } from "node:crypto";
import {
  createReadStream,
  openSync,
  closeSync,
  writeFileSync,
  fsyncSync,
  mkdirSync,
  realpathSync,
} from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";

const keep = `RolePermission CompanyProfile CompanyAddress BankAccount CompanyDocument SignatoryAsset
Branch Warehouse MaterialCategory MaterialType MaterialRateHistory FinancialYear AccountingPeriod
TaxRateMaster HsnSacMaster`.split(/\s+/);
const edit = "User MaterialVariant DocumentSeries ChartOfAccount AuditEvent GstRecord".split(" ");
const clear = `Customer CustomerSite ContactPerson CustomerDocument SupplierDocument
InventoryMovement StockBalance StockAudit StockAuditItem PurchaseOrder PurchaseOrderItem GoodsReceiptNote
GoodsReceiptNoteItem PurchaseReturn PurchaseReturnItem DeliveryNote DeliveryNoteItem MaterialReturnNote
MaterialReturnNoteItem StockTransferNote StockTransferNoteItem HiringDeliveryNote HiringDeliveryNoteItem
HiringReturnNote HiringReturnNoteItem MovementEvidence EWayBill EWayBillOperation RentalAgreement
RentalAgreementItem RentalBatch RentalReturnAllocation DirectSiteTransferNote DirectSiteTransferItem
RentalStatement RentalStatementItem RentalStatementDayDetail RentalStatementSiteSummary DamageLossAssessment
RentalDepositTransaction SiteClosureSettlement JournalEntry JournalEntryLine Invoice InvoiceItem CreditDebitNote
CreditDebitNoteItem PurchaseBill PurchaseBillItem PaymentReceipt PaymentAllocation SupplierPayment
SupplierPaymentAllocation BankTransaction FinancialYearClosing Vehicle Driver DriverVehicleAssignment
VehicleTrip VehicleTripDeliveryNote VehicleFuelLog VehicleMaintenanceRecord VehicleExpense LabourWorker
LabourAttendance LabourAdvance LabourWageSettlement LabourPayment MaterialRepairJob MaterialRepairLog
OpeningStockBatch OpeningStockItem OpeningBalanceBatch OpeningBalanceItem CutoverMilestone PilotProgram
StaffTrainingModule DemoDataRun DemoDataRecord`.split(/\s+/);
const series =
  `DN MRN STN HDN HRN INV_RENTAL SALES_INV HIRING_INV SERVICE_INV QUOTATION PROFORMA PO GRN PR AGR
STM DLA DEP SET RB EWB PURCHASE_INV CREDIT_NOTE DEBIT_NOTE RECEIPT PAYMENT_VOUCHER JOURNAL CUST SITE SUP MV
AUD TRIP FUEL VMR VEH_EXP DRV WRK LAB_ADV LAB_WAGE LAB_PAY MAT_REP DSTN OSB OBB PILOT CUSTOMER SUPPLIER
MOVEMENT AUDIT`.split(/\s+/);
const keepGST = ["CONFIG", "RULE"];
const marker = "InventraHandoverResetV1";
const sha = () => createHash("sha256");
const quoted = (names) => names.map((name) => '"public"."' + name + '"').join(", ");
function check(ok, message) {
  if (!ok) throw Error(message);
}
function id() {
  const b = randomBytes(16);
  b.writeUIntBE(Date.now(), 0, 6);
  b[6] = (b[6] & 15) | 112;
  b[8] = (b[8] & 63) | 128;
  return b.toString("hex").replace(/(.{8})(.{4})(.{4})(.{4})(.*)/, "$1-$2-$3-$4-$5");
}

function filesIn(value, set) {
  if (typeof value === "string") {
    const encoded = value.match(/^\/api\/v1\/storage\/download\?path=([^&]+)/)?.[1];
    let path = value;
    if (encoded) {
      try {
        path = decodeURIComponent(encoded);
      } catch {
        return;
      }
    }
    if (/^[\w-]+\/[\w./-]+$/.test(path) && !path.includes("..") && /\.[a-z0-9]{2,6}$/i.test(path))
      set.add(path);
  } else if (value && typeof value === "object") for (const item of Object.values(value)) filesIn(item, set);
}

async function hashFile(file) {
  const hash = sha();
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}

async function tables(tx) {
  const rows = await tx.$queryRaw`SELECT tablename FROM pg_tables WHERE schemaname='public'`;
  const actual = rows
    .map((r) => r.tablename)
    .filter((n) => !["_prisma_migrations", "spatial_ref_sys"].includes(n))
    .sort();
  const expected = [...keep, ...edit, ...clear, "Supplier"]
    .filter((n) => n !== "GstRecord" || actual.includes(n))
    .sort();
  const diff = [
    ...actual.filter((n) => !expected.includes(n)),
    ...expected.filter((n) => !actual.includes(n)),
  ];
  check(!diff.length, "Schema differs from the reviewed table list: " + diff.join(", "));
  return expected;
}

// PostgreSQL serializes decimal values directly. Never round-trip archive rows through JS numbers.
async function snapshot(tx, names, policy, fd, live) {
  const hash = sha(),
    counts = {},
    candidates = new Set(),
    retained = new Set();
  const emit = (line) => {
    hash.update(line);
    if (fd !== undefined) writeFileSync(fd, line);
  };
  emit(JSON.stringify(policy) + "\n");
  for (const name of names) {
    counts[name] = 0;
    emit(JSON.stringify({ table: name }) + "\n");
    let cursor = null;
    while (true) {
      const rows = await tx.$queryRaw(
        Prisma.sql`SELECT t.id::text AS id,row_to_json(t)::text AS record FROM ${Prisma.raw(quoted([name]))} t WHERE (${cursor}::uuid IS NULL OR t.id > ${cursor}::uuid) ORDER BY t.id LIMIT 250`,
      );
      for (const row of rows) {
        emit(row.record + "\n");
        const data = JSON.parse(row.record);
        if (name !== "AuditEvent") filesIn(data, live ?? (disposable(name, data) ? candidates : retained));
      }
      counts[name] += rows.length;
      if (rows.length < 250) break;
      cursor = rows.at(-1).id;
    }
  }
  return {
    counts,
    token: hash.digest("hex"),
    reviewFiles: [...candidates].filter((v) => !retained.has(v)).sort(),
  };
}

function disposable(name, data) {
  return (
    clear.includes(name) || name === "Supplier" || (name === "GstRecord" && !keepGST.includes(data.kind))
  );
}
async function archivePaths(archive, policy) {
  const candidates = new Set(),
    retained = new Set();
  let table;
  for await (const line of createInterface({ input: createReadStream(archive) })) {
    const row = JSON.parse(line);
    if (table === undefined) {
      check(JSON.stringify(policy) === line, "Wrong archive policy");
      table = null;
      continue;
    }
    if (row.table && Object.keys(row).length === 1) {
      table = row.table;
      continue;
    }
    if (table !== "AuditEvent") filesIn(row, disposable(table, row) ? candidates : retained);
  }
  return [...candidates].filter((path) => !retained.has(path));
}
async function storage(policy) {
  const key = process.env.INVENTRA_RESET_STORAGE_KEY;
  check(
    policy.remote && key && policy.bucket,
    "Supply the separate storage key and bucket for remote file operations",
  );
  const { createClient } = await import("@supabase/supabase-js");
  return createClient("https://" + policy.target.split(".")[1] + ".supabase.co", key, {
    auth: { persistSession: false, autoRefreshToken: false },
  }).storage.from(policy.bucket);
}
async function run(tx, policy, fd, apply, token, dir) {
  if (!apply) await tx.$executeRawUnsafe("SET TRANSACTION READ ONLY");
  await tx.$executeRawUnsafe("SET LOCAL lock_timeout = '5s'");
  await tx.$executeRawUnsafe("SET LOCAL TIME ZONE 'UTC'");
  await tx.$executeRawUnsafe("SET LOCAL row_security = off");
  const names = await tables(tx);
  if (apply) await tx.$executeRawUnsafe("LOCK TABLE " + quoted(names) + " IN ACCESS EXCLUSIVE MODE NOWAIT");
  const gst = names.includes("GstRecord");
  const done = await tx.auditEvent.count({ where: { entityType: marker } });
  check(!done, "Reset already recorded. No second run permitted.");
  const users = await tx.user.findMany({
    select: { userCode: true, id: true, role: true, isActive: true, supabaseId: true },
  });
  const owner = users.find((u) => u.userCode === policy.owner && u.role === "OWNER" && u.isActive);
  check(owner, "Specify an active OWNER user code");
  if (apply && (await tx.companyProfile.count({ where: { testingMode: false } })))
    throw Error("Live company cannot be reset");
  if (apply && policy.remote) check(owner.supabaseId, "Owner must be linked to Auth before handover");
  for (const code of policy.disable)
    check(
      users.some((u) => u.userCode === code && u.role !== "OWNER" && u.isActive),
      "Unknown, inactive or protected user: " + code,
    );
  const disabled = { userCode: { in: policy.disable } };
  const counters = { documentType: { in: series }, currentCounter: { not: 0 } };
  const balances = { OR: [{ openingBalance: { not: 0 } }, { currentBalance: { not: 0 } }] };
  const links = { preferredSupplierId: { not: null } };
  const snap = await snapshot(tx, names, policy, fd);
  const report = {
    ...policy,
    ...snap,
    clear: [...clear, "Supplier"],
    preserve: keep,
    accountsToZero: await tx.chartOfAccount.count({ where: balances }),
    detachSuppliers: await tx.materialVariant.count({ where: links }),
    restart: await tx.documentSeries.findMany({
      where: counters,
      select: { documentType: true, fiscalYear: true, currentCounter: true },
    }),
    otherActiveUsers: users
      .filter((u) => u.isActive && u !== owner && !policy.disable.includes(u.userCode))
      .map((u) => u.userCode),
    gstSettingsKept: gst
      ? await tx.gstRecord.count({
          where: { kind: { in: keepGST }, NOT: { registration: { startsWith: "TEST:" } } },
        })
      : 0,
    lockedPeriodsKept: await tx.accountingPeriod.count({ where: { isLocked: true } }),
  };
  if (!apply) return report;
  check(token === snap.token, "Database or options changed since backup. Prepare a new archive.");
  if (policy.bucket)
    verifyFiles(dir, {
      ...report,
      fileDigest: JSON.parse(readFileSync(join(dir, "review.json"), "utf8")).fileDigest,
    });
  if (gst) {
    const kinds = await tx.gstRecord.findMany({ distinct: ["kind"], select: { kind: true } });
    check(
      kinds.every((r) => [...keepGST, "DUE", "OPENING", "IMPORT", "FILING", "ADJUST"].includes(r.kind)),
      "Unknown GST record type",
    );
    await tx.$executeRawUnsafe(
      `CREATE TEMP TABLE keep_gst ON COMMIT DROP AS SELECT * FROM public."GstRecord" WHERE kind IN ('CONFIG','RULE') AND registration NOT LIKE 'TEST:%'`,
    );
  }
  // RESTRICT refuses any unreviewed dependent table. All changes roll back together on failure.
  await tx.$executeRawUnsafe("TRUNCATE TABLE " + quoted(gst ? [...clear, "GstRecord"] : clear) + " RESTRICT");
  if (gst) await tx.$executeRawUnsafe('INSERT INTO public."GstRecord" SELECT * FROM pg_temp.keep_gst');
  await tx.materialVariant.updateMany({ where: links, data: { preferredSupplierId: null } });
  await tx.supplier.deleteMany();
  await tx.chartOfAccount.updateMany({ where: balances, data: { openingBalance: 0, currentBalance: 0 } });
  await tx.documentSeries.updateMany({ where: counters, data: { currentCounter: 0 } });
  if (policy.disable.length) await tx.user.updateMany({ where: disabled, data: { isActive: false } });
  for (const name of names) {
    const [row] = await tx.$queryRawUnsafe("SELECT count(*) AS n FROM " + quoted([name]));
    const expected = report.clear.includes(name)
      ? 0
      : name === "GstRecord"
        ? report.gstSettingsKept
        : snap.counts[name];
    check(Number(row.n) === expected, "Row verification failed: " + name);
  }
  check(
    !(await tx.chartOfAccount.count({ where: balances })) &&
      !(await tx.documentSeries.count({ where: counters })) &&
      !(await tx.materialVariant.count({ where: links })) &&
      !(await tx.user.count({ where: { ...disabled, isActive: true } })),
    "Reset verification failed",
  );
  await tx.auditEvent.create({
    data: {
      id: id(),
      action: "DELETE",
      module: "SYSTEM",
      entityType: marker,
      entityId: token,
      notes: "Pre-handover demo reset by offline operator. Retained owner " + policy.owner,
      beforeState: JSON.stringify({ counts: snap.counts, disabled: policy.disable, restart: report.restart }),
    },
  });
  return report;
}

async function main() {
  const str = { type: "string" };
  const { values: v } = parseArgs({
    options: {
      bucket: str,
      "purge-files": str,
      approved: str,
      owner: str,
      disable: { ...str, multiple: true },
      prepare: str,
      apply: str,
      confirm: str,
      project: str,
      "backup-verified": { type: "boolean" },
    },
  });
  const purge = v["purge-files"];
  check(!v.bucket || /^[\w-]+$/.test(v.bucket), "Invalid bucket");
  check(
    v.owner && [purge, v.prepare, v.apply].filter(Boolean).length <= 1,
    "Provide --owner CODE and choose one mode",
  );
  const apply = !!v.apply;
  check(apply || purge || (!v.confirm && !v["backup-verified"]), "Use confirmation only with --apply");
  const url = new URL(process.env.INVENTRA_RESET_URL || "invalid");
  check(
    ["postgresql:", "postgres:"].includes(url.protocol) && !url.search && !url.hash,
    "Use a dedicated direct PostgreSQL URL without query parameters",
  );
  const remote = url.hostname !== "127.0.0.1";
  if (remote) {
    check(
      /^[a-z0-9]{20}$/.test(v.project || "") &&
        url.hostname === "db." + v.project + ".supabase.co" &&
        url.port === "5432" &&
        url.pathname === "/postgres",
      "Expected a matching Supabase project and direct port 5432",
    );
    url.searchParams.set("sslmode", "require");
    url.searchParams.set("sslaccept", "strict");
  } else
    check(
      /^\/inventra_reset_test_[a-z0-9]+$/.test(url.pathname),
      "Local targets must be isolated reset test databases",
    );
  const policy = {
    bucket: v.bucket || null,
    version: 1,
    target: url.host + url.pathname,
    remote,
    owner: v.owner,
    disable: [...new Set(v.disable || [])].sort(),
  };
  let fd, archive;
  if (v.prepare || apply) {
    const dir = v.prepare || v.apply;
    check(isAbsolute(dir), "Use a new private absolute archive directory outside the repository");
    const root = realpathSync(fileURLToPath(new URL("../", import.meta.url)));
    const outside = relative(root, realpathSync(resolve(dir, "..")));
    check(
      outside === ".." || outside.startsWith("../") || outside.startsWith("..\\") || isAbsolute(outside),
      "Keep backups outside the repository",
    );
    archive = join(dir, "inventra.jsonl");
    if (apply) {
      check(
        v["backup-verified"] && v.confirm === "RESET-" + (await hashFile(archive)),
        "Require verified backup and matching RESET-<digest>",
      );
    } else {
      mkdirSync(dir, { mode: 0o700 });
      fd = openSync(archive, "wx", 0o600);
    }
  }
  const db = new PrismaClient({ datasourceUrl: url.href });
  try {
    if (purge) {
      check(
        remote && v.bucket && isAbsolute(purge) && v.approved && /^FILES-[a-f0-9]{64}$/.test(v.confirm || ""),
        "Require exact file list and FILES-<manifest digest>",
      );
      const backup = join(purge, "inventra.jsonl");
      const token = await hashFile(backup);
      const liveFiles = new Set();
      await db.$transaction(
        async (tx) => {
          await tx.$executeRawUnsafe("SET TRANSACTION READ ONLY");
          await tx.$executeRawUnsafe("SET LOCAL row_security = off");
          check(
            (await tx.auditEvent.count({ where: { entityType: marker, entityId: token } })) === 1,
            "No matching committed reset",
          );
          await snapshot(tx, await tables(tx), policy, undefined, liveFiles);
        },
        { timeout: 300000, isolationLevel: "RepeatableRead" },
      );
      const reviewFiles = await archivePaths(backup, policy);
      await purgeFiles(
        await storage(policy),
        purge,
        JSON.parse(readFileSync(v.approved, "utf8")),
        v.confirm.slice(6),
        { ...policy, token, reviewFiles, liveFiles },
      );
      return;
    }
    const report = await db.$transaction((tx) => run(tx, policy, fd, apply, v.confirm?.slice(6), v.apply), {
      timeout: 300000,
      isolationLevel: apply ? "ReadCommitted" : "RepeatableRead",
    });
    if (fd !== undefined) {
      fsyncSync(fd);
      check((await hashFile(archive)) === report.token, "Archive verification failed");
      if (policy.bucket) report.fileDigest = await backupFiles(await storage(policy), v.prepare, report);
      writeFileSync(join(v.prepare, "review.json"), JSON.stringify(report, null, 2), {
        mode: 0o600,
        flag: "wx",
      });
    }
    console.log(
      JSON.stringify({ mode: apply ? "committed" : v.prepare ? "backed up" : "preview", ...report }, null, 2),
    );
  } finally {
    if (fd !== undefined) closeSync(fd);
    await db.$disconnect();
  }
}
main().catch((e) => {
  console.error(
    e instanceof TypeError
      ? "Check INVENTRA_RESET_URL and arguments"
      : e.code || e.name.startsWith("Prisma")
        ? "Reset stopped: " + (e.code || "database error") + " " + (e.meta?.code || "")
        : e.message,
  );
  process.exitCode = 1;
});
