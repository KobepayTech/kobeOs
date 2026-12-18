import { expect, test } from '@playwright/test';

const category = 'Limited Edition Football Clothing and Accessories for Training & Weekend Matches';
const product = 'Johsport Championship Training Shirt with ExtraLongUnbrokenCollectionIdentifier2026';
for (const [width, height, outage] of [[320, 568, false], [390, 660, true], [667, 375, false]] as const) {
  test.describe(`${width}×${height}${outage ? ' fallback' : ''}`, () => {
    test.use({ viewport: { width, height }, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
    test('side swipe fits the full name and leaves the shopping controls reachable', async ({ page, baseURL }) => {
      const products = [
        { id: 'other', name: 'Other item', stock: 4, currency: 'TZS', price: 5000, variants: [] },
        { id: 'main', name: product, category, sku: 'TEST', stock: 5, price: 15000, currency: 'TZS', variants: [] },
      ];
      const settings = { id: 'fixture', storeName: 'Johsport fixture', domainSlug: 'johsport', isPublished: true };
      await page.route('**/*', route => {
        const url = new URL(route.request().url());
        if (url.origin !== new URL(baseURL!).origin || route.request().method() !== 'GET') return route.abort();
        if (!url.pathname.startsWith('/api/')) return route.continue();
        if (url.pathname.endsWith('/public-shop-snapshot/johsport')) return route.fulfill({ json: { slug: 'johsport', name: 'Johsport fixture', publishedAt: Date.now(), products: products.map(p => ({ category: '', ...p })) } });
        if (outage) return route.fulfill({ status: 503, json: {} });
        if (url.pathname.endsWith('/store/johsport')) return route.fulfill({ json: { settings, products } });
        if (url.pathname.endsWith('/commerce-public/resolve/johsport')) return route.fulfill({ json: { kind: 'business', id: 'fixture', slug: 'johsport' } });
        return route.fulfill({ json: [] });
      });
      await page.goto('/shop/johsport');
      const feed = page.getByRole('region', { name: 'Swipe to discover products' });
      await expect(feed).toBeVisible();
      expect(await feed.evaluate(el => getComputedStyle(el).touchAction)).toBe('pan-y pinch-zoom');
      expect(await page.evaluate(() => visualViewport?.scale)).toBe(1);
      const cdp = await page.context().newCDPSession(page);
      const swipe = async (type: 'touchStart' | 'touchMove' | 'touchEnd', x?: number) => {
        await cdp.send('Input.dispatchTouchEvent', { type, touchPoints: x === undefined ? [] : [{ x, y: 130 }] });
      };
      await swipe('touchStart', width - 60);
      for (const x of [width - 100, width / 2, 80, 30]) await swipe('touchMove', x);
      await swipe('touchEnd');
      const heading = feed.getByRole('heading', { name: product, exact: true });
      await expect(feed.getByRole('heading', { name: 'Other item', exact: true })).toHaveCount(0);
      await expect(heading).toBeInViewport({ ratio: 1 });
      const caption = page.locator('[data-product-caption]');
      const footer = page.locator('[data-discover-bottom]');
      const buy = page.getByRole('button', { name: `Buy ${product}` });
      const overlaps = await caption.evaluate(el => {
        const heading = el.querySelector('h2')!;
        const footer = document.querySelector('[data-discover-bottom]')!;
        const rail = document.querySelector('[aria-label="Product actions"]')!;
        const bounds = footer.getBoundingClientRect();
        const range = document.createRange();
        range.selectNodeContents(heading);
        return Array.from(range.getClientRects()).some(r =>
          r.left < 0 || r.right > rail.getBoundingClientRect().left || r.top < 0 || r.bottom > bounds.top);
      });
      expect(overlaps).toBe(false);
      expect(await feed.evaluate(el => el.scrollWidth)).toBe(width);
      expect(Math.round((await footer.boundingBox())!.height)).toBeLessThan(height * 0.36);
      await expect(buy).toBeInViewport({ ratio: 1 });

      await page.getByRole('button', { name: 'Categories', exact: true }).click();
      const selection = page.getByRole('button', { name: category, exact: true });
      await expect(selection).toHaveAttribute('aria-pressed', 'true');
      expect(await selection.evaluate(el => el.scrollWidth === el.clientWidth)).toBe(true);
      await selection.click();
      await buy.click();
      const dialog = page.getByRole('dialog');
      await expect(dialog.getByRole('heading', { name: product })).toBeVisible();
      expect(await dialog.evaluate(el => el.scrollWidth === el.clientWidth)).toBe(true);
      await dialog.getByRole('button', { name: 'Add to cart', exact: true }).click();
      await page.getByRole('button', { name: 'Shopping bag, 1 items' }).click();
      await expect(dialog.getByText(`1 × ${product}`)).toBeVisible();
    });
  });
}
