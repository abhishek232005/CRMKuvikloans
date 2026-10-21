# Production schema audit — 2026-10-21

## Target and method

Read-only verification confirmed MySQL 8.0.45 at `15.206.221.31:3306`, server hostname `EC2AMAZ-8BMBEPL`, selected database `kuvik_crm`. `CURRENT_USER()` resolved to the configured database account; credentials were not emitted. The database currently has `read_only=0`, but all audit queries were SELECT/INFORMATION_SCHEMA reads. No production DDL, DML, migrations, or ORM synchronization ran.

The backend uses TypeORM 0.3 with `mysql2`; `synchronize` is false. The DataSource includes entities and `src/migrations/*`. The audit compared production INFORMATION_SCHEMA metadata, migration history, entity metadata, and each migration's `up()` definition. TypeORM `createSchemaBuilder().log()` was used in log mode only to expose potential drift; it executed no DDL.

## Results

- Application entity inventory: 50 tables. Production has 48 of them; two entity tables are absent: `whatsapp_notification_logs` and `whatsapp_notification_recipients`.
- **Missing columns on existing entity tables: none.** All columns in the 48 existing entity tables are present by name.
- **Missing/mismatched primary keys on existing entity tables: none.** All 48 existing entity tables have the expected primary-key columns.
- **Missing entity-defined indexes/unique indexes on existing entity tables: none by structure.** Existing index names often differ from TypeORM-generated names; do not recreate indexes by name alone.
- **Missing entity-defined foreign keys on existing entity tables: none by structure.** The only absent entity FK is on the missing `whatsapp_notification_logs` table, and its pending migration defines it.
- Production has 71 foreign keys. Five are present in production but absent from the current entity relationship metadata: `document_links.application_id`, `document_links.customer_id`, `document_links.lead_id`, `document_links.product_id`, and `document_versions.previous_document_id`. Preserve these migration-defined relationships.
- `audit_logs.action` differs: production's enum omits `view`; current entity and pending migration 1791158400000 include it. Existing production action counts contain only the old enum values (732 total, zero `view`), so appending `view` is additive and does not require a backfill.
- No views, triggers, or CHECK constraints were found.

## Missing schema objects

### `whatsapp_notification_logs`

Source: `src/migrations/1791158400000-WhatsAppNotificationOutbox.ts` and `WhatsAppNotificationLog` in `src/entities/work-finance.entities.ts`.

Missing columns: `id`, `created_at`, `updated_at`, `module`, `entity_id`, `action`, `performed_by_id`, `recipient`, `message`, `status`, `whatsapp_message_id`, `error`, `sent_at`, `dedupe_key`, `attempt_count`, `next_attempt_at`, `locked_until`.

The exact migration `up()` definition is authoritative for this missing table: `id CHAR(36)`, both timestamps `DATETIME(6)` with `CURRENT_TIMESTAMP(6)` defaults and the `updated_at` on-update clause; `module VARCHAR(40)`, `entity_id CHAR(36)`, `action VARCHAR(80)`, nullable `performed_by_id CHAR(36)`, `recipient VARCHAR(20) NOT NULL DEFAULT ''`, `message TEXT`, `status ENUM('PENDING','SENT','FAILED') NOT NULL DEFAULT 'PENDING'`, nullable `whatsapp_message_id VARCHAR(180)`, `error TEXT`, `sent_at DATETIME(6)`, `dedupe_key CHAR(64)`, `attempt_count INT NOT NULL DEFAULT 0`, `next_attempt_at DATETIME(6)`, and `locked_until DATETIME(6)`. It defines the PK, unique `dedupe_key`, indexes `(module, entity_id)`, `performed_by_id`, and `(status, next_attempt_at, locked_until)`, plus nullable FK to `users(id)` with `ON DELETE SET NULL`.

