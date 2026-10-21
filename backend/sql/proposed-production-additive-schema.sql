-- PROPOSAL ONLY — DO NOT RUN UNTIL THIS EXACT FILE IS APPROVED.
-- Target verified read-only: MySQL 8.0.45, kuvik_crm on EC2AMAZ-8BMBEPL:3306.
-- This file is a reviewed proposal, not a batch to execute end-to-end.
-- Run one DDL statement at a time only after an operator has inspected the
-- preceding read-only checks and explicitly approved this exact proposal.
-- It does not run the two pending permission/data migrations.
-- MySQL DDL implicitly commits; the statements are not one all-or-nothing unit.

-- PRE-FLIGHT: stop unless the identity and schema state match the reviewed report.
SELECT DATABASE() AS database_name, @@hostname AS server_hostname,
       @@port AS server_port, VERSION() AS mysql_version;

SELECT TABLE_NAME
FROM INFORMATION_SCHEMA.TABLES
WHERE TABLE_SCHEMA = DATABASE()
  AND TABLE_NAME IN ('whatsapp_notification_logs', 'whatsapp_notification_recipients');
-- Expected: zero rows. If either table exists, inspect its full definition and stop.

SELECT COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT
FROM INFORMATION_SCHEMA.COLUMNS
WHERE TABLE_SCHEMA = DATABASE()
  AND TABLE_NAME = 'audit_logs'
  AND COLUMN_NAME = 'action';
-- Reviewed current value: enum('create','update','delete','login','logout',
-- 'assign','status_change','verify','approve','payout'), NOT NULL, no explicit
-- DEFAULT clause. A NOT NULL ENUM's implicit default is its first member.
-- Stop if the live value differs; do not overwrite unreviewed enum values.

SELECT c.COLUMN_NAME, c.COLUMN_TYPE, c.CHARACTER_SET_NAME, c.COLLATION_NAME,
       c.IS_NULLABLE, c.COLUMN_KEY
FROM INFORMATION_SCHEMA.COLUMNS c
WHERE c.TABLE_SCHEMA = DATABASE()
  AND c.TABLE_NAME = 'users'
  AND c.COLUMN_NAME = 'id';
SELECT DEFAULT_CHARACTER_SET_NAME, DEFAULT_COLLATION_NAME
FROM INFORMATION_SCHEMA.SCHEMATA
WHERE SCHEMA_NAME = DATABASE();
-- Must confirm users.id remains VARCHAR(36) with the same character set and
-- collation as the database default. The proposed child key is CHAR(36).
-- A live auth_sessions.user_id CHAR(36) -> users.id FK is the observed precedent;
-- stop if that precedent or the charset/collation compatibility has changed.

SELECT TABLE_NAME, COLUMN_NAME, REFERENCED_TABLE_NAME, REFERENCED_COLUMN_NAME,
       CONSTRAINT_NAME
FROM INFORMATION_SCHEMA.KEY_COLUMN_USAGE
WHERE CONSTRAINT_SCHEMA = DATABASE()
  AND TABLE_NAME = 'auth_sessions'
  AND COLUMN_NAME = 'user_id'
  AND REFERENCED_TABLE_NAME = 'users'
  AND REFERENCED_COLUMN_NAME = 'id';

SELECT timestamp, name
FROM migrations
WHERE timestamp IN (1791158400000, 1791676800000)
   OR name IN ('WhatsAppNotificationOutbox1791158400000',
               'WhatsAppNotificationRecipients1791676800000');
-- Expected: zero rows. Stop if there is any conflicting/partial history entry.

SELECT 'users' AS table_name, COUNT(*) AS row_count FROM users
UNION ALL SELECT 'customers', COUNT(*) FROM customers
UNION ALL SELECT 'leads', COUNT(*) FROM leads
UNION ALL SELECT 'loan_applications', COUNT(*) FROM loan_applications
UNION ALL SELECT 'audit_logs', COUNT(*) FROM audit_logs;
-- Compare with the captured baseline in the audit report in a quiet window.

SELECT action, COUNT(*) AS row_count
FROM audit_logs
GROUP BY action
ORDER BY action;
-- Reviewed current rows use only values in the existing enum; 'view' has zero rows.

-- 1. Add the enum member required by the current AuditLog entity and migration
--    1791158400000-WhatsAppNotificationOutbox.ts. This exact list is the old
--    live list plus trailing 'view'; NOT NULL and the lack of an explicit
--    DEFAULT clause are retained, so the implicit first-member default remains
--    'create'.
ALTER TABLE audit_logs
  MODIFY COLUMN action ENUM(
    'create','update','delete','login','logout','assign','status_change',
    'verify','approve','payout','view'
  ) NOT NULL;

