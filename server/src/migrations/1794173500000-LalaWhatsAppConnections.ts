import { MigrationInterface, QueryRunner } from 'typeorm';

export class LalaWhatsAppConnections1794173500000 implements MigrationInterface {
  async up(query: QueryRunner) {
    await query.query(`CREATE TABLE "lala_whatsapp_connections" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "createdAt" timestamptz NOT NULL DEFAULT now(),
      "updatedAt" timestamptz NOT NULL DEFAULT now(),
      "hotelId" uuid NOT NULL REFERENCES "hotel_tenants"("id") ON DELETE CASCADE,
      "ownerId" uuid NOT NULL,
      "wabaId" varchar NOT NULL,
      "phoneId" varchar NOT NULL,
      "displayPhone" varchar NOT NULL,
      "credential" text NOT NULL,
      "active" boolean NOT NULL
    )`);
    await query.query('CREATE UNIQUE INDEX "UQ_lala_whatsapp_hotel" ON "lala_whatsapp_connections" ("hotelId")');
    await query.query('CREATE UNIQUE INDEX "UQ_lala_whatsapp_phone" ON "lala_whatsapp_connections" ("phoneId")');
  }
  async down(query: QueryRunner) {
    await query.query('DROP TABLE "lala_whatsapp_connections"');
  }
}