The entity additionally decorates `module`, `entity_id`, `performed_by_id`, and `next_attempt_at` with single-column `@Index()` decorators, and `dedupeKey` with `@Unique`. The migration's composite indexes are not structurally identical to the entity's single-column indexes. The corrected proposal keeps every migration index and adds single-column indexes for `module`, `entity_id`, and `next_attempt_at`; `performed_by_id` and dedupe uniqueness already match. These three are additive entity-alignment indexes beyond migration `up()`. The recipient entity/migration phone uniqueness agrees; the migration's `is_active` index is extra to entity metadata. Index name differences alone are harmless, but these column-set differences are real metadata drift and should be consciously accepted. The added indexes have storage/write overhead; the new table is empty at creation.

The live parent column is `users.id VARCHAR(36)` with the same charset/collation as the child table default. The production schema also has a live precedent: `auth_sessions.user_id CHAR(36)` already references `users.id`. MySQL's documented rules require similar string types and matching character set/collation, but do not require equal string lengths; the existing FK is practical confirmation for this exact CHAR/VARCHAR pairing on this server. The proposal preflight checks that the parent definition and precedent still exist. The new table follows the database default charset/collation, as the migration does, rather than adding a charset override absent from `up()`.

Entity metadata is not byte-for-byte identical to migration DDL: inherited UUID/date decorators can normalize IDs to `VARCHAR(36)` and timestamp precision differently in generated schema metadata. This is metadata drift, not a reason to rewrite the explicit pending migration DDL. The migration's FK says `ON DELETE SET NULL`; the entity relation decorator has no explicit `onDelete`, which ordinarily maps to a restrictive/default relation. That relationship-policy mismatch must be resolved in a later code/migration review; this proposal follows the committed migration and preserves nullable FK semantics.

### `whatsapp_notification_recipients`

Source: `src/migrations/1791676800000-WhatsAppNotificationRecipients.ts` and `WhatsAppNotificationRecipient` in `src/entities/work-finance.entities.ts`.

Missing columns: `id`, `created_at`, `updated_at`, `phone_e164`, `is_active`.

The exact `up()` defines `id CHAR(36)`, `created_at` and `updated_at DATETIME(6)` with timestamp defaults and update clause, `phone_e164 VARCHAR(20) NOT NULL`, `is_active TINYINT(1) NOT NULL DEFAULT 1`, a PK, unique index on `phone_e164`, and index on `is_active`. The entity's inherited UUID/date metadata may differ in generated schema normalization; use the explicit migration definition. The table will be empty at creation; no recipient data is copied from local.

### Existing table difference

`audit_logs.action` is currently `enum('create','update','delete','login','logout','assign','status_change','verify','approve','payout') NOT NULL`, with no explicit `DEFAULT` clause. Add `view` as the final enum member per migration 1791158400000. The full old member list is retained in the migration SQL. MySQL's implicit default for a `NOT NULL` ENUM with no explicit default is the first member; since `create` remains first, that effective default is unchanged. Existing rows need no backfill and their values are not changed.

## Migration history and scope

The verified TypeORM `migrations` table has `id INT NOT NULL AUTO_INCREMENT PRIMARY KEY`, `timestamp BIGINT NOT NULL`, and `name VARCHAR(255) NOT NULL`. Its 16 applied records match the first 16 project migrations in timestamp order:

| Timestamp | TypeORM migration name |
| ---: | --- |
| 1725648000000 | `InitialSchema1725648000000` |
| 1725734400000 | `AuthSessions1725734400000` |
| 1725820800000 | `CustomerManagement1725820800000` |
| 1725907200000 | `CustomerFinancialProfile1725907200000` |
| 1725993600000 | `ProductManagement1725993600000` |
| 1726080000000 | `CustomerEmploymentProfile1726080000000` |
| 1726166400000 | `CustomerOwnership1726166400000` |
| 1726252800000 | `CustomerLeadIntake1726252800000` |
| 1726339200000 | `ProfessionalCustomerDetails1726339200000` |
| 1726425600000 | `SelfEmployedDetailsCleanup1726425600000` |
| 1726512000000 | `ProfessionalCustomerFinancials1726512000000` |
| 1727300000000 | `CustomerLeadSourceDetails1727300000000` |
| 1727380000000 | `CustomerFollowUpStatus1727380000000` |
| 1727460000000 | `CustomerPreferredLoanType1727460000000` |
| 1727550000000 | `LeadSharingAndAdditionalAdmin1727550000000` |
| 1727640000000 | `MasterAdminAndManagerTeams1727640000000` |

