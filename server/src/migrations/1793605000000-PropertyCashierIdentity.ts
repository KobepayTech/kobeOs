import { MigrationInterface, QueryRunner } from 'typeorm';

export class PropertyCashierIdentity1793605000000 implements MigrationInterface {
  async up(query: QueryRunner) {
    await query.query('ALTER TABLE property_collection_partners ADD COLUMN "signinIdentity" varchar');
    await query.query('CREATE UNIQUE INDEX "UQ_property_cashier_identity" ON property_collection_partners ("signinIdentity")');
  }

  async down(query: QueryRunner) {
    await query.query('ALTER TABLE property_collection_partners DROP COLUMN "signinIdentity"');
  }
}
