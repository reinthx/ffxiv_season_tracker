import { test, expect } from '@playwright/test';
import { pinTestDate } from './helpers';

test('tracker colors remain distinct across every theme on cards and navigation', async ({ page }) => {
  const palettes = new Map<string,string[]>();
  for (const [route,selector] of [['/','.journal h3'],['/series/','#site-nav [data-section]:not([data-section=home])']]) {
    await page.goto(route);
    const links = page.locator(selector);
    await expect(links).toHaveCount(3);
    for (const theme of ['','midnight','dawn','aether','arr','hw','sb','shb','ew','dt','evercold']) {
      const colors = await links.evaluateAll((nodes, value) => {
        document.documentElement.setAttribute('data-theme',value);
        return nodes.map(n => getComputedStyle(n).color);
      },theme);
      expect(new Set(colors).size).toBe(3);
      if (route === '/') {
        for (const previous of palettes.values()) {
          expect(colors.every((color,i) => color !== previous[i])).toBe(true);
        }
        palettes.set(theme,colors);
      } else {
        expect(colors).toEqual(palettes.get(theme));
      }
    }
  }
});

test('portrait stays local, survives reload, and is isolated by character and account', async ({ page }) => {
  let account = 'demo';
  const writes: string[] = [];
  await page.route('**/api/**', route => {
    if (route.request().method() !== 'GET') writes.push(route.request().url());
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/me') return route.fulfill({json:{username:'Player',discordId:account}});
    if (path === '/api/characters') return route.fulfill({json:['1','2'].map(id => ({
      lodestoneId:id,characterName:'Test '+id,characterWorld:'Alpha',lodestoneTitle:'The Wanderer',
      lodestoneClass:'Paladin',lodestoneClassLevel:100,portraitUrl:id === '1' ? '/missing.png' : '/aetherlog.svg',avatarUrl:'/aetherlog.png'
    }))});
    return route.fulfill({status:404});
  });
  await page.setViewportSize({width:360,height:740});
  await page.goto('/');
  const portrait = page.locator('#portrait');
  await expect(page.locator('#job')).toHaveText('Paladin · Lv. 100');
  await expect(portrait).toHaveAttribute('src','/aetherlog.png');
  await page.locator('#frame').click();
  await page.locator('#portrait-file').setInputFiles('docs/aetherlog.png');
  await expect(page.locator('#save-pose')).toBeEnabled();
  await page.locator('#pose-x').press('Home');
  await page.locator('#save-pose').click();
  await expect(portrait).toHaveAttribute('src',/^blob:/);
  await page.reload();
  await expect(portrait).toHaveAttribute('src',/^blob:/);
  await expect(portrait).toHaveCSS('object-position','0% 50%');
  await page.goto('/series/#cl=1&cn=Test+1&cw=Alpha&l=2&g=25&x=0');
  await expect(page.locator('#series-portrait img')).toHaveAttribute('src',/^blob:/);
  await page.locator('#btn-char-card').click();
  const preview = page.locator('#card-preview-img');
  await expect(preview).toBeVisible();
  await expect(preview).toHaveJSProperty('naturalWidth',2000);
  await expect(preview).toHaveJSProperty('naturalHeight',1080);
  const download = page.waitForEvent('download');
  await page.locator('#card-download-btn').click();
  expect((await download).suggestedFilename()).toBe('Aetherlog-Series-Test-1.png');
  await page.locator('#card-preview-overlay').getByRole('button',{name:/Close/}).click();
  await expect(preview).toBeHidden();
  await page.goto('/series/#cl=1&cn=Test+1&cw=Alpha&l=2&g=25&x=0&sh=1');
  await page.reload();
  await expect(page.locator('#share-view-banner')).toBeVisible();
  await expect(page.locator('#series-portrait img')).not.toHaveAttribute('src',/^blob:/);
  await page.goto('/');
  await page.selectOption('#character','2');
  await expect(portrait).toHaveAttribute('src','/aetherlog.svg');
  await expect(portrait).toHaveClass(/standing-crop/);
  account = 'other';
  await page.reload();
  await expect(page.locator('#frame')).toBeEnabled();
  await expect(portrait).toHaveAttribute('src','/aetherlog.png');
  account = 'demo';
  await page.reload();
  await page.locator('#frame').click();
  await page.locator('#restore').click();
  await expect(portrait).toHaveAttribute('src','/aetherlog.png');
  await page.reload();
  await expect(page.locator('#frame')).toBeEnabled();
  await expect(portrait).toHaveAttribute('src','/aetherlog.png');
  expect(writes).toEqual([]);
});