The two schema migration class names and timestamps are exactly `WhatsAppNotificationOutbox1791158400000` / `1791158400000` and `WhatsAppNotificationRecipients1791676800000` / `1791676800000`. TypeORM derives the timestamp from the class-name suffix, uses the class name as `name`, inserts both values after `up()` completes, and lets MySQL assign `id`. Pending migration detection matches by `name` (not by timestamp alone). Four code migrations are pending:

- `WhatsAppNotificationOutbox1791158400000` — schema: enum extension and missing log table; represented in the proposal.
- `WhatsAppNotificationRecipients1791676800000` — schema: missing recipient table; represented in the proposal.
- `PankajCrmReadAccess1792195200000` — data migration inserting role-permission rows; excluded from this schema-only proposal.
- `EligibilityViewPermission1792454400000` — data migration inserting permission and role-permission rows; excluded from this schema-only proposal.

Do not run `migration:run` blindly. In addition to the two schema changes, the two pending data migrations would change application permission data. The initial migration's `up()` calls the live schema builder dynamically and is not a safe repair mechanism. Several `down()` methods are destructive and must not be used.

The corrected SQL proposal contains no migration-history INSERT. A manual row with the exact TypeORM timestamp/name after fully verifying the corresponding DDL effects would reproduce TypeORM's migration-status bookkeeping for pending detection, but it would not reproduce TypeORM's execution lifecycle or transaction/error handling. It must be a separately reviewed, serialized step after DDL validation, one migration row per completed `up()` effect; do not insert either row for partial/uncertain DDL. The migration table has no unique constraint on `timestamp` or `name`, so a preflight conflict must stop rather than be silently skipped. TypeORM's default migration transaction mode is `all`, but MySQL DDL implicitly commits; a transaction cannot make these DDL effects and history record one rollback-safe unit. The two permission migration records must remain pending unless those data changes are separately reviewed and applied.

## Risky or ambiguous differences — excluded from proposed changes

TypeORM log mode generated 247 proposed queries (including 41 `DROP COLUMN`, 33 `DROP FOREIGN KEY`, 30 `DROP INDEX`, and multiple column/index/constraint recreations) across existing tables. These are **not** a safe migration plan. Much of the diff reflects migration/entity representation differences such as historical `CHAR(36)` vs entity UUID metadata that TypeORM maps to `VARCHAR(36)`, different index/constraint names, differing FK delete rules, and migration-only relationships. Do not run synchronize or execute this generated diff.

The column-definition mismatches behind that generated diff include:

- 40 existing UUID identifier/reference columns are `CHAR(36)` in production, while the schema builder proposes `VARCHAR(36)`. The project migrations use the production `CHAR(36)` definitions. Converting them is unnecessary for the two missing schema migrations and may rebuild tables.
- 29 existing timestamp columns use `DATETIME` in production while current entity metadata proposes `DATETIME(6)`. They occur in `customer_activities`, `customer_notes`, `customer_documents`, `product_fields`, `product_workflow_stages`, `eligibility_rules`, `eligibility_results`, `document_links`, `document_versions`, `auth_sessions`, and `password_reset_tokens`. Fractional-second precision changes are excluded for separate compatibility and locking review.
- `audit_logs.action` is the one definition change included: migration 1791158400000 adds the `view` enum member, and the observed current enum exactly matches the expected pre-change definition.

The 41 columns TypeORM proposed dropping are listed below. Forty are followed by an add/change/recreation proposal and could lose values; one is a production-only legacy column. They are all excluded:

