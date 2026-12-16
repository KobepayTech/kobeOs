import { expect, test } from '@playwright/test';

test('real zero-price products survive on Johsport live and outage while UUID placeholders do not', async ({ page, baseURL }) => {
  const origin = new URL(baseURL!).origin;
  let outage = false;
  let named = true;
  const untrusted = { id: 'placeholder', name: '0d66fe0b E45c 4687 88ed 471bab228a90', price: 0, currency: 'TZS', stock: 0, category: '' };
  const gift = { id: 'gift', name: 'Free sample', price: 0, currency: 'TZS', stock: 4, category: 'Samples', sku: 'GIFT' };
  const products = () => named ? [untrusted, gift] : [untrusted];
  await page.route('**/*', route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin) return route.abort();
    if (!url.pathname.startsWith('/api/')) return route.continue();
    if (request.method() !== 'GET') return route.abort();
    if (url.pathname === '/api/public-shop-snapshot/johsport') return route.fulfill({ json: {
      slug: 'johsport', name: 'Synthetic Johsport', publishedAt: Date.now(), products: products(),
    } });
    if (outage) return route.fulfill({ status: 503, json: {} });
    if (url.pathname === '/api/commerce-public/resolve/johsport') return route.fulfill({ json: {
      kind: 'business', id: 'test-store', slug: 'johsport', name: 'Synthetic Johsport',
    } });
    if (url.pathname === '/api/store/johsport') return route.fulfill({ json: {
      settings: { isPublished: true, storeName: 'Synthetic Johsport', domainSlug: 'johsport', template: 'modern', bannerVisible: true },
      products: products(),
    } });
    return route.fulfill({ json: [] });
  });
  await page.goto('/shop/johsport?view=grid');
  await expect(page.getByText(gift.name, { exact: true }).first()).toBeVisible();
  await expect(page.getByText(untrusted.name, { exact: true })).toHaveCount(0);
  outage = true;
  await page.goto('/shop/johsport?view=feed');
  await expect(page.getByRole('heading', { name: gift.name })).toBeVisible();
  await expect(page.getByText(untrusted.name, { exact: true })).toHaveCount(0);
  named = false;
  await page.reload();
  await expect(page.getByText('No saved products available to browse.')).toBeVisible();
  await expect(page.getByText(untrusted.name, { exact: true })).toHaveCount(0);
});
