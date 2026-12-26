import { MigrationInterface, QueryRunner } from 'typeorm';

export class PhoneSigninIntent1796700000001 implements MigrationInterface {
  async up(q: QueryRunner) {
    await q.query("ALTER TABLE auth_phone_codes ADD COLUMN intent varchar(6) NOT NULL DEFAULT 'signup'");
    await q.query('UPDATE auth_phone_codes SET attempts=5');
  }
  async down(q: QueryRunner) { await q.query('ALTER TABLE auth_phone_codes DROP COLUMN intent'); }
}