- `teams`: `branchId` (production-only; purpose unknown), `manager_user_id`.
- `customers`: `source_id`, `campaign_id`, `branch_id`, `created_by_user_id`, `preferred_product_id`, `intake_lead_id`.
- `lead_shares`: `id`, `lead_id`, `shared_by_id`, `shared_to_id`.
- `customer_activities`: `id`, `customer_id`, `created_by_id`.
- `customer_notes`: `id`, `customer_id`, `created_by_id`.
- `customer_documents`: `id`, `customer_id`, `document_id`.
- `product_fields`: `id`, `product_id`.
- `product_workflow_stages`: `id`, `product_id`.
- `eligibility_rules`: `id`, `product_id`, `lender_id`.
- `eligibility_results`: `id`, `customer_id`, `lead_id`, `product_id`.
- `document_links`: `id`, `document_id`, `verified_by_id`.
- `document_versions`: `id`, `document_id`.
- `auth_sessions`: `id`, `user_id`.
- `password_reset_tokens`: `id`, `user_id`.

The entity metadata also requests different delete behavior for five existing FKs than production has: `customers.created_by_user_id`, `customers.campaign_id`, and `customers.intake_lead_id` are `SET NULL` in production; `auth_sessions.user_id` and `password_reset_tokens.user_id` are `CASCADE`. Existing migrations define these production behaviors. Preserve them. Production's five migration-only FKs listed above must also be preserved.

## Pre-change row-count baselines

Exact, read-only counts from the verified production database:

- `users`: 16
- `customers`: 80
- `leads`: 80
- `loan_applications`: 0
- `audit_logs`: 732

Counts are useful comparison points, not proof by themselves that every record is intact. Normal production traffic can change them; compare during a controlled maintenance window and also verify sampled/application-critical records safely.

## Proposed files and apply gate

- [proposed-production-additive-schema.sql](sql/proposed-production-additive-schema.sql) — additive DDL and read-only checks; migration-history bookkeeping is intentionally excluded.
- [production-schema-recovery-plan.md](sql/production-schema-recovery-plan.md) — backup, locking, validation, and recovery guidance.

Each MySQL DDL statement implicitly commits the active transaction; MySQL 8 atomic DDL can make an individual supported InnoDB DDL statement atomic, but the whole multi-statement proposal is not one transaction. `ALTER TABLE audit_logs` may rebuild or lock the table; confirm the DDL algorithm, workload, and low-traffic maintenance window. Before any write, create and verify the database-consistent backup described in the recovery plan. No production change is authorized by this audit; wait for explicit approval of the exact corrected SQL and backup confirmation.

## Complete entity table/column inventory

`PRESENT` means the column exists in production on an existing entity table. `MISSING TABLE` means all listed columns are part of one of the two missing tables.

### `roles` — PRESENT

`id` — present, `created_at` — present, `updated_at` — present, `deleted_at` — present, `code` — present, `name` — present, `status` — present

### `permissions` — PRESENT

`id` — present, `created_at` — present, `updated_at` — present, `deleted_at` — present, `code` — present, `module` — present, `name` — present

### `branches` — PRESENT

`id` — present, `created_at` — present, `updated_at` — present, `deleted_at` — present, `code` — present, `name` — present, `city` — present, `status` — present

### `teams` — PRESENT

`id` — present, `created_at` — present, `updated_at` — present, `deleted_at` — present, `name` — present, `branch_id` — present, `manager_user_id` — present

### `users` — PRESENT

`id` — present, `created_at` — present, `updated_at` — present, `deleted_at` — present, `email` — present, `password_hash` — present, `first_name` — present, `last_name` — present, `mobile` — present, `status` — present, `branch_id` — present, `team_id` — present

### `user_roles` — PRESENT

`id` — present, `created_at` — present, `updated_at` — present, `user_id` — present, `role_id` — present

### `role_permissions` — PRESENT

`id` — present, `created_at` — present, `updated_at` — present, `role_id` — present, `permission_id` — present

### `lead_sources` — PRESENT

`id` — present, `created_at` — present, `updated_at` — present, `deleted_at` — present, `name` — present, `status` — present

### `loan_products` — PRESENT

