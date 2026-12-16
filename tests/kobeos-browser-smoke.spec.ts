import { expect, test, type Page } from '@playwright/test';

const fixture = {
  accessToken: 'synthetic-test-token',
  refreshToken: 'synthetic-refresh',
  user: {
    id: 'browser-fixture',
    email: 'browser-fixture@example.test',
    displayName: 'Amina Fixture',
    phone: '+255700000001',
  },
};

async function isolate(page: Page, baseURL: string) {
  const origin = new URL(baseURL).origin;
  const writes: { path: string; body: Record<string, unknown> }[] = [];
  await page.routeWebSocket('**/*', socket => socket.close());
  await page.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin) return route.abort();
    if (!url.pathname.startsWith('/api/')) return route.continue();
    const path = url.pathname;
    if (!['GET', 'HEAD'].includes(request.method())) {
      writes.push({ path, body: request.postDataJSON() ?? {} });
      if (path === '/api/auth/phone/request') return route.fulfill({ status: 201, json: { sent: true } });
      if (path === '/api/auth/phone/verify') return route.fulfill({ status: 201, json: fixture });
      return route.fulfill({ status: 403, json: { message: 'Unexpected write in browser smoke test.' } });
    }
    if (path.endsWith('/sign-in-methods')) {
      return route.fulfill({ json: {
        password: true, phoneCode: { enabled: true }, google: { enabled: true },
        meta: { enabled: true }, tiktok: { enabled: false },
      } });
    }
    if (path === '/api/onboarding') {
      return route.fulfill({ json: { completed: false, completedCount: 0, totalCount: 3, steps: [] } });
    }
    if (path === '/api/onboarding/guided') return route.fulfill({ json: {} });
    if (path.endsWith('/health')) return route.fulfill({ json: { status: 'ok' } });
    return route.fulfill({ json: [] });
  });
  return writes;
}

test.use({ serviceWorkers: 'block' });

test('first run asks for language, lets guests explore, and keeps deferred setup deferred', async ({ page, baseURL }) => {
  const writes = await isolate(page, baseURL!);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'English or Kiswahili?' })).toBeVisible();
  await page.getByRole('button', { name: 'Kiswahili', exact: true }).click();
  await page.getByRole('button', { name: 'Ruka kwa sasa', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Chunguza KobeOS' })).toBeVisible();
  expect(writes).toEqual([]);
  await page.getByRole('button', { name: 'Rudi kwenye usajili' }).click();
  await page.getByRole('textbox', { name: /ungependa nikuitaje/i }).fill('Amina Fixture');
  await page.getByRole('button', { name: 'Tuma jibu' }).click();
  await expect(page.getByRole('button', { name: /Tumia TikTok.*haipatikani/i })).toBeDisabled();
  await page.getByRole('button', { name: 'Namba ya simu', exact: true }).click();
  await page.getByLabel(/Tutume msimbo/).fill(fixture.user.phone);
  await page.getByRole('button', { name: 'Tuma jibu' }).click();
  await page.getByLabel(/Umepokea msimbo/).fill('012345');
  await page.getByRole('button', { name: 'Thibitisha msimbo' }).click();
  await page.getByRole('button', { name: 'Ruka maandalizi ya biashara' }).click();
  await expect(page.getByRole('heading', { name: 'Anzia hapa' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Anzia hapa' })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(writes.map(({ path, body }) => [path, body.intent])).toEqual([
    ['/api/auth/phone/request', 'signup'], ['/api/auth/phone/verify', 'signup'],
  ]);
});

test('the workspace routes to Property, subscriptions, setup and the catalogue without starting transactions', async ({ page, baseURL }) => {
  const writes = await isolate(page, baseURL!);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(({ user, accessToken }) => {
    localStorage.setItem('kobeos_auth_user', JSON.stringify(user));
    localStorage.setItem('kobe_auth_token', accessToken);
    localStorage.setItem(`kobeos_store_onboarding_deferred:${user.id}`, 'true');
  }, fixture);
  await page.goto('/');
  const starter = page.getByRole('region', { name: 'Start here' });
  await expect(starter).toBeVisible();
  for (const action of [/Run a shop/, /Run a hotel/, /Manage cargo/]) {
    await expect(starter.getByRole('button', { name: action })).toBeVisible();
  }
  await starter.getByRole('button', { name: /Manage properties/ }).click();
  await expect(page.getByRole('heading', { name: 'Install Property Manager?' })).toBeVisible();
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await starter.getByRole('button', { name: 'Plans & payments' }).click();
  await expect(page.getByRole('heading', { name: 'Subscriptions & payments' })).toBeVisible();
  await page.getByRole('button', { name: 'Close window', exact: true }).click();
  await starter.getByRole('button', { name: 'Business setup', exact: true }).click();
  await expect(page.getByRole('dialog').getByRole('heading', { name: 'Let’s set up together' })).toBeVisible();
  await page.getByRole('button', { name: 'Continue setup later' }).click();
  await starter.getByRole('button', { name: 'All apps', exact: true }).click();
  const catalogue = page.locator('[data-window-content]').last();
  await expect(catalogue.getByText('KobeOS App Store', { exact: true })).toBeVisible();
  await expect(catalogue.getByRole('heading', { name: 'Kobe Commerce', exact: true }).first()).toBeVisible();
  expect(writes).toEqual([]);
  expect(errors).toEqual([]);
});

test('desktop island opens Kobe AI and refreshes without losing the selected background', async ({ page, baseURL }) => {
  const writes = await isolate(page, baseURL!);
  await page.addInitScript(({ user, accessToken }) => {
    localStorage.setItem('kobeos_auth_user', JSON.stringify(user));
    localStorage.setItem('kobe_auth_token', accessToken);
    localStorage.setItem(`kobeos_store_onboarding_deferred:${user.id}`, 'true');
  }, fixture);
  await page.goto('/');
  await expect(page.getByRole('region', { name: 'Start here' })).toBeVisible();
  await page.getByRole('button', { name: 'Kobe AI', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Ask Kobe AI' })).toBeVisible();
  await expect(page.getByRole('img', { name: /^Kobe is/ }).last()).toBeVisible();
  await expect(page.getByText('Try an example', { exact: true })).toBeVisible();
  await page.keyboard.press('Control+k');
  await page.mouse.click(8, 120, { button: 'right' });
  await page.getByRole('button', { name: 'Change Background' }).click();
  const dialog = page.getByRole('dialog', { name: 'Change Background' });
  await expect(dialog).toBeVisible();
  const background = () => page.evaluate(() => document.documentElement.style.getPropertyValue('--os-wallpaper'));
  const original = await background();
  await dialog.getByRole('button', { name: 'Sunset', exact: true }).click();
  const expected = await background();
  expect(expected).not.toBe(original);
  await page.getByRole('button', { name: 'Settings', exact: true }).first().click();
  const settingsWindow = page.locator('[data-window-content]').getByText('Appearance', { exact: true });
  await expect(settingsWindow).toBeVisible();
  const refresh = page.waitForResponse(response => new URL(response.url()).pathname === '/api/app-marketplace/apps');
  await page.mouse.click(8, 120, { button: 'right' });
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await refresh;
  await expect(settingsWindow).toBeVisible();
  expect(await background()).toBe(expected);
  await page.reload();
  await expect(page.getByRole('region', { name: 'Start here' })).toBeVisible();
  expect(await background()).toBe(expected);
  expect(writes).toEqual([]);
});
