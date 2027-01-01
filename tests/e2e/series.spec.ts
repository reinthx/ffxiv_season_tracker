import { test, expect } from '@playwright/test';
import { gotoSeries } from './helpers';

test('XP cards preserve gaps between readings and fit a phone', async ({page}) => {
  await page.setViewportSize({width:360,height:790});
  await page.addInitScript(() => localStorage.setItem('ffxiv-xp-history',JSON.stringify([
    {date:'2026-12-02',totalXP:1000},{date:'2026-12-03',totalXP:3500},{date:'2026-12-06',totalXP:6000}
  ])));
  await gotoSeries(page);
  await expect(page.locator('#xp-summary')).toHaveText('+2,500 XP');
  await page.locator('#xp-range').selectOption('7');
  await expect(page.locator('#xp-calendar button')).toHaveCount(7);
  await expect(page.locator('#xp-calendar button').last()).toHaveAttribute('title',/Gain unknown/);
  await page.locator('#xp-total').click();
  await expect(page.locator('#xp-plot .point')).toHaveCount(3);
  await expect(page.locator('#xp-plot line:not(.target)')).toHaveCount(1);
  await page.locator('#xp-range').selectOption('0');
  expect(await page.locator('#xp-calendar button').count()).toBeGreaterThan(7);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('mobile series overview follows manual progress and fits a small phone', async ({ page }) => {
  await page.setViewportSize({width:360,height:790});
  await gotoSeries(page);
  await page.locator('#inp-level').fill('16');
  await page.locator('#inp-xp').fill('2000');
  await page.getByRole('button',{name:'Update Progress'}).click();
  await expect(page.locator('#series-level')).toHaveText('Series level 16');
  await expect(page.locator('#season-xp-label')).toHaveText('50,500 / 108,000 XP');
  await expect(page.locator('#level-xp-label')).toHaveText('2,000 / 5,500 XP');
  await page.getByRole('button',{name:'Link your character'}).click();
  await expect(page.locator('#series-character-details')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('series tracker loads current Series 12 with 25 rewards', async ({ page }) => {
  await gotoSeries(page);

  await expect(page.locator('#banner-patch')).toHaveText('Patch 7.56');
  await expect(page.locator('.tracker-meters .progress-track')).toHaveCount(3);
  await expect(page.locator('.tracker-meters #series-timeline-bar')).toBeVisible();
  await expect(page.locator('#banner-remain')).toHaveText(/\d+ days? left/);
  await expect(page.locator('#banner-pct-label')).toContainText('% elapsed');
  await expect(page.locator('#rewards-title')).toHaveText('Series 12 Rewards');

  const cards = page.locator('#rewards-grid .reward-card');
  await expect(cards).toHaveCount(25);
  await expect(page.locator('#rewards-grid .reward-card.is-special')).toHaveCount(5);

  // Milestone names from the new season
  await expect(page.locator('#rewards-grid')).toContainText('Half-rim Spectacles');
  await expect(page.locator('#rewards-grid')).toContainText('Little Red Viking');
  await expect(page.locator('#rewards-grid')).toContainText('Rocket Punch');

  // Milestone images resolve (no missing icon files)
  for (const name of ['Little Red Viking', 'Rocket Punch Identification Key']) {
    const img = page.locator('#rewards-grid .reward-card', { hasText: name }).locator('img');
    const src = await img.getAttribute('src');
    expect(src).toBeTruthy();
    const resp = await page.request.get(new URL(src!, page.url()).pathname);
    expect(resp.status()).toBe(200);
  }
});

test('past series tab lists Series 11', async ({ page }) => {
  await gotoSeries(page);
  await page.evaluate(() => (window as any).switchTab('data'));
  await expect(page.locator('#data-series-list')).toContainText('Series 11');
});
