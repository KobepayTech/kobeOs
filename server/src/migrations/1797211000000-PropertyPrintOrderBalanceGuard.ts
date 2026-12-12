import { MigrationInterface, QueryRunner } from 'typeorm';

export class PropertyPrintOrderBalanceGuard1797211000000 implements MigrationInterface {
  async up(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE "property_payment_orders" ADD COLUMN "chargePaidAtIssue" decimal(18,4) NULL, ADD COLUMN "chargeUpdatedAtIssue" timestamptz NULL');
  }
  async down(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE "property_payment_orders" DROP COLUMN "chargePaidAtIssue", DROP COLUMN "chargeUpdatedAtIssue"');
  }
}
