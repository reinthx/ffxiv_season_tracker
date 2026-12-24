import { test, expect } from '@playwright/test';
import { DatabaseSync } from 'node:sqlite';
import { readdirSync, readFileSync } from 'node:fs';
import { handleApi } from '../../worker/src/api';
import worker from '../../worker/src/index';
import { pinTestDate } from './helpers';

for (const mode of ['empty','manual','shared','multiple','old series']) {
  test(`Series plugin selection with ${mode} progress`, async ({page}) => {
    await pinTestDate(page);
    const player = { lodestoneId:'123',characterName:'Test Player',characterWorld:'Alpha',
      data:'l=1&x=0&g=24',plugin:{pvp:{series:mode === 'old series' ? 11 : 12,level:16,xp:2000,claimed:16}} };
    const rows = mode === 'multiple' ? [player,{...player,lodestoneId:'456',characterName:'Other Player'}] : [player];
    const writes: string[] = [];
    await page.route('**/api/**',route => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (request.method() !== 'GET') writes.push(path);
      if (path === '/api/me') return route.fulfill({json:{username:'Tester'}});
      if (path === '/api/characters') return route.fulfill({json:rows});
      return route.fulfill({status:404});
    });
    if (mode === 'manual') await page.addInitScript(() => localStorage.setItem('ffxiv-tracker','l=8&x=141&g=22'));
    await page.goto('/series/' + (mode === 'shared' ? '#l=9&x=77&g=25&cl=123&sh=1' : ''));
    await expect(page.locator('#banner-series-name')).toHaveText('Series 12');
    const level = page.locator('#inp-level');
    const refresh = page.locator('#refresh-plugin');
    if (mode === 'shared') {
      await expect(page.locator('#share-view-banner')).toBeVisible();
      await expect(refresh).toBeHidden();
      await expect(level).toHaveValue('9');
    } else {
      await expect(refresh).toBeVisible();
      if (mode === 'empty') {
        await expect(level).toHaveValue('16');
        await expect(page.locator('#inp-xp')).toHaveValue('2000');
        await expect(page.locator('#inp-goal')).toHaveValue('24');
        player.plugin.pvp.xp = 2750;
        await refresh.click();
        await expect(page.locator('#inp-xp')).toHaveValue('2750');
      } else {
        await expect(level).toHaveValue(mode === 'manual' ? '8' : '1');
        await expect(page.locator('#series-plugin-options button')).toHaveCount(mode === 'multiple' ? 2 : mode === 'manual' ? 1 : 0);
        if (mode === 'multiple') {
          await page.getByRole('button',{name:/Load plugin progress .*Other Player/}).click();
          await expect(level).toHaveValue('16');
          await expect(page).toHaveURL(/cl=456/);
        }
      }
    }
    expect(writes).toEqual([]);
  });
}

test('production routes exclude the local sign-in and reject cross-origin links', async () => {
  const origin = 'https://ffxiv.reinth.win';
  const env = { ASSETS:{ fetch: () => new Response(null,{status:404}) } } as any;
  const call = (path:string,init?:RequestInit) => worker.fetch(new Request(origin+path,init),env);
  expect((await call('/test-character')).status).toBe(404);
  expect((await call('/api/plugin/sync')).status).toBe(405);
  for (const action of ['link','revoke']) {
    const response = await call('/api/plugin/'+action,{method:'POST',body:'{"id":"123"}',
      headers:{Origin:'http://127.0.0.1:8787',Cookie:'__session=test'}});
    expect(response.status).toBe(401);
  }
});

