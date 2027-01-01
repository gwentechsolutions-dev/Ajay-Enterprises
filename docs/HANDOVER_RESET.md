# INVENTRA pre-handover reset

Use only before AJAY ENTERPRISES starts live work. The reset removes **every** record in the listed operational tables, including posted documents and manually entered rows. It cannot distinguish real business from test activity. Stop if any live transaction, filing, externally issued document or required historical record is present. Confirm that numbering may restart. Do not use this command for routine corrections.

## What changes

- The preview lists table counts, tables to clear, account balances to zero, supplier links to detach, counters to restart, other active user codes and recognised private file paths.
- Customers, suppliers, documents, rentals, movements, stock, journals, invoices, payments, opening batches, pilot data, fleet and labour are cleared. GST working papers are cleared when present. Live GST CONFIG and RULE entries remain. Test settings in the TEST namespace are cleared.
- Company details, company assets, bank details, warehouses, materials, rate history, tax and accounting masters, period locks, permissions, audit history and user identities remain. Review these for test settings. Material numbers and unrecognised series stay unchanged. Only specifically named non-owner app users are deactivated. Supabase Auth identities remain.
- The database transaction uses explicit table names and restrictive truncation. It preserves audit history, records a handover event and refuses a second reset. The archive and audit trail can contain personal data. Restrict access and follow the company retention policy.

## Operator procedure

1. Review the code and rehearse on an isolated copy. Stop app writes, jobs and offline synchronisation. Keep the system offline through verification. Take a separate restorable database backup and a full private file backup. Verify restoration in isolation. The JSONL archive below is a supplementary data export. It omits database definitions, Auth and other schemas.
2. Use Node 22, installed dependencies and a generated Prisma client. Provide the direct PostgreSQL connection through the process environment variable `INVENTRA_RESET_URL` using host `db.<project-ref>.supabase.co`, explicit port 5432, database `postgres` and no query string. Use a private operator session, never commit secrets or pass credentials on the command line. File operations additionally require `INVENTRA_RESET_STORAGE_KEY` for that same project.
3. Run the read-only preview. Replace the placeholders with the actual project reference, owner user code and private bucket. Append `--disable USER_CODE` once per confirmed test account. Keep all these options identical in each phase.

```powershell
node scripts/handover-reset.mjs --project PROJECT_REF --owner OWNER_CODE --bucket PRIVATE_BUCKET
```

4. Review the counts with the owner. For a database-only run omit the bucket in every phase. To prepare an archive, repeat the preview command with `--prepare ABSOLUTE_NEW_DIRECTORY`. Use a new folder under an existing encrypted, access-controlled directory outside the repository and cloud sync. Files are written in plain form. Verify `inventra.jsonl`, `review.json` and, when enabled, `objects.json` and the object copies. The object filenames are SHA-256 hashes of their original paths. File discovery covers recognised paths in records, not orphan objects or every possible URL.
5. Only after separate handover approval and backup verification, repeat the base command with `--apply ARCHIVE_DIRECTORY --backup-verified --confirm RESET-<token>` using the token from the prepared report. A changed row, changed selection, lock conflict or verification failure stops the transaction. If the connection drops during commit, check the audit event before deciding what happened. Never remove the one-time marker to retry.
6. File removal is separate. Review exact paths individually, including any shared references. Create a JSON array containing only approved paths. Repeat the base command with `--purge-files ARCHIVE_DIRECTORY --approved PATH_TO_JSON --confirm FILES-<fileDigest>` using the file digest from the report. This requires a matching committed reset and verified copies. Keep uploads disabled. Storage removals cannot roll back with PostgreSQL. On partial failure review the log and remaining objects before retrying only outstanding paths.
7. Review remaining Auth accounts and revoke test sessions. On each test device, clear INVENTRA site data including `inventra_offline_drafts_v1` before reconnecting, after confirming no real unsynced work exists. Check owner sign-in, empty transaction lists, zero stock and balances, retained materials, GST setup, current year, locks and document series. Complete CA-approved GST setup and owner activation before restarting jobs or admitting staff. Import genuine opening stock and balances through the approved cutover workflows.

## Automated checks

Run `node --test tests/handover-reset.test.mjs` for target and simulated storage checks. For database coverage provide a disposable local PostgreSQL server on 127.0.0.1 port 56492 with local postgres access and database creation privileges. Set `INVENTRA_TEST_PG=local` for the test process. The suite creates and drops its own randomly named test database, using the Prisma schema without the unused PostGIS extension. It never uses the production connection. This does not test live Supabase privileges, storage, authentication or deployment-specific triggers.