-- 2. Create the missing outbox/log table, using the reviewed migration definition.
--    The FK is nullable and ON DELETE SET NULL as specified by the migration.
--    Three additional single-column indexes below align entity @Index metadata;
--    they are not in migration up(), which defines the composite indexes instead.
CREATE TABLE whatsapp_notification_logs (
  id CHAR(36) NOT NULL,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6)
    ON UPDATE CURRENT_TIMESTAMP(6),
  module VARCHAR(40) NOT NULL,
  entity_id CHAR(36) NOT NULL,
  action VARCHAR(80) NOT NULL,
  performed_by_id CHAR(36) NULL,
  recipient VARCHAR(20) NOT NULL DEFAULT '',
  message TEXT NOT NULL,
  status ENUM('PENDING','SENT','FAILED') NOT NULL DEFAULT 'PENDING',
  whatsapp_message_id VARCHAR(180) NULL,
  error TEXT NULL,
  sent_at DATETIME(6) NULL,
  dedupe_key CHAR(64) NOT NULL,
  attempt_count INT NOT NULL DEFAULT 0,
  next_attempt_at DATETIME(6) NULL,
  locked_until DATETIME(6) NULL,
  PRIMARY KEY (id),
  UNIQUE KEY UQ_whatsapp_notification_dedupe (dedupe_key),
  KEY IDX_whatsapp_notification_module_entity (module, entity_id),
  KEY IDX_whatsapp_notification_module (module),
  KEY IDX_whatsapp_notification_entity_id (entity_id),
  KEY IDX_whatsapp_notification_performed_by (performed_by_id),
  KEY IDX_whatsapp_notification_queue (status, next_attempt_at, locked_until),
  KEY IDX_whatsapp_notification_next_attempt (next_attempt_at),
  CONSTRAINT FK_whatsapp_notification_performed_by
    FOREIGN KEY (performed_by_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB;

-- 3. Create the missing notification-recipient table.
CREATE TABLE whatsapp_notification_recipients (
  id CHAR(36) NOT NULL,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6)
    ON UPDATE CURRENT_TIMESTAMP(6),
  phone_e164 VARCHAR(20) NOT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  PRIMARY KEY (id),
  UNIQUE KEY UQ_whatsapp_recipient_phone (phone_e164),
  KEY IDX_whatsapp_recipient_active (is_active)
) ENGINE=InnoDB;

-- POST-DDL VALIDATION: do not proceed to migration-history reconciliation unless
-- both table definitions and the audit_logs enum match the reviewed definitions.
SELECT TABLE_NAME, COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT, EXTRA
FROM INFORMATION_SCHEMA.COLUMNS
WHERE TABLE_SCHEMA = DATABASE()
  AND TABLE_NAME IN ('audit_logs','whatsapp_notification_logs',
                     'whatsapp_notification_recipients')
ORDER BY TABLE_NAME, ORDINAL_POSITION;

SELECT TABLE_NAME, INDEX_NAME, NON_UNIQUE, SEQ_IN_INDEX, COLUMN_NAME
FROM INFORMATION_SCHEMA.STATISTICS
WHERE TABLE_SCHEMA = DATABASE()
  AND TABLE_NAME IN ('whatsapp_notification_logs','whatsapp_notification_recipients')
ORDER BY TABLE_NAME, INDEX_NAME, SEQ_IN_INDEX;

SELECT CONSTRAINT_NAME, TABLE_NAME, COLUMN_NAME, REFERENCED_TABLE_NAME,
       REFERENCED_COLUMN_NAME
FROM INFORMATION_SCHEMA.KEY_COLUMN_USAGE
WHERE CONSTRAINT_SCHEMA = DATABASE()
  AND TABLE_NAME = 'whatsapp_notification_logs'
  AND REFERENCED_TABLE_NAME IS NOT NULL;

SELECT CONSTRAINT_NAME, TABLE_NAME, DELETE_RULE, UPDATE_RULE
FROM INFORMATION_SCHEMA.REFERENTIAL_CONSTRAINTS
WHERE CONSTRAINT_SCHEMA = DATABASE()
  AND TABLE_NAME = 'whatsapp_notification_logs';

SELECT 'users' AS table_name, COUNT(*) AS row_count FROM users
UNION ALL SELECT 'customers', COUNT(*) FROM customers
UNION ALL SELECT 'leads', COUNT(*) FROM leads
UNION ALL SELECT 'loan_applications', COUNT(*) FROM loan_applications
UNION ALL SELECT 'audit_logs', COUNT(*) FROM audit_logs;

-- MIGRATION HISTORY: intentionally no INSERT is included here. TypeORM inserts
-- one (timestamp, name) row after each up() succeeds. If these exact DDL effects
-- are later applied by reviewed SQL, reconcile the matching rows only after
-- inspecting the resulting schema and confirming no conflicting history row.
-- Keep this bookkeeping step separate from the DDL apply run and do not use
-- migration:run, because two other pending data migrations must remain pending.
SELECT timestamp, name
FROM migrations
WHERE timestamp IN (1791158400000, 1791676800000)
ORDER BY timestamp;
