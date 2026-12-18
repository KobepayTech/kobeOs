import { MigrationInterface, QueryRunner } from 'typeorm';

export class StoreGalleryPhotos1797587100000 implements MigrationInterface {
  async up(q: QueryRunner) {
    await q.query(`CREATE TABLE IF NOT EXISTS "store_gallery_photos" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "storeId" uuid NOT NULL REFERENCES "store_settings"("id") ON DELETE CASCADE,
      "ownerId" uuid NOT NULL, "batchId" uuid NOT NULL, "position" integer NOT NULL,
      "inputDigest" varchar NOT NULL, "width" integer NOT NULL CHECK ("width" BETWEEN 1 AND 840),
      "height" integer NOT NULL CHECK ("height" BETWEEN 1 AND 840),
      "size" integer NOT NULL CHECK ("size" BETWEEN 1 AND 131072),
      "title" varchar(120) NOT NULL DEFAULT '', "sellingPrice" integer,
      "privateCost" jsonb,
      "image" bytea NOT NULL, "postedAt" timestamptz NOT NULL,
      UNIQUE ("storeId","batchId","position")
    )`);
    await q.query('CREATE INDEX IF NOT EXISTS "store_gallery_display_idx" ON "store_gallery_photos" ("storeId","postedAt" DESC)');
    await q.query('CREATE INDEX IF NOT EXISTS "store_gallery_owner_idx" ON "store_gallery_photos" ("ownerId")');
  }
  async down(q: QueryRunner) {
    await q.query('DROP TABLE IF EXISTS "store_gallery_photos"');
  }
}
