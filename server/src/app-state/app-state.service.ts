import { BadRequestException, ConflictException, ForbiddenException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AppState } from './app-state.entity';

@Injectable()
export class AppStateService {
  constructor(
    @InjectRepository(AppState) private readonly repo: Repository<AppState>,
  ) {}

  async get(ownerId: string, key: string): Promise<{ key: string; value: unknown; updatedAt: Date | null }> {
    const row = await this.repo.findOne({ where: { ownerId, key } });
    return { key, value: row ? row.value : null, updatedAt: row ? row.updatedAt : null };
  }

  async getPosys(ownerId: string) {
    return { ...await this.get(ownerId, 'posys'), ownerId };
  }

  /**
   * A single atomic compare-and-swap prevents a stale full snapshot from
   * overwriting other devices. Old clients without a revision fail closed.
   */
  async putPosys(ownerId: string, expectedOwnerId: unknown, expectedUpdatedAt: unknown, value: unknown) {
    if (expectedOwnerId !== ownerId) throw new ForbiddenException('The POSys owner session changed.');
    if (expectedUpdatedAt !== null &&
        (typeof expectedUpdatedAt !== 'string' ||
         !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(expectedUpdatedAt) ||
         !Number.isFinite(Date.parse(expectedUpdatedAt)) ||
         new Date(expectedUpdatedAt).toISOString() !== expectedUpdatedAt)) {
      throw new BadRequestException('Load the current POSys revision before editing.');
    }
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new BadRequestException('Invalid POSys state.');
    }
    const state = value as Record<string, unknown>;
    const hotel = state.hotel as Record<string, unknown> | undefined;
    if (state.seeded !== true || !Array.isArray(state.properties) || !Array.isArray(state.payments) ||
        !Array.isArray(state.reminders) || !state.tokens || typeof state.tokens !== 'object' ||
        Array.isArray(state.tokens) || !Array.isArray(hotel?.rooms) || !Array.isArray(hotel?.stays)) {
      throw new BadRequestException('Invalid POSys state.');
    }
    const rows: Array<{ key: string; ownerId: string; value: unknown; updatedAt: Date }> = expectedUpdatedAt === null
      ? await this.repo.query(`
        INSERT INTO "app_state" ("ownerId", "key", "value")
        VALUES ($1, 'posys', $2::jsonb)
        ON CONFLICT ("ownerId", "key") DO NOTHING
        RETURNING "key", "ownerId", "value", "updatedAt"
      `, [ownerId, JSON.stringify(value)])
      : (await this.repo.query(`
        UPDATE "app_state"
        SET "value" = $2::jsonb,
            "updatedAt" = GREATEST(clock_timestamp(), date_trunc('milliseconds', "updatedAt") + INTERVAL '1 millisecond')
        WHERE "ownerId" = $1 AND "key" = 'posys'
          AND date_trunc('milliseconds', "updatedAt") = $3::timestamptz
        RETURNING "key", "ownerId", "value", "updatedAt"
      `, [ownerId, JSON.stringify(value), expectedUpdatedAt]))[0];
    if (!rows?.length) throw new ConflictException('POSys changed on another device. Reload before saving again.');
    return rows[0];
  }

  async put(ownerId: string, key: string, value: unknown) {
    let row = await this.repo.findOne({ where: { ownerId, key } });
    if (!row) row = this.repo.create({ ownerId, key });
    row.value = value ?? {};
    const saved = await this.repo.save(row);
    return { key, value: saved.value, updatedAt: saved.updatedAt };
  }
}