`id` — present, `created_at` — present, `updated_at` — present, `deleted_at` — present, `code` — present, `name` — present, `category` — present, `status` — present, `metadata` — present, `description` — present, `min_loan_amount` — present, `max_loan_amount` — present, `min_tenure_months` — present, `max_tenure_months` — present, `min_interest_rate` — present, `max_interest_rate` — present, `processing_fee` — present, `configuration` — present

### `campaigns` — PRESENT

`id` — present, `created_at` — present, `updated_at` — present, `deleted_at` — present, `code` — present, `name` — present, `startsOn` — present, `endsOn` — present

### `customers` — PRESENT

`id` — present, `created_at` — present, `updated_at` — present, `deleted_at` — present, `business_id` — present, `full_name` — present, `lifecycle_status` — present, `dob` — present, `gender` — present, `mobile` — present, `alternate_mobile` — present, `email` — present, `pan_encrypted` — present, `aadhaar_last_four` — present, `aadhaar_status` — present, `occupation` — present, `address_line` — present, `city` — present, `state` — present, `pincode` — present, `employment_type` — present, `professional_type` — present, `registration_number` — present, `organization_name` — present, `designation` — present, `work_location` — present, `business_address` — present, `business_vintage_months` — present, `net_receipt` — present, `existing_emi` — present, `ca_bank` — present, `monthly_income` — present, `annual_income` — present, `existing_loans` — present, `credit_card_outstanding` — present, `banking_relationship` — present, `itr_details` — present, `gst_details` — present, `msme_details` — present, `credit_score` — present, `source_id` — present, `lead_source_type` — present, `employee_name` — present, `channel_name` — present, `online_source_name` — present, `campaign_id` — present, `branch_id` — present, `assigned_rm_id` — present, `created_by_user_id` — present, `preferred_product_id` — present, `preferred_loan_type` — present, `follow_up_type` — present, `current_status` — present, `requested_loan_amount` — present, `document_pending` — present, `intake_lead_id` — present, `loan_tenure_months` — present, `loan_purpose` — present, `tags` — present

### `lenders` — PRESENT

`id` — present, `created_at` — present, `updated_at` — present, `deleted_at` — present, `business_id` — present, `code` — present, `name` — present, `contact_person` — present, `email` — present, `phone` — present, `min_loan_amount` — present, `max_loan_amount` — present, `geography` — present, `notes` — present, `status` — present

### `lender_products` — PRESENT

`id` — present, `created_at` — present, `updated_at` — present, `deleted_at` — present, `lender_id` — present, `product_id` — present, `status` — present

### `product_policies` — PRESENT

`id` — present, `created_at` — present, `updated_at` — present, `deleted_at` — present, `lender_product_id` — present, `name` — present, `rules` — present

### `leads` — PRESENT

`id` — present, `created_at` — present, `updated_at` — present, `deleted_at` — present, `business_id` — present, `customer_id` — present, `source_id` — present, `campaign_id` — present, `product_id` — present, `assigned_to_id` — present, `status` — present, `required_amount` — present, `snapshot` — present

### `lead_shares` — PRESENT

`id` — present, `created_at` — present, `updated_at` — present, `deleted_at` — present, `lead_id` — present, `shared_by_id` — present, `shared_to_id` — present

### `loan_applications` — PRESENT

`id` — present, `created_at` — present, `updated_at` — present, `deleted_at` — present, `business_id` — present, `customer_id` — present, `lead_id` — present, `product_id` — present, `lender_id` — present, `assigned_rm_id` — present, `status` — present, `requested_amount` — present, `approved_amount` — present, `productDetails` — present

### `eligibility_checks` — PRESENT

`id` — present, `created_at` — present, `updated_at` — present, `deleted_at` — present, `application_id` — present, `lender_id` — present, `match_level` — present, `input` — present, `result` — present

### `documents` — PRESENT

`id` — present, `created_at` — present, `updated_at` — present, `deleted_at` — present, `business_id` — present, `storage_key` — present, `original_file_name` — present, `mime_type` — present, `size_bytes` — present, `checksum_sha256` — present, `uploaded_by_id` — present, `status` — present, `version_number` — present

