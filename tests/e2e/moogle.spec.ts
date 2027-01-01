import { test, expect } from '@playwright/test';
import { pinTestDate } from './helpers';

test.beforeEach(async ({ page }) => {
  await pinTestDate(page);
  await page.goto('/moogle/');
  await expect(page.locator('#banner-event-name')).toHaveText('The Second Hunt for Astronomy');
});

test('linked character actions live in the hero until cleared', async ({ page }) => {
  await expect(page.locator('#moogle-link')).toBeVisible();
  await page.evaluate(() => (window as any).applyCharacter('Test Player','Gilgamesh','123456',null));
  await expect(page.locator('#moogle-link')).toBeHidden();
  await expect(page.locator('#moogle-player')).toHaveAttribute('href', /character\/123456\/$/);
  const hero = page.locator('.tracker-hero');
  await expect(hero.getByRole('button',{name:'Check owned'})).toBeVisible();
  await expect(hero.getByRole('button',{name:'Refresh from FFXIV Collect'})).toBeVisible();
  await page.setViewportSize({width:360,height:800});
  await expect(page.locator('#event-timeline-bar')).toBeVisible();
  expect(await hero.evaluate(el => el.scrollWidth <= el.clientWidth)).toBeTruthy();
  await hero.getByRole('button',{name:'Clear character'}).click();
  await expect(page.locator('#moogle-actions')).toBeHidden();
  await expect(page.locator('#moogle-link')).toBeVisible();
  await expect(page.locator('#moogle-player')).not.toHaveAttribute('href',/.+/);
});

test('moogle tracker shows active Astronomy event with full shop', async ({ page }) => {
  await expect(page.locator('#banner-tome-type')).toHaveText('Irregular Tomestone of Astronomy II');
  await expect(page.locator('#shop-grid .shop-row')).toHaveCount(30);
  await expect(page.locator('#shop-grid')).toContainText('Uolon Horn');
  // Token cost is surfaced on the headline item (not the token shop row)
  await expect(page.locator('#shop-grid .shop-row', { hasText: 'Uolon Horn (Mount)' })).toContainText('10🎟');
});

