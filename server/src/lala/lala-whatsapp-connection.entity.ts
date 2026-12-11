import { Column, Entity, Index } from 'typeorm';
import { BaseEntity } from '../common/base.entity';

@Entity('lala_whatsapp_connections')
@Index('UQ_lala_whatsapp_hotel', ['hotelId'], { unique: true })
@Index('UQ_lala_whatsapp_phone', ['phoneId'], { unique: true })
export class LalaWhatsAppConnection extends BaseEntity {
  @Column('uuid') hotelId!: string;
  @Column('uuid') ownerId!: string;
  @Column() wabaId!: string;
  @Column() phoneId!: string;
  @Column() displayPhone!: string;
  @Column('text', { select: false }) credential!: string;
  @Column() active!: boolean;
  @Column('timestamptz', { nullable: true }) credentialExpiresAt!: Date | null;
  @Column('timestamptz', { nullable: true }) credentialRefreshAttemptAt!: Date | null;
}