### `document_checklists` — PRESENT

`id` — present, `created_at` — present, `updated_at` — present, `deleted_at` — present, `product_id` — present, `document_type` — present, `category` — present, `is_required` — present

### `application_documents` — PRESENT

`id` — present, `created_at` — present, `updated_at` — present, `deleted_at` — present, `application_id` — present, `document_id` — present, `checklist_id` — present, `status` — present, `rejection_reason` — present

### `credit_assessments` — PRESENT

`id` — present, `created_at` — present, `updated_at` — present, `deleted_at` — present, `application_id` — present, `credit_score` — present, `foir` — present, `risk_rating` — present, `credit_status` — present, `remarks` — present

### `loan_queries` — PRESENT

`id` — present, `created_at` — present, `updated_at` — present, `deleted_at` — present, `business_id` — present, `application_id` — present, `lender_id` — present, `assigned_to_id` — present, `query_type` — present, `description` — present, `priority` — present, `due_date` — present, `status` — present, `response` — present

### `sanctions` — PRESENT

`id` — present, `created_at` — present, `updated_at` — present, `deleted_at` — present, `application_id` — present, `sanction_amount` — present, `interest_rate` — present, `tenure_months` — present, `emi` — present, `sanction_date` — present, `conditions` — present, `customer_accepted` — present, `accepted_at` — present

### `agreements` — PRESENT

`id` — present, `created_at` — present, `updated_at` — present, `deleted_at` — present, `application_id` — present, `document_id` — present, `esign_status` — present, `signed_at` — present

### `disbursements` — PRESENT

`id` — present, `created_at` — present, `updated_at` — present, `deleted_at` — present, `business_id` — present, `application_id` — present, `amount` — present, `disbursed_at` — present, `reference_number` — present, `status` — present, `remarks` — present

### `product_fields` — PRESENT

`id` — present, `created_at` — present, `updated_at` — present, `deleted_at` — present, `product_id` — present, `field_key` — present, `label` — present, `field_type` — present, `section` — present, `is_required` — present, `options` — present, `validation` — present, `display_order` — present, `status` — present

### `product_workflow_stages` — PRESENT

`id` — present, `created_at` — present, `updated_at` — present, `deleted_at` — present, `product_id` — present, `code` — present, `name` — present, `stage_order` — present, `is_active` — present

### `eligibility_rules` — PRESENT

`id` — present, `created_at` — present, `updated_at` — present, `deleted_at` — present, `product_id` — present, `lender_id` — present, `rule_type` — present, `operator` — present, `rule_value` — present, `value_type` — present, `priority` — present, `status` — present

### `eligibility_results` — PRESENT

`id` — present, `created_at` — present, `updated_at` — present, `customer_id` — present, `lead_id` — present, `product_id` — present, `input` — present, `recommendations` — present

### `document_links` — PRESENT

`id` — present, `created_at` — present, `updated_at` — present, `deleted_at` — present, `document_id` — present, `customer_id` — present, `lead_id` — present, `application_id` — present, `product_id` — present, `document_type` — present, `verified_by_id` — present, `verified_at` — present, `rejection_reason` — present

### `document_versions` — PRESENT

`id` — present, `created_at` — present, `updated_at` — present, `document_id` — present, `previous_document_id` — present, `version_number` — present

### `tasks` — PRESENT

`id` — present, `created_at` — present, `updated_at` — present, `deleted_at` — present, `business_id` — present, `title` — present, `description` — present, `assigned_to_id` — present, `customer_id` — present, `lead_id` — present, `application_id` — present, `due_date` — present, `priority` — present, `status` — present, `completed_at` — present

### `follow_ups` — PRESENT

`id` — present, `created_at` — present, `updated_at` — present, `deleted_at` — present, `business_id` — present, `customer_id` — present, `lead_id` — present, `application_id` — present, `scheduled_at` — present, `channel` — present, `notes` — present, `completed_at` — present

