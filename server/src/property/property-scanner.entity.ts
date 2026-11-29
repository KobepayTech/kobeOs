import { Column, Entity, Index } from 'typeorm';
import { BaseEntity } from '../common/base.entity';

@Entity('property_scanner_pairings')
export class PropertyScannerPairing extends BaseEntity {
  @Column('uuid')
  partnerId!: string;

  @Index({ unique: true })
  @Column()
  credentialHash!: string;

  @Column({ type: 'timestamptz', nullable: true })
  inviteExpiresAt!: Date | null;

  @Column({ default: '' })
  scanCode!: string;

  @Column({ type: 'timestamptz', nullable: true })
  scanExpiresAt!: Date | null;
}
