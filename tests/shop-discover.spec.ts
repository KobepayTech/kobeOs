import { expect, test } from '@playwright/test';

for (const viewport of [{ width: 390, height: 844 }, { width: 1440, height: 900 }]) {
test.describe(`Discover ${viewport.width}×${viewport.height}`, () => {
const mobile = viewport.width < 500;
test.use({ viewport, hasTouch: mobile, isMobile: mobile, serviceWorkers: 'block' });

test('shared storefront switches between swipe and grid without losing its bag', async ({ page, baseURL }) => {
  const origin = new URL(baseURL!).origin;
  const rows = [
    { id: 'red', name: 'Red jersey', sku: 'QA-RED', category: 'Sports', price: 25000, currency: 'TZS', stock: 4, variants: [] },
    { id: 'blue', name: 'Blue jersey', sku: 'QA-BLUE', category: 'Sports', price: 28000, currency: 'TZS', stock: 0, variants: [] },
  ];
  const shop = (products = rows) => ({ settings: { id: 'shop', storeName: 'Synthetic Johsport', isPublished: true, domainSlug: 'johsport', template: 'modern' }, products });
  let unavailable = false;
  let empty = false;
  let live = false;
  await page.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin) return route.abort();
    if (!url.pathname.startsWith('/api/')) return route.continue();
    if (request.method() !== 'GET') return route.abort();
    if (url.pathname.includes('/commerce-public/resolve/')) {
      return route.fulfill({ json: { kind: 'business', id: 'shop', slug: 'johsport', name: 'Synthetic Johsport' } });
    }
    if (url.pathname.endsWith('/live-sales/public/johsport')) {
      return route.fulfill({ json: live ? { live: true, title: 'Synthetic live', products: [{ productId: 'red', code: 'LIVE-RED', name: 'Red jersey', livePrice: 24000, catalogPrice: 25000, stock: 2, currency: 'TZS' }] } : { live: false } });
    }
    if (url.pathname.endsWith('/live-sales/public/checkout/synthetic-expired')) {
      return route.fulfill({ json: { expired: true, status: 'EXPIRED' } });
    }
    if (url.pathname.endsWith('/store/johsport')) {
      return unavailable ? route.fulfill({ status: 503, json: {} }) : route.fulfill({ json: shop(empty ? [] : rows) });
    }
    return route.fulfill({ json: [] });
  });

  await page.goto('/shop/johsport');
  const feed = page.getByRole('region', { name: 'Swipe to discover products' });
  await expect(feed).toBeVisible();
  const box = await feed.boundingBox();
  expect(box).toEqual({ x: 0, y: 0, ...viewport });
  const footer = await page.locator('[data-discover-bottom]').boundingBox();
  expect(footer!.y + footer!.height).toBe(viewport.height);
  expect(footer!.y).toBeGreaterThan(viewport.height - 115);
  expect(await page.locator('.sf-hero').count()).toBe(0);
  await expect(feed).toBeVisible();
  await expect(page.getByRole('button', { name: 'Discover', exact: true })).toHaveAttribute('aria-pressed', 'true');
  if (mobile) {
    const cdp = await page.context().newCDPSession(page);
    const move = (type: 'touchStart' | 'touchMove' | 'touchEnd', y?: number) =>
      cdp.send('Input.dispatchTouchEvent', { type, touchPoints: y === undefined ? [] : [{ x: 170, y }] });
    await move('touchStart', 680);
    for (const y of [620, 540, 460, 360, 250, 130]) {
      await move('touchMove', y);
      await page.waitForTimeout(22);
    }
    await move('touchEnd');
  } else await page.getByRole('button', { name: 'Next product' }).click();
  await expect.poll(() => feed.evaluate(element => element.scrollTop)).toBeGreaterThan(viewport.height - 20);
  await page.getByRole('button', { name: 'Buy Blue jersey' }).click();
  await expect(page.getByRole('button', { name: 'Add to cart', exact: true })).toBeDisabled();
  await page.keyboard.press('Escape');
  if (mobile) { await feed.focus(); await page.keyboard.press('ArrowUp'); }
  else await page.getByRole('button', { name: 'Previous product' }).click();
  await expect.poll(() => feed.evaluate(element => element.scrollTop)).toBeLessThan(20);
  await page.getByRole('button', { name: 'Buy Red jersey' }).click();
  await page.getByRole('button', { name: 'Add to cart', exact: true }).click();
  await page.getByRole('button', { name: 'Grid', exact: true }).click();
  await expect(feed).toHaveCount(0);
  await expect(page).toHaveURL(/view=grid/);
  await page.getByRole('button', { name: /Shopping bag, 1 item/ }).click();
  await expect(page.getByRole('button', { name: 'Checkout', exact: true })).toBeVisible();
  await page.goto('/shop/johsport?view=feed');
  await expect(feed).toBeVisible();

  await expect(page.getByRole('button', { name: 'Shop Live' })).toHaveCount(0);
  live = true;
  await page.goto('/shop/johsport?view=feed&live=synthetic-expired');
  await expect(page.getByRole('alert')).toContainText('This Live reservation has expired');
  await page.getByRole('button', { name: 'Shop Live' }).click();
  await expect(page.getByRole('button', { name: 'Add & shop' })).toBeVisible();
  await page.getByRole('button', { name: 'Minimize Live shopping' }).click();
  await expect(page.getByRole('button', { name: 'Shop Live' })).toBeVisible();
  live = false;
  empty = true;
  await page.reload();
  await expect(page.getByText('No products yet')).toBeVisible();
  unavailable = true;
  await page.reload();
  await expect(page.getByText('Failed to load store')).toBeVisible();
  await expect(page.getByText('No products yet')).toHaveCount(0);
});

});
}
