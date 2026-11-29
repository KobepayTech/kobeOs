import { Column, CreateDateColumn, Entity, Index, PrimaryColumn } from 'typeorm';

@Entity('app_payment_receipts')
@Index(['appId', 'recordedAt'])
export class AppPaymentReceipt {
  @PrimaryColumn()
  transactionId!: string;

  @Column()
  orderId!: string;

  @Column()
  appId!: string;

  @Column()
  provider!: 'palmpesa' | 'paypal';

  @Column()
  currency!: 'TZS' | 'USD';

  @Column('numeric', { precision: 18, scale: 2 })
  amount!: number;

  @CreateDateColumn({ type: 'timestamptz' })
  recordedAt!: Date;
}
