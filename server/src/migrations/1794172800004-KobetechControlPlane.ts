import { MigrationInterface, QueryRunner } from 'typeorm';

export class KobetechControlPlane1794172800004 implements MigrationInterface {
  async up(q: QueryRunner) {
    await q.query(`CREATE TABLE IF NOT EXISTS kobetech_teams (
      id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
      "createdAt" timestamptz NOT NULL DEFAULT now(),
      "updatedAt" timestamptz NOT NULL DEFAULT now(),
      name varchar NOT NULL,
      department varchar NOT NULL,
      contact varchar NOT NULL
    )`);
    await q.query(`CREATE TABLE IF NOT EXISTS kobetech_module_owners (
      "moduleId" varchar PRIMARY KEY,
      "teamId" uuid NOT NULL REFERENCES kobetech_teams(id) ON DELETE RESTRICT
    )`);
    await q.query(`CREATE TABLE IF NOT EXISTS kobetech_service_subscriptions (
      id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
      "createdAt" timestamptz NOT NULL DEFAULT now(),
      "updatedAt" timestamptz NOT NULL DEFAULT now(),
      name varchar NOT NULL,
      provider varchar NOT NULL,
      "teamId" uuid NOT NULL REFERENCES kobetech_teams(id) ON DELETE RESTRICT,
      amount numeric(18,2) NOT NULL,
      currency varchar NOT NULL,
      cadence varchar NOT NULL,
      "renewalDate" date NOT NULL,
      status varchar NOT NULL
    )`);
    await q.query(`CREATE TABLE IF NOT EXISTS app_payment_receipts (
      "transactionId" varchar PRIMARY KEY,
      "orderId" varchar NOT NULL,
      "appId" varchar NOT NULL,
      provider varchar NOT NULL,
      currency varchar NOT NULL,
      amount numeric(18,2) NOT NULL,
      "recordedAt" timestamptz NOT NULL DEFAULT now()
    )`);
    await q.query('CREATE INDEX IF NOT EXISTS app_payment_receipts_app_recorded ON app_payment_receipts ("appId", "recordedAt")');
  }

  async down(q: QueryRunner) {
    await q.query('DROP TABLE IF EXISTS app_payment_receipts');
    await q.query('DROP TABLE IF EXISTS kobetech_module_owners');
    await q.query('DROP TABLE IF EXISTS kobetech_service_subscriptions');
    await q.query('DROP TABLE IF EXISTS kobetech_teams');
  }
}
