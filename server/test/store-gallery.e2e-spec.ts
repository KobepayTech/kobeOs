import { INestApplication, Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import request from 'supertest';
import sharp from 'sharp';
import { JwtAuthGuard } from '../src/auth/jwt-auth.guard';
import { JwtStrategy } from '../src/auth/jwt.strategy';
import { StoreSettings } from '../src/store-settings/store-settings.entity';
import { StoreGalleryPhoto } from '../src/store/gallery-photo.entity';
import { StoreGalleryController } from '../src/store/store-gallery.controller';
import { StoreGalleryPhotos1797587100000 } from '../src/migrations/1797587100000-StoreGalleryPhotos';

const dbUrl = process.env.GALLERY_TEST_DATABASE_URL;
const owner = '00000000-0000-4000-8000-000000000001';
const stranger = '00000000-0000-4000-8000-000000000002';
const batch = '00000000-0000-4000-8000-000000000010';
const invalidBatch = '00000000-0000-4000-8000-000000000011';
const store = '00000000-0000-4000-8000-000000000020';
const secret = 'gallery-integration-secret-disposable';
@Module({
  imports: [
    ConfigModule.forRoot({ ignoreEnvFile:true, load:[() => ({ JWT_SECRET:secret })] }),
    PassportModule, JwtModule.register({ secret }),
    TypeOrmModule.forRoot({ type:'postgres', url:dbUrl, entities:[StoreSettings, StoreGalleryPhoto], synchronize:false, migrationsRun:false }),
  ],
  providers:[JwtStrategy,{provide:APP_GUARD,useClass:JwtAuthGuard}], controllers:[StoreGalleryController],
})
class TestGalleryModule {}

(dbUrl ? describe : describe.skip)('Johsport gallery authorization, uploads and pricing', () => {
  let app: INestApplication;
  let jpg: Buffer;
  let token: string;
  let strangerToken: string;
  const url = '/api/store-gallery/johsport';
  beforeAll(async () => {
    const module = await Test.createTestingModule({imports:[TestGalleryModule]}).compile();
    app = module.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();
    const ds=app.get(DataSource);
    await ds.query('CREATE TABLE store_settings ("id" uuid PRIMARY KEY, "ownerId" uuid, "domainSlug" varchar, "isPublished" boolean)');
    await ds.query('INSERT INTO store_settings VALUES ($1,$2,$3,true)',[store,owner,'johsport']);
    const q=ds.createQueryRunner();
    try { await new StoreGalleryPhotos1797587100000().up(q); } finally { await q.release(); }
    const jwt=app.get(JwtService);
    const configured=app.get(ConfigService).getOrThrow<string>('JWT_SECRET');
    token=jwt.sign({sub:owner,email:'owner@example.test'},{secret:configured});
    strangerToken=jwt.sign({sub:stranger,email:'other@example.test'},{secret:configured});
    jpg=await sharp({create:{width:999,height:610,channels:3,background:'#c36'}}).jpeg().toBuffer();
  });
  afterAll(async () => { if(app) await app.close(); });

  it('requires the owner and commits all valid images once with private yen conversion', async () => {
    const r=request(app.getHttpServer());
    await r.get(url+'/access').expect(401);
    await r.get(url+'/access').set('Authorization','Bearer '+strangerToken).expect(403);
    await r.get(url+'/access').set('Authorization','Bearer '+token).expect(200);
    await r.post(url+'/photos').field('batchId',batch).attach('photos',jpg,'photo.jpg').expect(401);
    await r.post(url+'/photos').set('Authorization','Bearer '+strangerToken).field('batchId',batch).attach('photos',jpg,'photo.jpg').expect(403);
    await r.post(url+'/photos').set('Authorization','Bearer '+token).field('batchId',invalidBatch)
      .attach('photos',jpg,'good.jpg').attach('photos',Buffer.from('<svg>x</svg>'),'bad.jpg').expect(400);
    expect((await r.get(url+'/photos').expect(200)).body).toEqual({photos:[]});
    const details=[{ title:'Fixture jersey', selling:'40000', advanced:true, yen:'1500',jpyPerUsd:'150',tzsPerUsd:'2600',extras:'2000' }, {}];
    const submit = (values: object[]) => r.post(url+'/photos').set('Authorization','Bearer '+token)
      .field('batchId',batch).field('details',JSON.stringify(values)).attach('photos',jpg,'fixture.jpg').attach('photos',jpg,'second.jpg');
    const attempts=await Promise.all([submit(details).expect(201),submit(details).expect(201)]);
    expect(attempts[0].body).toEqual(attempts[1].body);
    await submit([{...details[0],selling:'41000'},{}]).expect(409);
    const response=await r.get(url+'/photos').expect(200);
    expect(response.body.photos).toHaveLength(2);
    const photo=response.body.photos[0];
    expect(photo).toMatchObject({title:'Fixture jersey',sellingPrice:40000,width:840});
    expect(Object.keys(photo).sort()).toEqual(['height','id','sellingPrice','src','title','width']);
    const rows=await app.get(DataSource).query('SELECT "privateCost", size FROM store_gallery_photos ORDER BY position');
    expect(rows[0].privateCost).toEqual({costTzs:28000,yen:1500,jpyPerUsd:150,tzsPerUsd:2600,extras:2000});
    expect(rows[0].size).toBeLessThan(128*1024);
    await r.get(photo.src).expect('Content-Type', /image\/webp/).expect(200);
    await app.get(DataSource).query('UPDATE store_settings SET "isPublished"=false');
    await r.get(url+'/photos').expect(404);
    await r.get(photo.src).expect(404);
  });
});