test('shop filters, previews, wishlist, owned and ignored views work on a phone', async ({page}) => {
  await page.setViewportSize({width:360,height:800});
  const shop = page.locator('#moogle-shop');
  const view = (state:string) => shop.locator('[data-view="'+state+'"]');
  const dodo = shop.locator('[data-id="dodo_horn"]');
  await shop.getByRole('searchbox').fill('HORN');
  await page.locator('#shop-category').selectOption('mount');
  await page.locator('#shop-sort').selectOption('name');
  await expect(shop.locator('.shop-row')).toHaveCount(2);
  await expect(shop.locator('.shop-row').first()).toContainText('Dodo Horn');
  await dodo.locator('.shop-item').click();
  await expect(page.locator('#modal-overlay')).toBeVisible();
  await page.locator('#modal-close').click();
  await dodo.getByRole('button',{name:'Ignore'}).click();
  await expect(dodo).toHaveCount(0);
  await view('ignored').click();
  await dodo.getByRole('button',{name:'Restore'}).click();
  await view('all').click();
  await dodo.getByRole('button',{name:'Own'}).click();
  await view('collected').click();
  await dodo.getByRole('button',{name:/Owned/}).click();
  await view('all').click();
  await dodo.locator('[data-action="wish"]').click();
  await view('wished').click();
  await expect(shop.locator('.shop-row')).toHaveCount(1);
  await expect(page.locator('#w-tomes-needed')).toHaveText('100');
  await expect(page.locator('#shop-category')).toHaveValue('mount');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('stack targets, partial purchases and bought quantities survive reload', async ({page}) => {
  const row = page.locator('[data-id="uolon_token"]');
  const more = row.getByRole('button',{name:'Increase Target'});
  await more.click();
  await expect(page.locator('#w-tomes-needed')).toHaveText('—');
  await row.locator('[data-action="wish"]').click();
  await expect(page.locator('#w-tomes-needed')).toHaveText('60');
  await row.getByRole('button',{name:'Increase Bought'}).click();
  await expect(page.locator('#w-tomes-remaining')).toHaveText('30');
  await row.getByRole('button',{name:'Mark all bought'}).click();
  await page.reload();
  await page.locator('[data-view="purchased"]').click();
  await expect(row.locator('.shop-stepper strong')).toHaveText(['2','2']);
  await more.click();
  await page.locator('[data-view="wished"]').click();
  await expect(row.locator('.shop-stepper strong')).toHaveText(['3','2']);
  await expect(page.locator('#w-tomes-remaining')).toHaveText('30');
  await expect(page.locator('#moogle-funded')).toHaveText('66%');
});

test('farming uses outstanding costs, selectable bonuses, and whole duty runs', async ({page}) => {
  const farm = page.locator('#tab-btn-farm');
  const plan = page.locator('#route-output');
  await farm.click();
  await expect(plan).toContainText('Set a wishlist goal');
  await page.locator('#tab-btn-wishlist').click();
  await page.locator('[data-id="uolon_horn"] [data-action="wish"]').click();
  await farm.click();
  await expect(plan).toContainText('The Porta Decumana');
  await expect(plan.locator('.farm-metrics strong')).toHaveText(['100','34','5h 6m']);
  await page.locator('#farm-priority').selectOption('runs');
  await expect(plan).toContainText('Windurst');
  await expect(plan.locator('.farm-metrics strong')).toHaveText(['100','12','8h']);
  await page.locator('#farm-bonuses').selectOption('live');
  await expect(plan).toContainText('80 projected');
  await expect(plan).toContainText('20 tomes to farm');
  await page.locator('#farm-bonuses').selectOption('event');
  await expect(plan).toContainText('Projected challenges cover the gap');
  await expect(page.locator('#f-token-status')).toContainText('0 / 10');
  await page.locator('#inp-tomes').fill('100');
  await page.locator('#inp-tomes').press('Enter');
  await expect(plan).toContainText('Tome cost covered');
  await expect(page.locator('#f-token-status')).toContainText('0 / 10');
});

test('variable duty payouts, undo and session reset keep manual balances accurate', async ({page}) => {
  await page.setViewportSize({width:360,height:780});
  await page.locator('[data-id="uolon_horn"] [data-action="wish"]').click();
  await page.locator('#tab-btn-farm').click();
  await page.locator('#farm-category').selectOption('pvp');
  const plan = page.locator('#route-output');
  await expect(plan).toContainText('20–34');
  await page.locator('#farm-search').fill('Hidden Gorge');
  const row = page.locator('.farm-row');
  const log = row.getByRole('button',{name:'Log run'});
  await expect(log).toBeDisabled();
  for (const value of ['3','5']) {
    await row.getByRole('combobox').selectOption(value);
    await log.click();
  }
  await expect(page.locator('#session-tomes')).toHaveText('8');
  await expect(page.locator('#session-time')).toHaveText('24m');
  await expect(plan).toContainText('92 tomes to farm');
  await row.getByRole('button',{name:'Undo last run'}).click();
  await expect(page.locator('#inp-tomes')).toHaveValue('3');
  await page.locator('#farm-search').fill('');
  await page.locator('#farm-played').check();
  await expect(row).toHaveCount(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.locator('#farm-reset').click();
  await expect(page.locator('#session-tomes')).toHaveText('0');
  await expect(page.locator('#inp-tomes')).toHaveValue('3');
  await page.reload();
  await expect(page.locator('#w-tomes-current')).toHaveText('3');
});

test('open Mogpendium advances into week five and then week six at reset', async ({context}) => {
  const tab = await context.newPage();
  await tab.clock.setFixedTime(new Date('2026-12-29T07:59:59Z'));
  await tab.goto('/moogle/');
  await tab.locator('#tab-btn-challenges').click();
  const active = tab.locator('#challenges-minimog > div').first();
  await expect(active).toContainText('Week 4');
  await tab.clock.setFixedTime(new Date('2026-12-29T08:00:00Z'));
  await tab.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(active).toContainText('Week 5');
  await expect(active).toContainText("4 areas of Pilgrim's Traverse");
  await expect(active).toContainText('10-floor set');
  await expect(active).toContainText('Delubrum Reginae (normal)');
  await expect(active).toContainText('+30');
  await expect(active).toContainText('+1 🎟');
  await expect(tab.locator('#challenges-weekly > div').first()).toContainText('+20');
  await expect(tab.locator('#wac-m5')).toHaveCount(1);
  await expect(tab.locator('#fac-m5')).toHaveCount(1);
  await tab.clock.setFixedTime(new Date('2027-01-05T08:00:00Z'));
  await tab.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(active).toContainText('Week 6');
  await expect(tab.locator('#wac-m5')).toHaveCount(0);
  await tab.close();
});

test('mogpendium lists minimog weeks and ultimog with token pills', async ({ page }) => {
  await page.evaluate(() => (window as any).switchTab('challenges'));
  await expect(page.locator('#challenges-ultimog')).toContainText('treasure dungeon');
  await expect(page.locator('#challenges-minimog')).toContainText('Zadnor');
  await expect(page.locator('#tab-challenges-content')).toContainText('🎟');
});

test('token status tracks wished Uolon Horn (0/10, still earnable)', async ({ page }) => {
  // Seed a fresh wishlist pre-load via localStorage, then reload.
  await page.evaluate(() =>
    localStorage.setItem(
      'moogle-wishlist:moogle-2026-astronomy-2',
      JSON.stringify({ uolon_horn: { state: 'wished', qty: 1, qtyPurchased: 0 } }),
    ),
  );
  await page.reload();
  await expect(page.locator('#banner-event-name')).toHaveText('The Second Hunt for Astronomy');
  const status = page.locator('#w-token-status');
  await expect(page.locator('#moogle-funded')).toHaveText('0%');
  await expect(page.locator('#moogle-funding-detail')).toContainText('100 more needed');
  await expect(status).toBeVisible();
  await expect(status).toContainText('0/10');
  await expect(status).toContainText('still earnable');
});

test('Collect lookup without an ID does no network and returns null', async ({ page }) => {
  // The list API ignores search=, so name lookups silently returned wrong
  // items. fetchCollectItem must only resolve by numeric collectId.
  const result = await page.evaluate(async () => {
    (window as any).fetch = () => {
      throw new Error('fetchCollectItem must not hit the network without a collectId');
    };
    return await (window as any).fetchCollectItem('mount', 'Uolon');
  });
  expect(result).toBeNull();
});

test('marking Uolon Horn bought with no tokens warns', async ({ page }) => {
  await page.evaluate(() => {
    localStorage.setItem(
      'moogle-wishlist:moogle-2026-astronomy-2',
      JSON.stringify({ uolon_horn: { state: 'wished', qty: 1, qtyPurchased: 0 } }),
    );
  });
  await page.reload();
  await expect(page.locator('#banner-event-name')).toHaveText('The Second Hunt for Astronomy');
  await page.evaluate(() => (window as any).markPurchased('uolon_horn'));
  await expect(page.locator('#toast')).toContainText('tokens earned');
});
