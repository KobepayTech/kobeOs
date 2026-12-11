import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 1280, height: 800 } });

test('opens Property Manager with a fully visible, keyboard-operable native filter', async ({ page }) => {
  const fixtures: Record<string, unknown> = {
    '/onboarding': { completed: true, steps: [], completedCount: 3, totalCount: 3 },
    '/onboarding/guided': { completed: true },
    '/app-marketplace/apps': [{
      appId: 'property', access: 'trial', installedAt: Date.now(), trialEndsAt: Date.now() + 86_400_000,
      daysRemaining: 1, priceTzs: 25000, priceUsd: 10, paymentProviders: { palmPesa: false, paypal: false },
    }],
    '/property/properties': [{ id: 'one', name: 'Mlimani House' }, { id: 'two', name: 'Upanga Corner' }],
    '/property/units': [],
    '/property/tenants': [],
    '/property/payments': [],
  };
  await page.addInitScript((fixtures) => {
    localStorage.setItem('kobe_auth_token', 'synthetic-property-token');
    localStorage.setItem('kobeos_auth_user', JSON.stringify({ id: 'property-fixture', email: 'owner@example.test' }));
    localStorage.setItem('kobeos_store_onboarding_complete:property-fixture', 'true');
    localStorage.setItem('kobeos_entitlement_owner', 'property-fixture');
    const realFetch = window.fetch.bind(window);
    window.fetch = (input, init) => {
      const url = new URL(input instanceof Request ? input.url : input instanceof URL ? input.href : input, location.origin);
      if (!url.pathname.startsWith('/api/')) return realFetch(input, init);
      if ((init?.method ?? 'GET') !== 'GET') throw new Error('The Property filter is read-only.');
      return Promise.resolve(new Response(JSON.stringify(fixtures[url.pathname.slice(4)] ?? []), {
        headers: { 'content-type': 'application/json' },
      }));
    };
  }, fixtures);
  const origin = new URL(test.info().project.use.baseURL ?? 'http://127.0.0.1:4173').origin;
  await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  await page.goto('/');
  await page.getByRole('button', { name: 'Property', exact: true }).first().click();
  const filter = page.getByRole('combobox', { name: 'Filter by property' });
  await expect(filter).toBeVisible();
  await expect(filter).toHaveValue('');
  await expect(filter).toHaveCSS('padding-top', '0px');
  await expect(filter).toHaveCSS('padding-bottom', '0px');
  const fits = await filter.evaluate(el => {
    const s = getComputedStyle(el);
    const used = [s.paddingTop, s.paddingBottom, s.borderTopWidth, s.borderBottomWidth].reduce((sum, v) => sum + parseFloat(v), 0);
    return el.getBoundingClientRect().height - used >= (parseFloat(s.lineHeight) || parseFloat(s.fontSize) * 1.2);
  });
  expect(fits).toBe(true);
  await filter.focus();
  await filter.press('ArrowDown');
  await expect(filter).toHaveValue('one');
  await expect(page.getByRole('heading', { name: 'Mlimani House' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Upanga Corner' })).toHaveCount(0);
  const nav = page.getByRole('navigation', { name: 'Property workspace', exact: true });
  await nav.getByRole('button', { name: 'Collections' }).click();
  await expect(page.getByRole('heading', { name: 'Collections' })).toBeVisible();
});
