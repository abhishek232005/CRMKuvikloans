import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Additive schema for the calling campaign module.
 * Existing CRM, identity, RBAC, task, notification and audit tables are reused.
 * This migration deliberately does not seed roles or grant permissions.
 */
export class CallingSystemSchema1795761000000 implements MigrationInterface {
  name = 'CallingSystemSchema1795761000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE calling_campaigns (
        id VARCHAR(36) NOT NULL,
        created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
        updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
        deleted_at DATETIME(6) NULL,
        code VARCHAR(100) NOT NULL,
        name VARCHAR(160) NOT NULL,
        description TEXT NULL,
        loan_type VARCHAR(80) NOT NULL,
        starts_on DATE NULL,
        ends_on DATE NULL,
        status ENUM('DRAFT','ACTIVE','PAUSED','COMPLETED','ARCHIVED') NOT NULL DEFAULT 'DRAFT',
        scope_type ENUM('ORGANIZATION','TEAMS') NOT NULL DEFAULT 'ORGANIZATION',
        created_by_id VARCHAR(36) NULL,
        updated_by_id VARCHAR(36) NULL,
        PRIMARY KEY (id),
        UNIQUE KEY UQ_calling_campaigns_code (code),
        KEY IDX_calling_campaigns_status_dates (status, starts_on, ends_on),
        KEY IDX_calling_campaigns_created_by (created_by_id),
        CONSTRAINT FK_calling_campaigns_created_by FOREIGN KEY (created_by_id) REFERENCES users(id) ON DELETE SET NULL,
        CONSTRAINT FK_calling_campaigns_updated_by FOREIGN KEY (updated_by_id) REFERENCES users(id) ON DELETE SET NULL
      ) ENGINE=InnoDB
    `);

    await queryRunner.query(`
      CREATE TABLE calling_campaign_teams (
        id VARCHAR(36) NOT NULL,
        created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
        updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
        campaign_id VARCHAR(36) NOT NULL,
        team_id VARCHAR(36) NOT NULL,
        added_by_id VARCHAR(36) NULL,
        PRIMARY KEY (id),
        UNIQUE KEY UQ_calling_campaign_teams_campaign_team (campaign_id, team_id),
        KEY IDX_calling_campaign_teams_team (team_id),
        CONSTRAINT FK_calling_campaign_teams_campaign FOREIGN KEY (campaign_id) REFERENCES calling_campaigns(id),
        CONSTRAINT FK_calling_campaign_teams_team FOREIGN KEY (team_id) REFERENCES teams(id),
        CONSTRAINT FK_calling_campaign_teams_added_by FOREIGN KEY (added_by_id) REFERENCES users(id) ON DELETE SET NULL
      ) ENGINE=InnoDB
    `);

    await queryRunner.query(`
      CREATE TABLE calling_campaign_admins (
        id VARCHAR(36) NOT NULL,
        created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
        campaign_id VARCHAR(36) NOT NULL,
        admin_user_id VARCHAR(36) NOT NULL,
        granted_by_id VARCHAR(36) NULL,
        revoked_by_id VARCHAR(36) NULL,
        granted_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
        revoked_at DATETIME(6) NULL,
        active_campaign_admin_id VARCHAR(36) GENERATED ALWAYS AS (CASE WHEN revoked_at IS NULL THEN campaign_id END) STORED,
        active_admin_user_id VARCHAR(36) GENERATED ALWAYS AS (CASE WHEN revoked_at IS NULL THEN admin_user_id END) STORED,
        PRIMARY KEY (id),
        UNIQUE KEY UQ_calling_campaign_admins_one_active (active_campaign_admin_id, active_admin_user_id),
        KEY IDX_calling_campaign_admins_user_active (admin_user_id, revoked_at),
        KEY IDX_calling_campaign_admins_granted_by (granted_by_id),
        CONSTRAINT FK_calling_campaign_admins_campaign FOREIGN KEY (campaign_id) REFERENCES calling_campaigns(id),
        CONSTRAINT FK_calling_campaign_admins_user FOREIGN KEY (admin_user_id) REFERENCES users(id),
        CONSTRAINT FK_calling_campaign_admins_granted_by FOREIGN KEY (granted_by_id) REFERENCES users(id) ON DELETE SET NULL,
        CONSTRAINT FK_calling_campaign_admins_revoked_by FOREIGN KEY (revoked_by_id) REFERENCES users(id) ON DELETE SET NULL
      ) ENGINE=InnoDB
    `);

    await queryRunner.query(`
      CREATE TABLE calling_import_batches (
        id VARCHAR(36) NOT NULL,
        created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
        updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
        campaign_id VARCHAR(36) NOT NULL,
        uploaded_by_id VARCHAR(36) NULL,
        original_file_name VARCHAR(255) NOT NULL,
        file_checksum_sha256 CHAR(64) NOT NULL,
        idempotency_key VARCHAR(100) NOT NULL,
        status ENUM('UPLOADED','VALIDATING','READY','IMPORTING','COMPLETED','FAILED') NOT NULL DEFAULT 'UPLOADED',
        total_rows INT UNSIGNED NOT NULL DEFAULT 0,
        valid_rows INT UNSIGNED NOT NULL DEFAULT 0,
        invalid_rows INT UNSIGNED NOT NULL DEFAULT 0,
        matched_rows INT UNSIGNED NOT NULL DEFAULT 0,
        new_rows INT UNSIGNED NOT NULL DEFAULT 0,
        duplicate_rows INT UNSIGNED NOT NULL DEFAULT 0,
        imported_rows INT UNSIGNED NOT NULL DEFAULT 0,
        completed_at DATETIME(6) NULL,
        PRIMARY KEY (id),
        UNIQUE KEY UQ_calling_import_batches_idempotency (campaign_id, idempotency_key),
        UNIQUE KEY UQ_calling_import_batches_checksum (campaign_id, file_checksum_sha256),
        UNIQUE KEY UQ_calling_import_batches_id_campaign (id, campaign_id),
        KEY IDX_calling_import_batches_status_created (status, created_at),
        KEY IDX_calling_import_batches_uploaded_by (uploaded_by_id),
        CONSTRAINT FK_calling_import_batches_campaign FOREIGN KEY (campaign_id) REFERENCES calling_campaigns(id),
        CONSTRAINT FK_calling_import_batches_uploaded_by FOREIGN KEY (uploaded_by_id) REFERENCES users(id) ON DELETE SET NULL
      ) ENGINE=InnoDB
    `);

    await queryRunner.query(`
      CREATE TABLE calling_import_rows (
        id VARCHAR(36) NOT NULL,
        created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
        updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
        batch_id VARCHAR(36) NOT NULL,
        \`row_number\` INT UNSIGNED NOT NULL,
        status ENUM('VALID','INVALID','DUPLICATE','MATCHED','IMPORTED','SKIPPED') NOT NULL DEFAULT 'VALID',
        mobile_match_hash CHAR(64) NULL,
        -- Application code must AES-GCM encrypt this serialized payload with field-crypto.ts.
        -- Import row payloads contain personal data and must be purged after finalization.
        mapped_data_encrypted TEXT NOT NULL,
        errors JSON NULL,
        customer_id VARCHAR(36) NULL,
        payload_purged_at DATETIME(6) NULL,
        PRIMARY KEY (id),
        UNIQUE KEY UQ_calling_import_rows_batch_row (batch_id, \`row_number\`),
        KEY IDX_calling_import_rows_batch_status (batch_id, status),
        KEY IDX_calling_import_rows_mobile_hash (mobile_match_hash),
        KEY IDX_calling_import_rows_customer (customer_id),
        CONSTRAINT FK_calling_import_rows_batch FOREIGN KEY (batch_id) REFERENCES calling_import_batches(id),
        CONSTRAINT FK_calling_import_rows_customer FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE SET NULL
      ) ENGINE=InnoDB
    `);

    await queryRunner.query(`
      CREATE TABLE calling_campaign_customers (
        id VARCHAR(36) NOT NULL,
        created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
        updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
        campaign_id VARCHAR(36) NOT NULL,
        customer_id VARCHAR(36) NOT NULL,
        first_import_batch_id VARCHAR(36) NULL,
        workflow_status ENUM('PENDING','COMPLETED') NOT NULL DEFAULT 'PENDING',
        completed_at DATETIME(6) NULL,
        PRIMARY KEY (id),
        UNIQUE KEY UQ_calling_campaign_customers_campaign_customer (campaign_id, customer_id),
        UNIQUE KEY UQ_calling_campaign_customers_id_campaign (id, campaign_id),
        UNIQUE KEY UQ_calling_campaign_customers_id_customer (id, customer_id),
        KEY IDX_calling_campaign_customers_customer (customer_id),
        KEY IDX_calling_campaign_customers_campaign_status (campaign_id, workflow_status),
        KEY IDX_calling_campaign_customers_batch (first_import_batch_id),
        CONSTRAINT FK_calling_campaign_customers_campaign FOREIGN KEY (campaign_id) REFERENCES calling_campaigns(id),
        CONSTRAINT FK_calling_campaign_customers_customer FOREIGN KEY (customer_id) REFERENCES customers(id),
        CONSTRAINT FK_calling_campaign_customers_batch FOREIGN KEY (first_import_batch_id, campaign_id) REFERENCES calling_import_batches(id, campaign_id)
      ) ENGINE=InnoDB
    `);

    await queryRunner.query(`
      CREATE TABLE calling_assignments (
        id VARCHAR(36) NOT NULL,
        created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
        campaign_customer_id VARCHAR(36) NOT NULL,
        employee_id VARCHAR(36) NOT NULL,
        assigned_by_id VARCHAR(36) NULL,
        previous_assignment_id VARCHAR(36) NULL,
        ended_by_id VARCHAR(36) NULL,
        reason VARCHAR(500) NULL,
        assigned_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
        ended_at DATETIME(6) NULL,
        active_campaign_customer_id VARCHAR(36) GENERATED ALWAYS AS (CASE WHEN ended_at IS NULL THEN campaign_customer_id ELSE NULL END) STORED,
        PRIMARY KEY (id),
        UNIQUE KEY UQ_calling_assignments_one_active (active_campaign_customer_id),
        UNIQUE KEY UQ_calling_assignments_id_customer_employee (id, campaign_customer_id, employee_id),
        KEY IDX_calling_assignments_employee_active (employee_id, ended_at),
        KEY IDX_calling_assignments_campaign_customer (campaign_customer_id, assigned_at),
        KEY IDX_calling_assignments_assigned_by (assigned_by_id),
        CONSTRAINT FK_calling_assignments_campaign_customer FOREIGN KEY (campaign_customer_id) REFERENCES calling_campaign_customers(id),
        CONSTRAINT FK_calling_assignments_employee FOREIGN KEY (employee_id) REFERENCES users(id),
        CONSTRAINT FK_calling_assignments_assigned_by FOREIGN KEY (assigned_by_id) REFERENCES users(id) ON DELETE SET NULL,
        CONSTRAINT FK_calling_assignments_previous FOREIGN KEY (previous_assignment_id) REFERENCES calling_assignments(id) ON DELETE SET NULL,
        CONSTRAINT FK_calling_assignments_ended_by FOREIGN KEY (ended_by_id) REFERENCES users(id) ON DELETE SET NULL
      ) ENGINE=InnoDB
    `);

    await queryRunner.query(`
      CREATE TABLE calling_attempts (
        id VARCHAR(36) NOT NULL,
        created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
        campaign_customer_id VARCHAR(36) NOT NULL,
        assignment_id VARCHAR(36) NOT NULL,
        customer_id VARCHAR(36) NOT NULL,
        employee_id VARCHAR(36) NOT NULL,
        submission_key VARCHAR(100) NOT NULL,
        call_initiated_at DATETIME(6) NOT NULL,
        result_saved_at DATETIME(6) NULL,
        connection_result ENUM('CONNECTED','NOT_CONNECTED','WRONG_NUMBER','NOT_REACHABLE') NULL,
        interest_status ENUM('INTERESTED','NOT_INTERESTED','CALLBACK_REQUIRED','NOT_QUALIFIED','DOCUMENTS_PENDING','QUALIFIED') NULL,
        remarks_encrypted TEXT NULL,
        callback_at DATETIME(6) NULL,
        PRIMARY KEY (id),
        UNIQUE KEY UQ_calling_attempts_submission_key (submission_key),
        KEY IDX_calling_attempts_campaign_time (campaign_customer_id, call_initiated_at),
        KEY IDX_calling_attempts_employee_time (employee_id, call_initiated_at),
        KEY IDX_calling_attempts_assignment (assignment_id),
        KEY IDX_calling_attempts_customer_time (customer_id, call_initiated_at),
        KEY IDX_calling_attempts_callback (callback_at, interest_status),
        CONSTRAINT CHK_calling_attempts_result_pair CHECK (
          (connection_result IS NULL AND interest_status IS NULL AND result_saved_at IS NULL)
          OR (connection_result IS NOT NULL AND interest_status IS NOT NULL AND result_saved_at IS NOT NULL)
        ),
        CONSTRAINT CHK_calling_attempts_callback_required CHECK (
          interest_status IS NULL OR interest_status <> 'CALLBACK_REQUIRED' OR callback_at IS NOT NULL
        ),
        CONSTRAINT FK_calling_attempts_campaign_customer FOREIGN KEY (campaign_customer_id, customer_id) REFERENCES calling_campaign_customers(id, customer_id),
        CONSTRAINT FK_calling_attempts_assignment FOREIGN KEY (assignment_id, campaign_customer_id, employee_id) REFERENCES calling_assignments(id, campaign_customer_id, employee_id),
        CONSTRAINT FK_calling_attempts_customer FOREIGN KEY (customer_id) REFERENCES customers(id),
        CONSTRAINT FK_calling_attempts_employee FOREIGN KEY (employee_id) REFERENCES users(id)
      ) ENGINE=InnoDB
    `);

    await queryRunner.query(`
      CREATE TABLE calling_employee_progress (
        id VARCHAR(36) NOT NULL,
        created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
        updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
        campaign_id VARCHAR(36) NOT NULL,
        employee_id VARCHAR(36) NOT NULL,
        current_campaign_customer_id VARCHAR(36) NULL,
        paused_at DATETIME(6) NULL,
        last_resumed_at DATETIME(6) NULL,
        PRIMARY KEY (id),
        UNIQUE KEY UQ_calling_employee_progress_campaign_employee (campaign_id, employee_id),
        KEY IDX_calling_employee_progress_employee (employee_id),
        CONSTRAINT FK_calling_employee_progress_campaign FOREIGN KEY (campaign_id) REFERENCES calling_campaigns(id),
        CONSTRAINT FK_calling_employee_progress_employee FOREIGN KEY (employee_id) REFERENCES users(id),
        CONSTRAINT FK_calling_employee_progress_customer FOREIGN KEY (current_campaign_customer_id, campaign_id) REFERENCES calling_campaign_customers(id, campaign_id)
      ) ENGINE=InnoDB
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE calling_employee_progress');
    await queryRunner.query('DROP TABLE calling_attempts');
    await queryRunner.query('DROP TABLE calling_assignments');
    await queryRunner.query('DROP TABLE calling_campaign_customers');
    await queryRunner.query('DROP TABLE calling_import_rows');
    await queryRunner.query('DROP TABLE calling_import_batches');
    await queryRunner.query('DROP TABLE calling_campaign_admins');
    await queryRunner.query('DROP TABLE calling_campaign_teams');
    await queryRunner.query('DROP TABLE calling_campaigns');
  }
}
