import { MigrationInterface, QueryRunner } from 'typeorm';

export class PropertyScannerPairing1793604000000 implements MigrationInterface {
  async up(queryRunner: QueryRunner) {
    await queryRunner.query(`CREATE TABLE "property_scanner_pairings" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "createdAt" timestamptz NOT NULL DEFAULT now(),
      "updatedAt" timestamptz NOT NULL DEFAULT now(),
      "partnerId" uuid NOT NULL,
      "credentialHash" varchar NOT NULL UNIQUE,
      "inviteExpiresAt" timestamptz,
      "scanCode" varchar NOT NULL DEFAULT '',
      "scanExpiresAt" timestamptz
    )`);
  }

  async down(queryRunner: QueryRunner) {
    await queryRunner.query('DROP TABLE "property_scanner_pairings"');
  }
}
