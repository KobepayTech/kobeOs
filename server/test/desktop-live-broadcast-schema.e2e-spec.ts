import 'reflect-metadata';
import { randomBytes } from 'node:crypto';
import { DataSource, DataSourceOptions } from 'typeorm';
import { LiveBroadcastSettings } from '../src/live-sales/live-broadcast.entity';

describe('desktop live broadcast schema startup', () => {
  it('synchronizes the owner constraint on a fresh database and starts again without altering saved settings', async () => {
    const options: DataSourceOptions = {
      type: 'postgres',
      host: process.env.DB_HOST ?? 'localhost',
      port: Number(process.env.DB_PORT ?? '5432'),
      username: process.env.DB_USERNAME ?? 'kobe',
      password: process.env.DB_PASSWORD ?? 'kobe',
      database: process.env.DB_DATABASE_E2E ?? process.env.DB_DATABASE ?? 'kobeos_e2e',
      entities: [LiveBroadcastSettings],
    };
    const schema = `desktop_broadcast_${randomBytes(8).toString('hex')}`;
    const admin = await new DataSource(options).initialize();
    try {
      await admin.query(`CREATE SCHEMA "${schema}"`);
      const open = () => new DataSource({ ...options, schema, synchronize: true }).initialize();
      const first = await open();
      try {
        const table = `"${schema}"."live_broadcast_settings"`;
        const owner = '93abbcd8-3137-4b65-8db8-2a3a4bfb42e0';
        await first.query(`INSERT INTO ${table} ("ownerId", "publishUrl", "playbackUrl") VALUES ($1, $2, $3)`,
          [owner, 'synthetic-unpublished', 'https://example.test/play']);
        await expect(first.query(`INSERT INTO ${table} ("ownerId", "publishUrl", "playbackUrl") VALUES ($1, $2, $3)`,
          [owner, 'duplicate', 'https://example.test/duplicate'])).rejects.toMatchObject({ code: '23505' });
      } finally { await first.destroy(); }
      const second = await open();
      try {
        expect(await second.getRepository(LiveBroadcastSettings).count()).toBe(1);
      } finally { await second.destroy(); }
    } finally {
      try { await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`); }
      finally { await admin.destroy(); }
    }
  });
});