test('dashboard uses linked progress and scoped cloud saves without writing', async ({ page }) => {
  await pinTestDate(page);
  await page.setViewportSize({ width: 375, height: 812 });
  const writes: string[] = [];
  const character = { lodestoneId:'123', characterName:'Luna Maris', characterWorld:'Alpha',
    data:'l=2&g=25', syncedAt:Date.parse('2026-12-06T19:48:00Z')/1000,
    plugin:{resistance:{PLD:2},pvp:{series:12,level:16,xp:2000,matches:[[Date.parse('2026-12-06T15:00:00Z')/1000,2,3,2500]]},
      moogle:{event:'moogle-2026-astronomy-2',tomes:52,tokens:3,book:{w1_1:'claimed'}}} };
  await page.route('**/api/**', route => {
    const req = route.request();
    if (req.method() !== 'GET') writes.push(req.url());
    const url = new URL(req.url());
    if (url.pathname === '/api/me') return route.fulfill({json:{username:'Tester'}});
    if (url.pathname === '/api/characters') return route.fulfill({json:[character]});
    if (url.searchParams.get('character') !== '123') return route.fulfill({status:404});
    if (url.pathname.startsWith('/api/moogle/')) return route.fulfill({json:{
      lodestoneId:'123',tomesCurrent:1,wishlist:JSON.stringify({
        uolon_horn:{state:'wished'},uolon_token:{state:'ignored',qty:20}
      })}});
    return route.fulfill({json:{lodestoneId:'123',trackedJobs:'["PLD"]',steps:'{"PLD:1":"done"}'}});
  });
  await page.goto('/');
  await expect(page.locator('#welcome')).toHaveText('Luna Maris');
  await expect(page.locator('#sync-time')).toHaveAttribute('datetime','2026-12-06T19:48:00.000Z');
  await expect(page.locator('#frontline-activity')).toHaveText('Frontline played this reset');
  await expect(page.locator('#frontline-reset')).toHaveAttribute('datetime','2026-12-07T15:00:00.000Z');
  await expect(page.locator('#pvp-card')).toContainText('57,500 XP to goal');
  await expect(page.locator('#moogle-card')).toContainText('48 tomes short · Weekly complete');
  await expect(page.locator('#relic-card')).toContainText('PLD · The Will to Resist');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
  expect(writes).toEqual([]);
});

test('the dashboard excludes Frontline matches from the previous reset', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-08T02:00:00Z'));
  const character = {lodestoneId:'1', characterName:'Tester', plugin:{
    pvp:{series:12,level:1,xp:0,matches:[[Date.parse('2026-12-07T14:59:59Z')/1000,2,3,2500]]},
    moogle:{event:'moogle-2026-astronomy-2',tomes:52,weekly:{week:1,duty:'hullbreaker'}}
  }};
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/me') return route.fulfill({json:{username:'Tester'}});
    if (path === '/api/characters') return route.fulfill({json:[character]});
    return route.fulfill({status:404});
  });
  await page.goto('/');
  await expect(page.locator('#pvp-card')).toContainText('Level 1 / 25');
  await expect(page.locator('#frontline-activity')).toBeHidden();
});

test('switching characters discards late responses and account-wide fallback data', async ({ page }) => {
  await pinTestDate(page);
  let release!: () => void;
  const slow = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/me') return route.fulfill({json:{username:'Tester'}});
    if (url.pathname === '/api/characters') return route.fulfill({json:['1','2'].map(id => ({
      lodestoneId:id, characterName:'Player '+id, characterWorld:'Test', data:'l='+id
    }))});
    if (!url.pathname.startsWith('/api/moogle/')) return route.fulfill({status:404});
    const first = url.searchParams.get('character') === '1';
    if (first) await slow;
    return route.fulfill({json:{lodestoneId:first ? '1' : '',tomesCurrent:999}});
  });
  const start = page.waitForRequest(/moogle\/.*character=1/);
  await page.goto('/');
  await start;
  await page.selectOption('#character','2');
  await expect(page.locator('#moogle-card')).toContainText('Start a wishlist');
  const finish = page.waitForResponse(/moogle\/.*character=1/);
  release();
  await (await finish).finished();
  await expect(page.locator('#moogle-card')).toContainText('Start a wishlist');
  await expect(page.locator('#pvp-card')).toContainText('Level 2 / 25');
  await expect(page.locator('#pair-character')).toHaveCount(0);
  await expect(page.locator('.connection-shortcut')).toHaveCount(0);
});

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