test('pair once, isolate characters, suppress writes, preserve missing sources, revoke', async () => {
  const db = new DatabaseSync(':memory:');
  for (const file of readdirSync('worker/migrations').sort().filter(file => file < '0007'))
    db.exec(readFileSync('worker/migrations/' + file,'utf8'));
  db.exec(`INSERT INTO users(id,discord_id,username) VALUES (1,'d','Tester'),(2,'e','Other');
    INSERT INTO sessions VALUES ('test',1,'d','Tester',NULL,9999999999);
    INSERT INTO tracker_saves(user_id,lodestone_id,character_name,character_world,data)
      VALUES (1,'123','Test Player','Alpha','g=23'), (2,'456','Other Player','Beta','g=24')`);
  // Exercise the live upgrade path with existing saves and an active login.
  for (const file of readdirSync('worker/migrations').sort().filter(file => file >= '0007'))
    db.exec(readFileSync('worker/migrations/' + file,'utf8'));
  const env = { DB: { prepare(sql: string) {
    const query = db.prepare(sql);
    return { bind: (...args: any[]) => ({
      first: () => query.get(...args),
      all: () => ({results: query.all(...args)}),
      run: () => ({meta: query.run(...args)}),
    }) };
  } } } as any;
  const call = (action: string, body?: object, token?: string, base?:string) => handleApi(new Request(
    'https://test.local/api/' + action, {
      method: body ? 'POST' : 'GET', body: JSON.stringify(body),
      headers: token ? {Authorization:'Bearer ' + token,...(base ? {'X-Base-Revision':base} : {})} :
        {Cookie:'__session=test', Origin:'https://test.local'},
    }),env);
  const identity = { name:'Test Player',world:'Alpha' };
  expect((await call('plugin/link',{id:'456'})).status).toBe(400);
  const link = await call('plugin/link',{id:'123'});
  expect(link.headers.get('Cache-Control')).toContain('no-store');
  const { code } = await link.json();
  const query = {...identity,event:'moogle-2026-astronomy-2'};
  expect((await call('plugin/plan',query,code)).status).toBe(401);
  expect((await call('plugin/pair',{...identity,world:'Beta'},code)).status).toBe(401);
  const { token } = await (await call('plugin/pair',identity,code)).json();
  expect(token).toBeTruthy();
  expect((await call('plugin/pair',identity,code)).status).toBe(401);
  const data = {...identity,pvp:{series:12,level:11,xp:345,claimed:8},have:{tortured:3},moogle:{event:'a',tomes:5}};
  const sync = (body: object) => call('plugin/sync',body,token);
  db.exec(`INSERT INTO moogle_progress(user_id,lodestone_id,event_key,wishlist,minimog_challenges)
    VALUES (1,'','moogle-2026-astronomy-2','{"fallback":{"state":"wished"}}','{}'),
           (2,'456','moogle-2026-astronomy-2','{"other":{"state":"wished"}}','{}')`);
  const read = () => call('plugin/plan',query,token);
  expect(await (await read()).json()).toEqual({goal:23,event:query.event,wishlist:{},completed:[],hasMoogle:false});
  db.exec(`INSERT INTO moogle_progress(user_id,lodestone_id,event_key,wishlist,minimog_challenges)
    VALUES(1,'123','moogle-2026-astronomy-2','{"uolon_token":{"state":"wished","qty":4,"qtyPurchased":2},"ignored":{"state":"ignored"}}','{"m3":true,"m4":false}')`);
  expect((await call('plugin/plan',{...query,world:'Beta'},token)).status).toBe(401);
  expect((await sync({...data,moogle:{event:'a',tomes:12,tokens:-1}})).status).toBe(400);
  expect((await sync({...data, name:'Other Player'})).status).toBe(401);
  expect((await sync({...data, have:{bad:1}})).status).toBe(400);
  const firstUpload = await call('plugin/sync',data,token,'0');
  expect(await firstUpload.json()).toEqual({changed:true});
  const firstRevision = firstUpload.headers.get('X-Snapshot-Revision')!;
  expect(firstRevision).toMatch(/^[1-9]\d+$/);
  const writes = () => db.prepare('SELECT total_changes() AS n').get()!.n;
  const before = writes();
  const retry = await call('plugin/sync',data,token,'0');
  expect(await retry.json()).toEqual({changed:false});
  expect(retry.headers.get('X-Snapshot-Revision')).toBe(firstRevision);
  expect(await (await read()).json()).toEqual({goal:23,event:query.event,
    wishlist:{uolon_token:{qty:4,bought:2}},completed:['m3'],hasMoogle:true});
  expect(await (await sync(data)).json()).toEqual({changed:false});
  const next = {...identity,moogle:{event:'moogle-2026-astronomy-2',tomes:0,tokens:3,owned:['dodo_horn'],signals:['m3'],
    book:{first_w6_1:'claimed',m3:'complete'}}};
  const logout = (body: object) => call('plugin/logout',body,token);
  expect((await logout({...next,world:'Beta'})).status).toBe(401);
  expect((await logout({...next,moogle:{event:'a',tomes:0,owned:['<bad>']}})).status).toBe(400);
  expect((await sync({...next,moogle:{...next.moogle,book:{m7:'claimed'}}})).status).toBe(400);
  expect((await logout(next)).status).toBe(429);
  expect((await sync(next)).status).toBe(429);
  expect(writes()).toBe(before);
  db.exec('UPDATE plugin_links SET synced_at=synced_at-901');
  const throttled = await sync(next);
  expect(throttled.status).toBe(429);
  expect(Number(throttled.headers.get('Retry-After'))).toBeGreaterThan(890);
  expect((await logout(next)).status).toBe(200);
  expect((await logout(data)).status).toBe(429);
  expect((await sync(data)).status).toBe(429);
  expect(await (await logout(next)).json()).toEqual({changed:false});
  expect(await (await sync({...next,moogle:{...next.moogle,book:{}}})).json()).toEqual({changed:false});
  expect(writes()).toBe(Number(before)+2);
  const chars = await (await call('characters')).json();
  expect(chars).toHaveLength(1);
  expect(chars[0].data).toBe('g=23');
  expect(chars[0].plugin).toEqual({pvp:data.pvp,have:data.have,moogle:next.moogle});
  db.exec('UPDATE plugin_links SET synced_at=synced_at-1800');
  expect((await sync(next)).headers.get('X-Sync-After')).toBe('0');
  const afterCooldown = writes();
  const stale = await call('plugin/sync',data,token,firstRevision);
  expect(stale.status).toBe(409);
  expect((await call('plugin/logout',data,token,firstRevision)).status).toBe(409);
  expect(writes()).toBe(afterCooldown);
  const revision = stale.headers.get('X-Snapshot-Revision')!;
  expect(revision).toBeTruthy();
  expect(await (await call('plugin/sync',data,token,revision)).json()).toEqual({changed:true});
  await call('plugin/revoke',{id:'123'});
  expect((await read()).status).toBe(401);
  expect((await sync(data)).status).toBe(401);
  db.close();
});

