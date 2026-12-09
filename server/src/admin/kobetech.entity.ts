import { Column, Entity, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';
import { BaseEntity } from '../common/base.entity';

@Entity('kobetech_teams')
export class KobetechTeam extends BaseEntity {
  @Column()
  name!: string;

  @Column()
  department!: string;

  @Column()
  contact!: string;
}

@Entity('kobetech_module_owners')
export class KobetechModuleOwner {
  @PrimaryColumn()
  moduleId!: string;

  @Column('uuid')
  teamId!: string;

  @ManyToOne(() => KobetechTeam, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'teamId' })
  team!: KobetechTeam;
}

@Entity('kobetech_service_subscriptions')
export class KobetechServiceSubscription extends BaseEntity {
  @Column()
  name!: string;

  @Column()
  provider!: string;

  @Column('uuid')
  teamId!: string;

  @ManyToOne(() => KobetechTeam, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'teamId' })
  team!: KobetechTeam;

  @Column('numeric', { precision: 18, scale: 2 })
  amount!: number;

  @Column()
  currency!: string;

  @Column()
  cadence!: string;

  @Column('date')
  renewalDate!: string;

  @Column()
  status!: string;
}
