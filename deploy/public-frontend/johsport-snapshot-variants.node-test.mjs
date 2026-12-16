import { test } from 'node:test';
import assert from 'node:assert/strict';
import { projectPublicShop, readOutageSnapshot, refreshSnapshot } from './src/shop-snapshot.mjs';
const fixture = (slug, variants, extra = {}) => ({
  settings: { isPublished: true, domainSlug: slug, storeName: 'Synthetic shop' },
  products: [{ id:'p1',name:'Shirt',currency:'TZS',price:55,variants,...extra }],
});
const variant = { id:'v-blue-m', name:'Blue / M', attributes:{ Size:'M', Colour:'Blue', warehouse:'secret' },
  price:'75.00', stock:40, sku:'hidden', cost:20, reservedStock:2 };
test('Johsport keeps actual public variant IDs, option labels and optional published price', () => {
  const row = projectPublicShop('johsport', fixture('johsport', [variant])).products[0];
  assert.deepEqual(row.variants, [{id:'v-blue-m',name:'Blue / M',attributes:{Size:'M',Colour:'Blue'},price:75}]);
  assert.equal(projectPublicShop('johsport', fixture('johsport', [variant], { options:['fake'] })).products[0].options, undefined);
});
test('explicit none stays distinct from missing, invalid, or duplicate variant metadata', () => {
  const project = values => projectPublicShop('johsport', fixture('johsport', values)).products[0];
  assert.deepEqual(project([]).variants, []);
  for (const invalid of [undefined,null,{},[{}],[variant,variant], [variant,{id:'bad',name:''}]]) {
    assert.equal(Object.hasOwn(project(invalid),'variants'),false);
  }
  assert.equal(Object.hasOwn(project([{...variant,price:-1}]).variants[0],'price'),false);
});
test('unpublished and mismatched shop refused; other shops retain their prior shape', () => {
  const payload = fixture('johsport',[variant]);
  assert.equal(projectPublicShop('other',payload),null);
  payload.settings.isPublished=false;
  assert.equal(projectPublicShop('johsport',payload),null);
  assert.equal(Object.hasOwn(projectPublicShop('other',fixture('other',[variant])).products[0],'variants'),false);
});
test('legacy snapshot remains readable and a real opted-in refresh projects variants without widening image routing', async () => {
  let state = projectPublicShop('johsport',fixture('johsport',undefined),1);
  const env = { PUBLIC_SHOP_SNAPSHOT_SLUGS:'johsport', PUBLIC_SHOP_SNAPSHOTS:{
    get:async()=>state, put:async(_key,value)=>{state=JSON.parse(value);}, delete:async()=>{state=null;},
  }, API:{ fetch:async()=>new Response('unavailable',{status:503}) } };
  const url='https://johsport.kobeapptz.com/api/store/johsport?page=1&limit=100';
  assert.equal(Object.hasOwn((await (await readOutageSnapshot(env,'johsport',url,2)).json()).products[0],'variants'),false);
  await refreshSnapshot(env,'johsport',url,Response.json(fixture('johsport',[variant],{imageUrl:'https://untrusted.test/private.jpg'})),700000);
  assert.equal(state.products[0].variants[0].id,'v-blue-m');
  assert.equal(Object.hasOwn(state.products[0],'imageUrl'),false);
});

test('Johsport accepts only the existing public token path when gallery has no cover', async () => {
  let state;
  const requests=[];
  const path='/api/media-public/abc123tokenABCD';
  const env={PUBLIC_SHOP_SNAPSHOT_SLUGS:'johsport',PUBLIC_SHOP_SNAPSHOTS:{
    get:async()=>undefined,put:async(_,value)=>{state=JSON.parse(value);},
  },API:{fetch:async request=>{
    requests.push(new URL(request.url).pathname);
    return new Response(Uint8Array.of(137,80,78,71,13,10,26,10,0,0,0,0,0),{headers:{'Content-Type':'image/png'}});
  }}};
  await refreshSnapshot(env,'johsport','https://johsport.kobeapptz.com/api/store/johsport?limit=100',Response.json(fixture('johsport',[],{
    imageUrl:'',imageUrls:['https://untrusted.test/private.jpg','/api/media/private',path],
  })),10000);
  assert.deepEqual(requests,[path]);
  assert.match(state.products[0].imageUrl,/^data:image\/png;base64,/);
});
