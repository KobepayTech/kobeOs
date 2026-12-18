import {
  BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Header,
  HttpException, NotFoundException, Param, Post, Res, UploadedFiles, UseInterceptors,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { DataSource, EntityManager } from 'typeorm';
import { CurrentUser } from '../auth/current-user.decorator';
import { Public } from '../common/public.decorator';
import { StoreSettings } from '../store-settings/store-settings.entity';
import { StoreGalleryPhoto } from './gallery-photo.entity';

const maxPhotosPerPost = 6;
const maxPhotoBytes = 128 * 1024;
const maxPhotosPerOwner = 120;
const maxInputBytes = 1024 * 1024;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type PhotoFile = { buffer: Buffer; size: number };

async function compress(file: PhotoFile) {
  if (!file?.buffer?.length || file.size > maxInputBytes) throw new BadRequestException('Select a smaller photo.');
  const source = sharp(file.buffer, { limitInputPixels: 8_000_000, failOn: 'error' });
  const meta = await source.metadata().catch(() => null);
  if (!meta?.format || !['jpeg', 'png', 'webp'].includes(meta.format) || (meta.pages ?? 1) > 1) {
    throw new BadRequestException('Choose a still JPEG, PNG or WebP photo.');
  }
  for (const [edge, quality] of [[840, 61], [720, 55], [600, 50]] as const) {
    const { data, info } = await source.clone().rotate()
      .resize({ width: edge, height: edge, fit: 'inside', withoutEnlargement: true })
      .webp({ quality, effort: 4 }).toBuffer({ resolveWithObject: true })
      .catch(() => { throw new BadRequestException('This photo could not be read. Try another photo.'); });
    if (data.length <= maxPhotoBytes) return { image: data, size: data.length, width: info.width, height: info.height };
  }
  throw new BadRequestException('This photo could not fit the gallery size limit.');
}

function prices(raw: unknown, count: number) {
  let details: unknown;
  try { details = raw === undefined ? Array.from({ length: count }, () => ({})) : JSON.parse(String(raw)); }
  catch { throw new BadRequestException('Enter valid price details.'); }
  if (!Array.isArray(details) || details.length !== count) throw new BadRequestException('Price details must match the selected photos.');
  const amount = (input: unknown, label: string, min: number, max: number) => {
    if (typeof input !== 'string' || !/^\d{1,10}(\.\d{1,6})?$/.test(input)) throw new BadRequestException(`Enter a valid ${label}.`);
    const n = Number(input);
    if (n < min || n > max) throw new BadRequestException(`Enter a valid ${label}.`);
    return n;
  };
  return details.map((d: { title?: unknown; selling?: unknown; buying?: unknown; yen?: unknown; jpyPerUsd?: unknown; tzsPerUsd?: unknown; extras?: unknown; advanced?: unknown }) => {
    if (!d || typeof d !== 'object' || Array.isArray(d)) throw new BadRequestException('Enter valid price details.');
    if (d.title !== undefined && (typeof d.title !== 'string' || d.title.trim().length > 120)) throw new BadRequestException('Use a product name of up to 120 characters.');
    const title = typeof d.title === 'string' ? d.title.trim() : '';
    const sellingPrice = d.selling === undefined || d.selling === '' ? null : amount(d.selling, 'selling price in TZS', 1, 1_000_000_000);
    if (sellingPrice !== null && (!Number.isInteger(sellingPrice) || !title)) throw new BadRequestException('Add a product name and a whole-shilling selling price.');
    let privateCost: Record<string, number> | null = null;
    if (d.advanced === true) {
      const yen = amount(d.yen, 'buying price in JPY', 0, 1_000_000_000);
      const jpyPerUsd = amount(d.jpyPerUsd, 'JPY per USD', 0.000001, 1_000_000);
      const tzsPerUsd = amount(d.tzsPerUsd, 'TZS per USD', 0.000001, 1_000_000);
      const extras = d.extras === undefined || d.extras === '' ? 0 : amount(d.extras, 'extra cost per item in TZS', 0, 1_000_000_000);
      const costTzs = Math.round(yen / jpyPerUsd * tzsPerUsd + extras);
      if (!Number.isSafeInteger(costTzs) || costTzs > 1_000_000_000) throw new BadRequestException('The resulting cost is too high. Check the rate directions.');
      privateCost = { costTzs, yen, jpyPerUsd, tzsPerUsd, extras };
    } else if (d.buying !== undefined && d.buying !== '') {
      privateCost = { costTzs: amount(d.buying, 'buying price in TZS', 0, 1_000_000_000) };
    }
    return { title, sellingPrice, privateCost };
  });
}

@Controller('store-gallery')
export class StoreGalleryController {
  constructor(private readonly db: DataSource) {}

  private async shop(tx: EntityManager, slug: string) {
    // Start with Johsport. Fail closed if two records ever claim the same slug.
    if (slug !== 'johsport') throw new NotFoundException();
    const rows = await tx.getRepository(StoreSettings).find({
      where: { domainSlug: slug, isPublished: true }, select: { id: true, ownerId: true }, take: 2,
    });
    if (rows.length !== 1) throw new NotFoundException('Published shop not found');
    return rows[0];
  }

  private owner(store: StoreSettings, uid: string) {
    if (!uid || store.ownerId !== uid) throw new ForbiddenException('Only the shop owner can post photos.');
  }

  private describe(slug: string, rows: StoreGalleryPhoto[]) {
    return rows.map(({ id, width, height, title, sellingPrice }) => ({ id, width, height, title, sellingPrice, src: `/api/store-gallery/${slug}/image/${id}` }));
  }

  @Public()
  @Get(':slug/photos')
  @Header('Cache-Control', 'no-store')
  async list(@Param('slug') slug: string) {
    const shop = await this.shop(this.db.manager, slug);
    return { photos: this.describe(slug, await this.db.getRepository(StoreGalleryPhoto).find({
      where: { storeId: shop.id, ownerId: shop.ownerId }, order: { postedAt: 'DESC', batchId: 'DESC', position: 'ASC' }, take: maxPhotosPerOwner,
    })) };
  }

  @Public()
  @Get(':slug/image/:id')
  @Header('Cache-Control', 'public, max-age=300')
  @Header('X-Content-Type-Options', 'nosniff')
  async image(@Param('slug') slug: string, @Param('id') id: string, @Res() res: Response) {
    if (!uuid.test(id)) throw new NotFoundException();
    const shop = await this.shop(this.db.manager, slug);
    const row = await this.db.getRepository(StoreGalleryPhoto).createQueryBuilder('photo')
      .addSelect('photo.image').where({ id, storeId: shop.id, ownerId: shop.ownerId }).getOne();
    if (!row) throw new NotFoundException();
    res.type('image/webp').send(row.image);
  }

  @Get(':slug/access')
  @Header('Cache-Control', 'no-store')
  async access(@Param('slug') slug: string, @CurrentUser('id') uid: string) {
    this.owner(await this.shop(this.db.manager, slug), uid);
    return { allowed: true };
  }

  @Post(':slug/photos')
  @UseInterceptors(FilesInterceptor('photos', maxPhotosPerPost, {
    limits: { files: maxPhotosPerPost, fileSize: maxInputBytes, fields: 2, fieldSize: 12_000, parts: maxPhotosPerPost + 3 },
  }))
  async post(
    @Param('slug') slug: string, @CurrentUser('id') uid: string,
    @Body('batchId') batchId: string, @Body('details') details: unknown, @UploadedFiles() files: PhotoFile[],
  ) {
    this.owner(await this.shop(this.db.manager, slug), uid);
    if (typeof batchId !== 'string' || !uuid.test(batchId) || !files?.length || files.length > maxPhotosPerPost) {
      throw new BadRequestException('Choose up to six photos.');
    }
    const priced = prices(details, files.length);
    const digest = createHash('sha256').update(files.map(f => createHash('sha256').update(f.buffer).digest('hex')).join(':'))
      .update(JSON.stringify(priced)).digest('hex');
    const prepared: Array<Awaited<ReturnType<typeof compress>>> = [];
    for (const file of files) prepared.push(await compress(file));
    return this.db.transaction(async tx => {
      await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`shop-gallery:${uid}`]);
      const shop = await this.shop(tx, slug);
      this.owner(shop, uid);
      const repo = tx.getRepository(StoreGalleryPhoto);
      const existing = await repo.find({ where: { storeId: shop.id, ownerId: uid, batchId }, order: { position: 'ASC' } });
      if (existing.length) {
        if (existing.length !== files.length || existing.some(row => row.inputDigest !== digest)) throw new ConflictException('This post already used different photos.');
        return { photos: this.describe(slug, existing) };
      }
      const count = await repo.count({ where: { ownerId: uid } });
      if (count + prepared.length > maxPhotosPerOwner) throw new HttpException('This gallery has reached its 120-photo limit.', 413);
      const postedAt = new Date();
      const rows = await repo.save(prepared.map((image, position) => repo.create({
        ...image, ...priced[position], position, postedAt, batchId, inputDigest: digest, ownerId: uid, storeId: shop.id,
      })));
      return { photos: this.describe(slug, rows) };
    });
  }
}
