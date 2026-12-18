import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' });

test('old shop link browses a public snapshot without ordering during API outage', async ({ page, baseURL }) => {
  const origin = new URL(baseURL!).origin;
  const writes: string[] = [];
  const snapshot = { slug: 'johsport', name: 'Synthetic Johsport', publishedAt: Date.now(), products: [
    { id: 'one', name: 'Published fixture jersey', currency: 'TZS', price: 25000, category: 'Sports', imageUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO3lTyUAAAAASUVORK5CYII=' },
    { id: 'two', name: 'Second published jersey', currency: 'TZS', price: 30000, category: 'Sports' },
  ] };
  let seeded = true;
  let resolverHealthy = false;
  await page.route('**/*', route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin) return route.abort();
    if (!url.pathname.startsWith('/api/')) return route.continue();
    if (request.method() !== 'GET') { writes.push(url.pathname); return route.abort(); }
    if (url.pathname === '/api/public-shop-snapshot/johsport') {
      return route.fulfill({ status: seeded ? 200 : 404, json: seeded ? snapshot : {} });
    }
    if (resolverHealthy && url.pathname === '/api/commerce-public/resolve/johsport') {
      return route.fulfill({ json: { kind: 'business', id: 'johsport', slug: 'johsport', name: 'Synthetic Johsport' } });
    }
    return route.fulfill({ status: 503, json: {} });
  });
  await page.goto('/shop/johsport?view=feed');
  await expect(page.getByRole('heading', { name: 'Published fixture jersey' })).toBeVisible();
  await expect(page.getByText('Synthetic Johsport · Browse only')).toBeVisible();
  await page.getByRole('button',{name:'Johsport photos'}).click();
  const photoGallery = page.getByRole('dialog',{name:'Johsport photos'});
  const photos = photoGallery.getByRole('img');
  await expect(photos).toHaveCount(4);
  await expect.poll(()=>photos.evaluateAll(items=>items.every(img=>(img as HTMLImageElement).complete && (img as HTMLImageElement).naturalWidth > 0))).toBe(true);
  await page.keyboard.press('Escape');

  await expect(page.getByText(/Live checkout is temporarily unavailable/)).toBeVisible();
  await expect(page.getByRole('button', { name: /Add to cart|Out of stock/ })).toHaveCount(0);
  await expect(page.locator('img[src^="data:image/png"]')).toHaveCount(1);
  await page.getByRole('region', { name: 'Swipe to discover products' }).focus();
  await page.keyboard.press('ArrowDown');
  await expect.poll(() => page.getByRole('region', { name: 'Swipe to discover products' }).evaluate(el => el.scrollTop)).toBeGreaterThan(800);

  await page.getByRole('button', { name: 'Grid', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Saved product grid' })).toBeVisible();
  await expect(page).toHaveURL(/view=grid/);
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await page.getByRole('searchbox', { name: 'Product or category' }).fill('Second');
  await page.getByRole('button', { name: 'Show 1 results' }).click();
  await expect(page.getByRole('heading', { name: 'Published fixture jersey' })).toHaveCount(0);
  await page.getByRole('button', { name: /Second published jersey/ }).click();
  const details = page.getByRole('dialog');
  await expect(details.getByRole('heading', { name: 'Second published jersey' })).toBeVisible();
  await expect(details.getByText('Last published price')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Discover', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Swipe to discover products' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Second published jersey' })).toBeVisible();
  await page.getByRole('button', { name: 'Clear search (1 results)' }).click();
  await expect(page.getByRole('heading', { name: 'Published fixture jersey' })).toBeVisible();
  expect(writes).toEqual([]);
  resolverHealthy = true;
  await page.reload();
  await expect(page.getByText('Synthetic Johsport · Browse only')).toBeVisible();
  seeded = false;
  await page.reload();
  await expect(page.getByText('Failed to load store')).toBeVisible();
  await expect(page.getByText('Synthetic Johsport · Browse only')).toHaveCount(0);
});
