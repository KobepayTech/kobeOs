import { test, expect } from '@playwright/test';

test.use({ viewport: { width: 390, height: 844 }, hasTouch:true, isMobile:true, serviceWorkers:'block' });
test('only confirms and clears a cart after a real checkout acknowledgement', async ({ page, baseURL }) => {
  const origin = new URL(baseURL!).origin;
  const posts: Array<{ lines: Array<{productId:string;quantity:number}> }> = [];
  const fixture = {
    settings: {id:'shop',storeName:'Synthetic Johsport',domainSlug:'johsport',isPublished:true,template:'modern'},
    products: [{id:'jersey',name:'Test jersey',sku:'TEST',category:'Shirts',price:12000,currency:'TZS',stock:8,variants:[]}],
  };
  let fail = true;
  await page.route('**/*', route => {
    const r = route.request(), u = new URL(r.url());
    if (u.origin !== origin) return route.abort();
    if (!u.pathname.startsWith('/api/')) return route.continue();
    if (u.pathname.endsWith('/store/johsport/orders') && r.method() === 'POST') {
      posts.push(r.postDataJSON());
      return fail ? route.fulfill({json:{ok:true}}) : route.fulfill({json:{orderNumber:'TEST-ACK'}});
    }
    if (r.method() !== 'GET') return route.abort();
    if (u.pathname.endsWith('/commerce-public/resolve/johsport')) return route.fulfill({json:{kind:'business',id:'shop',slug:'johsport',name:'Synthetic Johsport'}});
    if (u.pathname.endsWith('/store/johsport')) return route.fulfill({json:fixture});
    return route.fulfill({json:[]});
  });
  await page.goto('/shop/johsport');
  await page.getByRole('button',{name:'Buy Test jersey'}).click();
  await page.getByRole('button',{name:'Increase quantity'}).click();
  await page.getByRole('button',{name:'Add to cart',exact:true}).click();
  await page.getByRole('button',{name:'Shopping bag, 2 items'}).click();
  await page.getByRole('button',{name:'Checkout',exact:true}).click();
  await page.getByRole('button',{name:'Checkout',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'Checkout',exact:true});
  await dialog.getByPlaceholder('Full Name').fill('Synthetic Buyer');
  await dialog.getByPlaceholder('Phone Number').fill('0700000000');
  await dialog.getByRole('radio',{name:'Pickup',exact:true}).check();
  await dialog.getByLabel('Preferred pickup location').fill('Synthetic pickup desk');
  await dialog.getByRole('button',{name:'Place Order',exact:true}).click();
  await expect(dialog.getByRole('alert')).toContainText('No order confirmation received');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('kobe-shop-buyer-v1:johsport')!).bag[0].quantity)).toBe(2);
  fail = false;
  await dialog.getByRole('button',{name:'Place Order',exact:true}).click();
  await expect(page.getByText('TEST-ACK',{exact:true})).toBeVisible();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('kobe-shop-buyer-v1:johsport')!).bag)).toEqual([]);
  expect(posts.map(p=>p.lines)).toEqual([[{productId:'jersey',quantity:2}],[{productId:'jersey',quantity:2}]]);
});
