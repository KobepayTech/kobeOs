import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, serviceWorkers: 'block' });
test('explicit readiness permits the same after-hours request and truthful acknowledgement', async ({ page, baseURL }) => {
  const origin = new URL(baseURL!).origin;
  let ready = false;
  const requests: unknown[] = [];
  const receipt = { reference: '10634566-7b41-4191-8763-9eb9770a0bfe', status: 'PENDING_SHOP_CONFIRMATION', stockReserved: false, paymentTaken: false };
  const productId = '10634566-7b41-4191-8763-9eb9770a0bf1';
  await page.route('**/*', route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin) return route.abort();
    if (!url.pathname.startsWith('/api/')) return route.continue();
    if (url.pathname === '/api/public-shop-snapshot/other') return route.fulfill({json:{slug:'other',name:'Other fixture',publishedAt:Date.now(),products:[]}});
    if (url.pathname === '/api/public-shop-snapshot/johsport') return route.fulfill({ json: {
      slug: 'johsport', name: 'Synthetic Johsport', publishedAt: Date.now(), products: [
        { id: productId, name: 'Fixture jersey', currency: 'TZS', price: 25000, category: 'Sports' },
        { id: 'ineligible', name: 'Other jersey', currency: 'TZS', price: 30000, category: 'Sports' },
      ],
    } });
    if (url.pathname === '/api/storefront-requests/availability/johsport') return route.fulfill({ json: {
      ready, products: ready ? [{ productId, variants: [{ id: 'red-large', name: 'Red, Large', attributes: {} }] }] : [],
    } });
    if (url.pathname === '/api/storefront-requests/johsport' && request.method() === 'POST') {
      requests.push(request.postDataJSON());
      if (requests.length === 1) return route.abort();
      return route.fulfill({ status: 201, json: receipt });
    }
    if (url.pathname === `/api/storefront-requests/status/${receipt.reference}`) return route.fulfill({ json: { ...receipt, status: 'SHOP_CONFIRMED' } });
    return route.fulfill({ status: 503, json: {} });
  });

  await page.goto('/shop/johsport?view=grid');
  await expect(page.getByText('Synthetic Johsport · Browse only')).toBeVisible();
  await page.getByRole('button', { name: /Fixture jersey/ }).click();
  await expect(page.getByRole('button', { name: 'Add to order request' })).toHaveCount(0);
  expect(requests).toHaveLength(0);
  ready = true;
  await page.reload();
  await expect(page.getByText('Synthetic Johsport · Order requests available')).toBeVisible();
  await page.getByRole('button', { name: /Other jersey/ }).click();
  await expect(page.getByRole('button', { name: 'Add to order request' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  const fill = async () => {
    await page.getByRole('button', { name: /Fixture jersey/ }).click();
    await expect(page.getByRole('button', { name: 'Add to order request' })).toBeDisabled();
    await page.getByRole('combobox', { name: 'Variant' }).selectOption('red-large');
    await page.getByRole('spinbutton', { name: 'Quantity' }).fill('2');
    await page.getByRole('button', { name: 'Add to order request' }).click();
    await page.getByRole('button', { name: /Review request/ }).click();
    await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Synthetic Customer');
    await page.getByRole('textbox', { name: 'Phone' }).fill('+255700000001');
    await page.getByRole('combobox', { name: 'Fulfillment' }).selectOption('DELIVERY');
    await page.getByRole('textbox', { name: 'Delivery address' }).fill('Synthetic test address');
  };
  await fill();
  await page.getByRole('button', { name: 'Send order request' }).click();
  await expect(page.getByRole('alert')).toContainText('Retry to check the same request');
  const pending = await page.evaluate(() => JSON.stringify(sessionStorage));
  expect(pending).not.toMatch(/Synthetic Customer|255700000001|Synthetic test address|red-large/);
  await page.reload();
  await fill();
  await page.getByRole('textbox', { name: 'Delivery address' }).fill('Different address');
  await page.getByRole('button', { name: 'Send order request' }).click();
  await expect(page.getByRole('alert')).toContainText('An earlier request may already have been saved');
  expect(requests).toHaveLength(1);
  await page.getByRole('textbox', { name: 'Delivery address' }).fill('Synthetic test address');
  await page.getByRole('button', { name: 'Send order request' }).click();
  await expect(page.getByText(receipt.reference)).toBeVisible();
  expect(requests).toHaveLength(2);
  expect(requests[1]).toEqual(requests[0]);
  expect(requests[0]).toMatchObject({ fulfillmentMethod: 'DELIVERY', lines: [{ productId, variantId: 'red-large', quantity: 2 }] });
  const stored = await page.evaluate(() => JSON.stringify(sessionStorage));
  expect(stored).toContain(receipt.reference);
  expect(stored).not.toMatch(/Synthetic Customer|255700000001|Synthetic test address|red-large|fingerprint/);
  await page.reload();
  await page.getByRole('button', { name: 'Track order request' }).click();
  await expect(page.getByText(receipt.reference)).toBeVisible();
  await page.getByRole('button', { name: 'Check request status' }).click();
  await expect(page.getByText('Shop acknowledged your request')).toBeVisible();
  await page.goto('/shop/other?view=grid');
  await expect(page.getByText('Other fixture · Browse only')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Track order request' })).toHaveCount(0);
  expect(requests).toHaveLength(2);
});
