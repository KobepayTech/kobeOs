import { expect, test } from '@playwright/test';
import path from 'node:path';

test.use({ viewport:{ width:390, height:844 }, isMobile:true, hasTouch:true, serviceWorkers:'block' });
test('owner chooses phone photos, previews private cost, and sees receipt and public price', async ({ page, baseURL }) => {
  const origin = new URL(baseURL!).origin;
  const saved: { id: string; src: string; width:number; height:number; title:string; sellingPrice:number }[] = [];
  let posts = 0;
  let mode: 'failure' | 'success' = 'failure';
  const snapshot = { slug:'johsport', name:'Johsport', publishedAt:Date.now(), products:[{id:'sample',name:'Fixture',price:25000,currency:'TZS',category:'Sports',variants:[]}] };
  await page.route('**/*', async route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin !== origin) return route.abort();
    if (!url.pathname.startsWith('/api/')) return route.continue();
    if (url.pathname.endsWith('/public-shop-snapshot/johsport')) return route.fulfill({json:snapshot});
    if (url.pathname.endsWith('/auth/login')) {
      expect(request.method()).toBe('POST');
      return route.fulfill({json:{accessToken:'fixture-owner',refreshToken:'fixture-secret',user:{id:'fictional-owner',email:'owner@example.test'}}});
    }
    if (url.pathname.endsWith('/store-gallery/johsport/access')) {
      expect(request.headers().authorization).toBe('Bearer fixture-owner');
      return route.fulfill({json:{allowed:true}});
    }
    if (url.pathname.endsWith('/store-gallery/johsport/photos')) {
      if (request.method() === 'GET') return route.fulfill({json:{photos:saved}});
      expect(request.headers().authorization).toBe('Bearer fixture-owner');
      expect(request.postData()).toContain('"jpyPerUsd":"150"');
      expect(request.postData()).toContain('"tzsPerUsd":"2600"');
      expect(request.postData()).toContain('"selling":"40000"');
      posts += 1;
      if (mode === 'failure') return route.fulfill({status:503,json:{error:'Unavailable fixture'}});
      const id='00000000-0000-4000-8000-000000000555';
      saved.push({id,src:`/api/store-gallery/johsport/image/${id}`,width:560,height:835,title:'Training Jersey',sellingPrice:40000});
      return route.fulfill({status:201,json:{photos:saved}});
    }
    if (url.pathname.includes('/store-gallery/johsport/image/')) return route.fulfill({path:path.resolve(__dirname,'../public/johsport/photos/coral-v-neck.webp'),contentType:'image/webp'});
    return route.fulfill({status:503,json:{}});
  });
  await page.goto('/shop/johsport?photos=post');
  const dialog=page.getByRole('dialog',{name:'Johsport photos'});
  await dialog.getByLabel('Email or phone').fill('owner@example.test');
  await dialog.getByLabel('Password',{exact:true}).fill('dummy-test-password');
  await dialog.getByRole('button',{name:'Sign in as owner'}).click();
  await dialog.getByLabel('Choose photos').setInputFiles(path.resolve(__dirname,'../public/johsport/photos/coral-v-neck.webp'));
  await expect(dialog.getByRole('img',{name:'Selected photo 1'})).toBeVisible();
  expect(posts).toBe(0);
  await dialog.getByLabel('Product name').fill('Training Jersey');
  await dialog.getByLabel('Selling price (TZS)').fill('40000');
  await dialog.getByRole('button',{name:'Advanced: buy in yen'}).click();
  await dialog.getByLabel('Buying price (JPY)').fill('1500');
  await dialog.getByLabel('JPY for 1 USD').fill('150');
  await dialog.getByLabel('TZS for 1 USD').fill('2600');
  await dialog.getByLabel('Extra cost per item (TZS)').fill('2000');
  await expect(dialog.getByText('TZS 28,000',{exact:true})).toBeVisible();
  await expect(dialog.getByText('30.0% margin',{exact:false})).toBeVisible();
  await dialog.getByRole('button',{name:'Done',exact:true}).click();
  await dialog.getByRole('button',{name:'Post photos',exact:true}).click();
  await expect(dialog.getByRole('alert')).toContainText('shop server is unavailable');
  await expect(dialog.getByRole('img',{name:'Selected photo 1'})).toBeVisible();
  mode = 'success';
  await dialog.getByRole('button',{name:'Post photos',exact:true}).click();
  await expect(dialog.getByRole('status')).toContainText('1 photo posted');
  await expect(dialog.getByRole('img',{name:'Training Jersey'})).toBeVisible();
  await expect(dialog.getByText('TZS 40,000',{exact:true})).toBeVisible();
  await expect(dialog.getByText('TZS 28,000',{exact:true})).toHaveCount(0);
  expect(posts).toBe(2);
});
