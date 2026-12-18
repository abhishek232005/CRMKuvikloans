import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Add two calling outcomes without changing existing attempt data. */
export class CallingOutcomeOptions1795761000003 implements MigrationInterface {
  name = 'CallingOutcomeOptions1795761000003';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE calling_attempts
      MODIFY interest_status ENUM(
        'INTERESTED','NOT_INTERESTED','CALLBACK_REQUIRED','NOT_QUALIFIED',
        'DOCUMENTS_PENDING','QUALIFIED','NOT_ATTENDED_CALL','PHONE_SWITCHED_OFF'
      ) NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE calling_attempts
      MODIFY interest_status ENUM(
        'INTERESTED','NOT_INTERESTED','CALLBACK_REQUIRED','NOT_QUALIFIED',
        'DOCUMENTS_PENDING','QUALIFIED'
      ) NULL
    `);
  }
}
