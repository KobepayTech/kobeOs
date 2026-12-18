import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

@Entity('store_gallery_photos')
@Index(['storeId', 'postedAt'])
@Index(['storeId', 'batchId', 'position'], { unique: true })
export class StoreGalleryPhoto {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column('uuid') storeId!: string;
  @Column('uuid') ownerId!: string;
  @Column('uuid') batchId!: string;
  @Column() position!: number;
  @Column() inputDigest!: string;
  @Column() width!: number;
  @Column() height!: number;
  @Column() size!: number;
  @Column({ type: 'varchar', length: 120, default: '' }) title!: string;
  @Column({ type: 'integer', nullable: true }) sellingPrice!: number | null;
  @Column({ type: 'jsonb', nullable: true, select: false }) privateCost!: Record<string, number> | null;
  @Column({ type: 'bytea', select: false }) image!: Buffer;
  @Column('timestamptz') postedAt!: Date;
}
