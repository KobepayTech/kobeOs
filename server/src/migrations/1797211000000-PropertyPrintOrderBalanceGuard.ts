import { MigrationInterface, QueryRunner } from 'typeorm';

export class PropertyPrintOrderBalanceGuard1797211000000 implements MigrationInterface {
  async up(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE "property_payment_orders" ADD COLUMN "chargePaidAtIssue" decimal(18,4) NULL');
  }
  async down(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE "property_payment_orders" DROP COLUMN "chargePaidAtIssue"');
  }
}
