import { MigrationInterface, QueryRunner } from 'typeorm';

export class PhoneSignin1796700000000 implements MigrationInterface {
  async up(q: QueryRunner) {
    await q.query(`CREATE TABLE IF NOT EXISTS auth_phone_codes (
      phone varchar(16) PRIMARY KEY, digest char(64) NOT NULL,
      issued_at timestamptz NOT NULL DEFAULT now(), attempts int NOT NULL DEFAULT 0
    )`);
  }
  async down(q: QueryRunner) { await q.query('DROP TABLE IF EXISTS auth_phone_codes'); }
}