test('all trackers consume a linked snapshot without a manual save', async ({page}) => {
  await pinTestDate(page);
  const char = { lodestoneId:'123', characterName:'Test Player', characterWorld:'Alpha',
    updatedAt:'2026-12-01',data:'l=1&x=0&g=23&cl=123&cn=Test+Player&cw=Alpha',
    plugin:{pvp:{series:12,level:11,xp:345,claimed:8},moogle:{event:'moogle-2026-astronomy-2',tomes:17,tokens:2,
      signals:['m1'],owned:['dodo_horn'],book:{first_w6_1:'claimed',w1_1:'claimed',u1:'complete'}},have:{tortured:3}} };
  await page.route('**/api/**', route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/me') return route.fulfill({json:{username:'Tester'}});
    if (url.pathname === '/api/characters') return route.fulfill({json:[char]});
    if (url.pathname === '/api/plugin/link') return route.fulfill({json:{code:'sample-code'}});
    return route.fulfill({status:404});
  });
  await page.addInitScript(data => {
    localStorage.setItem('ffxiv-tracker',data);
    localStorage.setItem('artifact-character',JSON.stringify({name:'Test Player',world:'Alpha',lodestoneId:'123'}));
  },char.data);
  await page.goto('/');
  await page.locator('#pairing summary').click();
  await page.locator('#pair-link').click();
  await expect(page.locator('#pair-status')).toHaveText('sample-code');
  await page.goto('/series/');
  await expect(page.locator('#inp-level')).toHaveValue('11');
  await expect(page.locator('#inp-xp')).toHaveValue('345');
  await expect(page.locator('#inp-goal')).toHaveValue('23');
  await expect(page.locator('#series-plugin-status')).toContainText('claimed through level 8');
  await expect(page.locator('#inp-level')).not.toBeEditable();
  await expect(page.locator('#inp-goal')).toBeEditable();
  await expect(page.locator('#milestone-counter-wrap')).toContainText('1 ready to claim');
  await expect(page.locator('#rewards-grid .reward-card').nth(4)).toContainText('Claimed');
  await expect(page.locator('#rewards-grid .reward-card').nth(9)).toContainText('Ready to claim');
  await page.goto('/moogle/');
  await expect(page.locator('#inp-tomes')).toHaveValue('17');
  await expect(page.getByText('Unlocked in game',{exact:true})).toHaveCount(1);
  await expect(page.getByText('Matching payout detected.',{exact:false})).toHaveCount(1);
  await expect(page.getByText('Mogpendium · Claimed',{exact:true})).toHaveCount(1);
  await expect(page.getByText('Mogpendium · Complete, unclaimed',{exact:true})).toHaveCount(1);
  await page.locator('#tab-btn-challenges').click();
  await page.locator('#book-history summary').click();
  await expect(page.locator('#book-history')).toContainText('Weekly · Week 6 — Claimed');
  await page.locator('#tab-btn-wishlist').click();
  await page.evaluate(() => {
    (window as any).toggleChallenge('m1');
    (window as any).addRunTomes('hullbreaker');
    (window as any).toggleWishlist('uolon_horn');
  });
  await expect(page.locator('#w-tomes-current')).toHaveText('17');
  await expect(page.locator('#w-tomes-remaining')).toHaveText('83');
  await expect(page.locator('#w-token-status')).toContainText('2 / 10 required');
  char.plugin.moogle.tomes = 52;
  await page.evaluate(() => {
    const now = Date.now();
    Date.now = () => now + 901000;
    window.dispatchEvent(new Event('focus'));
  });
  await expect(page.locator('#w-tomes-current')).toHaveText('52');
  await expect(page.locator('#w-tomes-remaining')).toHaveText('48');
  await page.goto('/artifacts/');
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('artifact:shadowbringers-resistance') || '{}').have?.tortured)).toBe(3);
});
