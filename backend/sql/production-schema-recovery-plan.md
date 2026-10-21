# Production schema change: recovery and validation plan

## Scope

This proposal adds the two missing WhatsApp notification tables and extends the existing `audit_logs.action` enum with `view`. It does not modify application records, run seeds, copy local data, or apply the pending permission migrations.

## After SQL approval, before production execution

1. After the exact SQL is explicitly approved and before any production write, create a fresh, full, database-consistent backup of `kuvik_crm`. This is a self-managed MySQL service on a Lightsail Windows Server instance, not a Lightsail managed database; a VM snapshot alone is not proof of a MySQL-consistent backup.
   - Preferred primary: MySQL 8 `mysqldump` of the entire `kuvik_crm` database with a consistent transaction (`--single-transaction --quick` for InnoDB tables), including schema, data, triggers, routines, events, and binary/blob contents as applicable. Verify every table engine first; if any table is nontransactional, quiesce writes and use an appropriate locking/backup approach rather than claiming `--single-transaction` guarantees consistency. Do not allow concurrent DDL during the dump.
   - Keep credentials in a protected MySQL login path or restricted option file; do not put passwords in command arguments, shell history, SQL output, or logs. Encrypt the dump at rest and restrict access.
   - Restore the dump to an isolated MySQL 8 instance (never over production), then verify the restored database opens, table/object inventory matches, and representative critical row counts/checksums are consistent. Record backup path, checksum, completion time, restore-test result, and recovery owner/procedure.
   - Take a Lightsail instance snapshot as an additional recovery point if desired, but use it as database-consistent only if MySQL is cleanly quiesced/stopped or a documented application-consistent snapshot method is used. A snapshot of the Windows VM while MySQL is writing may be crash-consistent and should not replace the verified logical backup.
2. Save the SQL file under review and have an operator inspect it against the production target and current schema.
3. Re-run the identity and preflight queries in the SQL file immediately before any write. Stop if the host, database, enum definition, or missing-table state differs from the audit.
4. Schedule a low-traffic maintenance window. Pause or drain the notification worker and application writes that could append audit rows during the DDL window.
5. Execute only the reviewed DDL, one statement at a time, with an operator checkpoint after every statement. The SELECTs in the proposal are evidence queries, not automatic guards; a SQL client does not stop merely because a comment says “stop.” Re-run identity and object-state checks immediately before each write.
6. Ensure no other operator or deployment is running TypeORM migrations while the SQL is applied. The `migrations` table has no uniqueness constraint on `timestamp`/`name`, so subsequent history reconciliation must be a separate serialized step.

## Impact and locking

- MySQL DDL implicitly commits. The statements cannot be grouped into one transaction and a failure after one statement may leave a partial, additive schema.
- `ALTER TABLE audit_logs ... MODIFY action` adds an enum value and retains existing allowed values. MySQL may rebuild or lock the table depending on the server's chosen DDL algorithm; do not assume instant or lock-free execution. Confirm acceptable table size, workload, and maintenance window before applying.
- Each `CREATE TABLE` takes metadata locks and adds indexes/FK while the table is empty. Existing business tables are not rewritten by those statements.
- `whatsapp_notification_logs` includes three supplemental single-column indexes to satisfy entity `@Index()` metadata; they are beyond the exact migration `up()` definition, which has composite indexes. This is additive and creates no data rewrite, but adds index storage and write costs. The entity also leaves FK delete behavior unspecified while migration `up()` explicitly uses `ON DELETE SET NULL`; retain the migration's behavior only if that difference is accepted.
- The approved SQL must be applied in order, with a schema re-check before each statement. Stop on any unexpected state or SQL error; do not continue to later statements automatically.

## Data preservation checks

Read-only exact pre-audit counts on the verified production server:

- `users`: 16
- `customers`: 80
- `leads`: 80
- `loan_applications`: 0
- `audit_logs`: 732

The current `audit_logs.action` values were: create 230, update 196, delete 2, login 184, logout 104, assign 4, status_change 12. There were no rows with `view`. The enum extension should not rewrite these values. The new tables do not exist yet and will start empty; no application data is copied from local.

At post-validation, compare the same row counts in a quiet window, confirm no unexpected writes to the two new tables, and verify that the existing enum values remain intact. Counts are a useful check but do not alone prove data integrity. Use the pre-change snapshot for recovery if any integrity concern appears.

## Rollback and recovery

- Do not run TypeORM `down()` methods for these migrations. They drop the newly created tables and can lose notification history or recipients created after rollout.
- Reverting the enum to its old definition is unsafe after the application writes any `view` audit row. It may fail or coerce/remove newly valid values. Prefer a forward fix.
- DDL rollback is not lossless after application writes. If restoration is required, use the verified pre-change snapshot/backup and the documented recovery procedure, with an explicit decision about restoring any writes made after the snapshot.
- If one DDL statement succeeds and a later statement fails, stop, preserve logs, re-inspect the actual schema, and recover from the snapshot or prepare a separately reviewed forward repair. Do not rerun the whole script blindly.

## Migration-history bookkeeping

The proposal intentionally contains no `INSERT INTO migrations`. TypeORM normally inserts one row after each migration's `up()` succeeds: the class-name suffix as `timestamp`, the exact class name as `name`, and a database-generated `id`. It considers a migration executed by matching `name`. Manually inserting those same two fields can reproduce the history table's pending-status effect only after the corresponding complete schema effect has been verified; it does not reproduce TypeORM's execution/transaction semantics or prove that the migration ran. Do not record a migration row for partial DDL. Resolve timestamp/name conflicts explicitly because the table has no unique constraint. Keep `PankajCrmReadAccess1792195200000` and `EligibilityViewPermission1792454400000` unrecorded and pending; do not invoke `migration:run` to handle this schema-only repair.

## Pending non-schema migrations

The production migration table has four pending code migrations. Two are DDL and are represented in the proposal. `PankajCrmReadAccess1792195200000` and `EligibilityViewPermission1792454400000` insert role/permission rows. They are deliberately excluded because they alter application data and need their own review. Do not run `migration:run` blindly after this change; it would attempt those data migrations unless separately reconciled and approved.
