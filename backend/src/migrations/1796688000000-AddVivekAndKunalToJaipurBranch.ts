import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Adds the two requested active employee accounts to the existing Jaipur branch.
 *
 * This is intentionally a data-only, forward migration. It neither creates a
 * branch nor changes any customer, lead, application, ownership, or target data.
 */
export class AddVivekAndKunalToJaipurBranch1796688000000 implements MigrationInterface {
  name = 'AddVivekAndKunalToJaipurBranch1796688000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      UPDATE users u
      INNER JOIN branches b ON b.code = 'JAIPUR'
      SET u.branch_id = b.id
      WHERE LOWER(u.email) IN ('vivekkpandey@kuvikloans.com', 'kunalreniwal@kuvikloans.com')
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      UPDATE users u
      INNER JOIN branches b ON b.code = 'JAIPUR'
      SET u.branch_id = NULL
      WHERE LOWER(u.email) IN ('vivekkpandey@kuvikloans.com', 'kunalreniwal@kuvikloans.com')
        AND u.branch_id = b.id
    `);
  }
}