### `communications` — PRESENT

`id` — present, `created_at` — present, `updated_at` — present, `deleted_at` — present, `business_id` — present, `customer_id` — present, `lead_id` — present, `application_id` — present, `created_by_id` — present, `channel` — present, `content` — present, `occurred_at` — present

### `notifications` — PRESENT

`id` — present, `created_at` — present, `updated_at` — present, `deleted_at` — present, `user_id` — present, `title` — present, `body` — present, `is_read` — present, `read_at` — present

### `whatsapp_notification_recipients` — MISSING TABLE

`id` — missing table, `created_at` — missing table, `updated_at` — missing table, `phone_e164` — missing table, `is_active` — missing table

### `whatsapp_notification_logs` — MISSING TABLE

`id` — missing table, `created_at` — missing table, `updated_at` — missing table, `module` — missing table, `entity_id` — missing table, `action` — missing table, `performed_by_id` — missing table, `recipient` — missing table, `message` — missing table, `status` — missing table, `whatsapp_message_id` — missing table, `error` — missing table, `sent_at` — missing table, `dedupe_key` — missing table, `attempt_count` — missing table, `next_attempt_at` — missing table, `locked_until` — missing table

### `audit_logs` — PRESENT

`id` — present, `created_at` — present, `updated_at` — present, `user_id` — present, `action` — present, `module` — present, `entity_type` — present, `entity_id` — present, `old_value` — present, `new_value` — present, `ip_address` — present, `user_agent` — present

### `dsa_partners` — PRESENT

`id` — present, `created_at` — present, `updated_at` — present, `deleted_at` — present, `business_id` — present, `name` — present, `company` — present, `mobile` — present, `email` — present, `city` — present, `pan_encrypted` — present, `bank_details_encrypted` — present, `assigned_rm_id` — present, `status` — present

### `sub_dsas` — PRESENT

`id` — present, `created_at` — present, `updated_at` — present, `deleted_at` — present, `business_id` — present, `partner_id` — present, `name` — present, `mobile` — present, `email` — present, `status` — present

### `commission_rules` — PRESENT

`id` — present, `created_at` — present, `updated_at` — present, `deleted_at` — present, `name` — present, `partner_id` — present, `product_id` — present, `lender_id` — present, `payout_percent` — present, `criteria` — present, `status` — present

### `commissions` — PRESENT

`id` — present, `created_at` — present, `updated_at` — present, `disbursement_id` — present, `rule_id` — present, `gross_amount` — present, `tds_amount` — present, `deduction_amount` — present, `net_amount` — present, `status` — present

### `payouts` — PRESENT

`id` — present, `created_at` — present, `updated_at` — present, `business_id` — present, `commission_id` — present, `partner_id` — present, `amount` — present, `paid_at` — present, `payment_reference` — present, `status` — present

### `business_id_sequences` — PRESENT

`id` — present, `created_at` — present, `updated_at` — present, `scope` — present, `last_value` — present

### `auth_sessions` — PRESENT

`id` — present, `created_at` — present, `updated_at` — present, `user_id` — present, `token_hash` — present, `expires_at` — present, `revoked_at` — present, `ip_address` — present, `user_agent` — present

### `password_reset_tokens` — PRESENT

`id` — present, `created_at` — present, `updated_at` — present, `user_id` — present, `token_hash` — present, `expires_at` — present, `used_at` — present

### `customer_activities` — PRESENT

`id` — present, `created_at` — present, `updated_at` — present, `deleted_at` — present, `customer_id` — present, `type` — present, `description` — present, `created_by_id` — present, `is_system` — present, `metadata` — present

### `customer_notes` — PRESENT

`id` — present, `created_at` — present, `updated_at` — present, `deleted_at` — present, `customer_id` — present, `note` — present, `created_by_id` — present

### `customer_documents` — PRESENT

`id` — present, `created_at` — present, `updated_at` — present, `deleted_at` — present, `customer_id` — present, `document_id` — present, `document_type` — present, `verification_status` — present, `rejection_reason` — present

