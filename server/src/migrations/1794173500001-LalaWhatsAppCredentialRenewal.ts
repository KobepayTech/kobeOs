import { MigrationInterface, QueryRunner } from 'typeorm';

export class LalaWhatsAppCredentialRenewal1794173500001 implements MigrationInterface {
  async up(query: QueryRunner) {
    await query.query(`ALTER TABLE "lala_whatsapp_connections"
      ADD COLUMN "credentialExpiresAt" timestamptz,
      ADD COLUMN "credentialRefreshAttemptAt" timestamptz`);
  }

  async down(query: QueryRunner) {
    await query.query(`ALTER TABLE "lala_whatsapp_connections"
      DROP COLUMN "credentialRefreshAttemptAt",
      DROP COLUMN "credentialExpiresAt"`);
  }
}
