import { Column, Entity, Unique } from 'typeorm';
import { BaseEntity } from '../common/base.entity';
import { socialTokenTransformer } from '../social-scheduler/social-token.transformer';

@Entity('live_broadcast_settings')
// Match the migration's named constraint. The unique constraint already indexes
// ownerId: inheriting OwnedEntity's plain index as well gives both indexes the
// same TypeORM-generated name and prevents desktop schema sync from starting.
@Unique('live_broadcast_settings_ownerId_key', ['ownerId'])
export class LiveBroadcastSettings extends BaseEntity {
  @Column('uuid')
  ownerId!: string;

  @Column({ type: 'text', select: false, transformer: socialTokenTransformer })
  publishUrl!: string;

  @Column({ type: 'text' })
  playbackUrl!: string;
}
