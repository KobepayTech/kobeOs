import { MigrationInterface, QueryRunner } from 'typeorm';

export const FREE_UPLOAD_BYTES = 1_000_000_000;

// A durable per-account gate serializes upload checks across asset tables.
// Updating the gate also forces conflicting higher isolation transactions to
// retry instead of reading older usage snapshots after waiting on a lock.
export function uploadQuotaFunction(limit = FREE_UPLOAD_BYTES): string {
  if (!Number.isSafeInteger(limit) || limit <= 0) throw new Error('Invalid upload limit');
  return `
CREATE FUNCTION kobe_check_upload_quota() RETURNS trigger LANGUAGE plpgsql VOLATILE AS $$
DECLARE
  target uuid;
  previous uuid;
  added bigint := 0;
  old_size bigint := 0;
  used bigint := 0;
BEGIN
  IF TG_TABLE_NAME = 'pos_products' THEN
    target := NEW."ownerId";
    previous := OLD."ownerId";
    SELECT COALESCE(sum(octet_length("contentBinary")),0) INTO added
      FROM commerce_product_media WHERE "productId" = OLD.id;
  ELSIF TG_TABLE_NAME = 'commerce_vehicles' THEN
    target := NEW."catalogOwnerId";
    previous := OLD."catalogOwnerId";
    SELECT COALESCE(sum(octet_length("contentBinary")),0) INTO added
      FROM commerce_vehicle_media WHERE "vehicleId" = OLD.id;
  ELSE
    added := COALESCE(octet_length(NEW."contentBinary"),0);
    IF TG_OP = 'UPDATE' THEN
      old_size := COALESCE(octet_length(OLD."contentBinary"),0);
    END IF;
    IF TG_TABLE_NAME IN ('media_assets','vfs_nodes') THEN
      target := NEW."ownerId";
      IF TG_OP = 'UPDATE' THEN previous := OLD."ownerId"; END IF;
    ELSIF TG_TABLE_NAME = 'commerce_product_media' THEN
      SELECT "ownerId" INTO target FROM pos_products WHERE id=NEW."productId" FOR SHARE;
      IF TG_OP = 'UPDATE' THEN
        SELECT "ownerId" INTO previous FROM pos_products WHERE id=OLD."productId";
      END IF;
    ELSIF TG_TABLE_NAME = 'commerce_vehicle_media' THEN
      SELECT "catalogOwnerId" INTO target FROM commerce_vehicles WHERE id=NEW."vehicleId" FOR SHARE;
      IF TG_OP = 'UPDATE' THEN
        SELECT "catalogOwnerId" INTO previous FROM commerce_vehicles WHERE id=OLD."vehicleId";
      END IF;
    END IF;
  END IF;
  IF added = 0 THEN RETURN NEW; END IF;
  IF target IS NULL THEN RAISE EXCEPTION 'Uploaded content must have an account'; END IF;
  IF previous = target THEN
    IF TG_TABLE_NAME IN ('pos_products','commerce_vehicles') THEN RETURN NEW; END IF;
    added := added - old_size;
  END IF;
  IF added <= 0 THEN RETURN NEW; END IF;

  INSERT INTO kobe_upload_quota_gate ("ownerId", revision) VALUES (target, 1)
    ON CONFLICT ("ownerId") DO UPDATE SET revision = kobe_upload_quota_gate.revision + 1;

  SELECT COALESCE(sum(bytes),0) INTO used FROM (
    SELECT sum(octet_length(a."contentBinary")) bytes FROM media_assets a WHERE a."ownerId" = target
    UNION ALL SELECT sum(octet_length(f."contentBinary")) FROM vfs_nodes f WHERE f."ownerId" = target
    UNION ALL SELECT sum(octet_length(m."contentBinary")) FROM commerce_product_media m
      JOIN pos_products p ON p.id = m."productId" WHERE p."ownerId" = target
    UNION ALL SELECT sum(octet_length(m."contentBinary")) FROM commerce_vehicle_media m
      JOIN commerce_vehicles v ON v.id = m."vehicleId" WHERE v."catalogOwnerId" = target
  ) AS owner_bytes;
  IF used + added > ${limit} THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'kobe_free_upload_quota',
      MESSAGE = 'This account has reached its 1 GB free upload limit. Delete unused uploads before adding more.';
  END IF;
  RETURN NEW;
END;
$$;
`;
}

export class AccountFreeUploadQuota1797480000000 implements MigrationInterface {
  async up(q: QueryRunner): Promise<void> {
    await q.query('CREATE TABLE kobe_upload_quota_gate ("ownerId" uuid PRIMARY KEY, revision bigint NOT NULL)');
    await q.query(uploadQuotaFunction());
    for (const [table, column] of [
      ['media_assets', '"contentBinary", "ownerId"'], ['vfs_nodes', '"contentBinary", "ownerId"'],
      ['commerce_product_media', '"contentBinary", "productId"'], ['commerce_vehicle_media', '"contentBinary", "vehicleId"'],
    ]) await q.query(`CREATE TRIGGER kobe_upload_quota BEFORE INSERT OR UPDATE OF ${column} ON ${table} FOR EACH ROW EXECUTE FUNCTION kobe_check_upload_quota()`);
    for (const [table, column] of [['pos_products', '"ownerId"'], ['commerce_vehicles', '"catalogOwnerId"']]) {
      await q.query(`CREATE TRIGGER kobe_upload_quota BEFORE UPDATE OF ${column} ON ${table} FOR EACH ROW EXECUTE FUNCTION kobe_check_upload_quota()`);
    }
  }
  async down(q: QueryRunner): Promise<void> {
    for (const table of ['media_assets','vfs_nodes','commerce_product_media','commerce_vehicle_media','pos_products','commerce_vehicles']) {
      await q.query(`DROP TRIGGER kobe_upload_quota ON ${table}`);
    }
    await q.query('DROP FUNCTION kobe_check_upload_quota()');
    await q.query('DROP TABLE kobe_upload_quota_gate');
  }
}
