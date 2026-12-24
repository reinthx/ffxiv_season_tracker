import { test, expect } from '@playwright/test';
import { pinTestDate } from './helpers';

test('landing shows both trackers and ACTIVE moogle badge', async ({ page }) => {
  await pinTestDate(page);
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Aetherlog');
  await expect(page.locator('.aetherlog-cover')).toHaveJSProperty('naturalWidth', 256);

  await expect(page.locator('a[href="/series/"]')).toBeVisible();
  await expect(page.locator('#moogle-card')).toBeVisible();

  const badge = page.locator('#moogle-card-badge');
  await expect(badge).toBeVisible();
  await expect(badge).toContainText('ACTIVE');

  // Build check valve: footer shows which commit this bundle came from
  await expect(page.locator('#site-version')).toContainText('build');
});

test('Aetherlog links back from each tracker on mobile', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 780 });
  for (const route of ['/series/', '/moogle/', '/artifacts/']) {
    await page.goto(route);
    await expect(page).toHaveTitle(/Aetherlog/);
    await page.getByRole('link', { name: 'Aetherlog', exact: true }).click();
    await expect(page).toHaveURL('/');
  }
});
