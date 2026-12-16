import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 420, height: 860 }, hasTouch: true, isMobile: true, serviceWorkers: 'block' });

test('shared storefront switches between swipe and grid without losing its bag', async ({ page, baseURL }) => {
  const origin = new URL(baseURL!).origin;
  const rows = [
    { id: 'red', name: 'Red jersey', sku: 'QA-RED', category: 'Sports', price: 25000, currency: 'TZS', stock: 4 },
    { id: 'blue', name: 'Blue jersey', sku: 'QA-BLUE', category: 'Sports', price: 28000, currency: 'TZS', stock: 0 },
  ];
  const shop = (products = rows) => ({ settings: { id: 'shop', storeName: 'Synthetic Johsport', isPublished: true, domainSlug: 'johsport', template: 'modern' }, products });
  let unavailable = false;
  let empty = false;
  await page.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin) return route.abort();
    if (!url.pathname.startsWith('/api/')) return route.continue();
    if (request.method() !== 'GET') return route.abort();
    if (url.pathname.includes('/commerce-public/resolve/')) {
      return route.fulfill({ json: { kind: 'business', id: 'shop', slug: 'johsport', name: 'Synthetic Johsport' } });
    }
    if (url.pathname.endsWith('/store/johsport')) {
      return unavailable ? route.fulfill({ status: 503, json: {} }) : route.fulfill({ json: shop(empty ? [] : rows) });
    }
    return route.fulfill({ json: [] });
  });

  await page.goto('/shop/johsport');
  const feed = page.getByRole('region', { name: 'Swipe to discover products' });
  await expect(feed).toBeVisible();
  await expect(page.getByRole('button', { name: 'Discover', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Next product' }).click();
  await expect.poll(() => feed.evaluate(element => element.scrollTop)).toBeGreaterThan(300);
  await expect(page.getByRole('button', { name: 'Out of stock' })).toBeDisabled();
  await page.getByRole('button', { name: 'Previous product' }).click();
  await expect.poll(() => feed.evaluate(element => element.scrollTop)).toBeLessThan(20);
  await page.getByRole('button', { name: 'Add Red jersey to cart' }).click();
  await page.getByRole('button', { name: 'Grid', exact: true }).click();
  await expect(feed).toHaveCount(0);
  await expect(page).toHaveURL(/view=grid/);
  await page.getByRole('button', { name: /Shopping bag, 1 item/ }).click();
  await expect(page.getByRole('button', { name: 'Checkout', exact: true })).toBeVisible();
  await page.goto('/shop/johsport?view=feed');
  await expect(feed).toBeVisible();

  empty = true;
  await page.reload();
  await expect(page.getByText('No products yet')).toBeVisible();
  unavailable = true;
  await page.reload();
  await expect(page.getByText('Failed to load store')).toBeVisible();
  await expect(page.getByText('No products yet')).toHaveCount(0);
});
