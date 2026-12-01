import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Additive import-finalization state; existing CRM tables and records are untouched. */
export class CallingImportCommit1795761000002 implements MigrationInterface {
  name = 'CallingImportCommit1795761000002';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE calling_import_batches
        ADD COLUMN reuse_existing TINYINT(1) NOT NULL DEFAULT 0,
        ADD COLUMN column_mapping JSON NULL,
        ADD COLUMN reused_rows INT UNSIGNED NOT NULL DEFAULT 0,
        ADD COLUMN created_rows INT UNSIGNED NOT NULL DEFAULT 0,
        ADD COLUMN skipped_rows INT UNSIGNED NOT NULL DEFAULT 0,
        ADD COLUMN failed_rows INT UNSIGNED NOT NULL DEFAULT 0
    `);
    await queryRunner.query(`
      ALTER TABLE calling_import_rows
        MODIFY COLUMN status ENUM('VALID','INVALID','DUPLICATE','MATCHED','IMPORTED','SKIPPED','FAILED') NOT NULL DEFAULT 'VALID'
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const failedRows = await queryRunner.query(`SELECT COUNT(*) AS count FROM calling_import_rows WHERE status = 'FAILED'`) as Array<{ count: number | string }>;
    if (Number(failedRows[0]?.count ?? 0) > 0) throw new Error('Cannot roll back CallingImportCommit while failed import rows exist; resolve or preserve those rows first.');
    await queryRunner.query(`
      ALTER TABLE calling_import_rows
        MODIFY COLUMN status ENUM('VALID','INVALID','DUPLICATE','MATCHED','IMPORTED','SKIPPED') NOT NULL DEFAULT 'VALID'
    `);
    await queryRunner.query(`
      ALTER TABLE calling_import_batches
        DROP COLUMN failed_rows,
        DROP COLUMN skipped_rows,
        DROP COLUMN created_rows,
        DROP COLUMN reused_rows,
        DROP COLUMN column_mapping,
        DROP COLUMN reuse_existing
    `);
  }
}
