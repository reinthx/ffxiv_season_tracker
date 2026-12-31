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
      data:'l=1&x=0&g=24',plugin:{pvp:{series:mode === 'old series' ? 11 : 12,level:16,xp:2000,claimed:16,
        matches:[[Date.parse('2026-12-06T15:00Z')/1000,2,3,2500],[Date.parse('2026-12-06T14:59Z')/1000,2,4,2200]]}} };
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
      await expect(page.locator('#xp-activity')).toBeHidden();
      await expect(refresh).toBeHidden();
      await expect(level).toHaveValue('9');
    } else {
      await expect(refresh).toBeVisible();
      if (mode === 'empty') {
        await expect(level).toHaveValue('16');
        await expect(page.locator('#inp-xp')).toHaveValue('2000');
        await expect(page.locator('#inp-goal')).toHaveValue('24');
        await expect(page.locator('#xp-active')).toHaveText('2 active days');
        await expect(page.locator('#xp-summary')).toHaveText('+4,700 XP');
        await page.locator('#xp-calendar button').last().click();
        await expect(page.locator('#xp-log')).toContainText('Frontline · 1st');
        await expect(page.locator('#xp-log')).not.toContainText('2nd');
        await page.locator('#xp-all').click();
        const settings = page.getByRole('button',{name:/Progress settings.*Managed by plugin/i});
        await expect(settings).toHaveAttribute('aria-expanded','false');
        await expect(level).toBeHidden();
        await settings.click();
        await expect(level).toBeVisible();
        player.plugin.pvp.xp = 2750;
        await refresh.click();
        await expect(page.locator('#inp-xp')).toHaveValue('2750');
        await expect(page.locator('#xp-summary')).toHaveText('+4,700 XP');
        await expect(settings).toHaveAttribute('aria-expanded','true');
        await settings.click();
        await expect(level).toBeHidden();
      } else {
        await expect(level).toBeVisible();
        await expect(page.locator('#settings-toggle')).toBeHidden();
        await expect(level).toHaveValue(mode === 'manual' ? '8' : '1');
        await expect(page.locator('#series-plugin-options button')).toHaveCount(mode === 'multiple' ? 2 : mode === 'manual' ? 1 : 0);
        if (mode === 'multiple') {
          await page.getByRole('button',{name:/Load plugin progress .*Other Player/}).click();
          await expect(level).toHaveValue('16');
          await expect(page).toHaveURL(/cl=456/);
          await expect(level).toBeHidden();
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
  const data = {...identity,pvp:{series:12,level:11,xp:345,claimed:8,matches:[[1796569200,2,4,2200]]},have:{tortured:3},moogle:{event:'a',tomes:5},resistance:{AST:4}};
  const sync = (body: object) => call('plugin/sync',body,token);
  db.exec(`INSERT INTO moogle_progress(user_id,lodestone_id,event_key,wishlist,minimog_challenges)
    VALUES (1,'','moogle-2026-astronomy-2','{"fallback":{"state":"wished"}}','{}'),
           (2,'456','moogle-2026-astronomy-2','{"other":{"state":"wished"}}','{}')`);
  const read = () => call('plugin/plan',query,token);
  expect(await (await read()).json()).toEqual({goal:23,event:query.event,wishlist:{},ignored:[],completed:[],hasMoogle:false});
  db.exec(`INSERT INTO moogle_progress(user_id,lodestone_id,event_key,wishlist,minimog_challenges)
    VALUES(1,'123','moogle-2026-astronomy-2','{"uolon_token":{"state":"wished","qty":4,"qtyPurchased":2},"ignored":{"state":"ignored"}}','{"m3":true,"m4":false}')`);
  expect((await call('plugin/plan',{...query,world:'Beta'},token)).status).toBe(401);
  expect((await sync({...data,moogle:{event:'a',tomes:12,tokens:-1}})).status).toBe(400);
  expect((await sync({...data, name:'Other Player'})).status).toBe(401);
  expect((await sync({...data, have:{bad:1}})).status).toBe(400);
  for (const resistance of [{VPR:1},{AST:0},{AST:7},{AST:'4'},[5]])
    expect((await sync({...data,resistance})).status).toBe(400);
  expect((await sync({...data,shareArtifacts:'false'})).status).toBe(400);
  expect((await call('plugin/sync',{...data,pvp:{...data.pvp,matches:[[1,99,3,100]]}},token,'0')).status).toBe(400);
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
    wishlist:{uolon_token:{qty:4,bought:2}},ignored:['ignored'],completed:['m3'],hasMoogle:true});
  expect(await (await sync(data)).json()).toEqual({changed:false});
  const next = {...identity,resistance:{AST:2,PLD:6},moogle:{event:'moogle-2026-astronomy-2',tomes:0,tokens:3,owned:['dodo_horn'],signals:['m3'],
    weekly:{week:1,duty:'hullbreaker'},book:{first_w6_1:'claimed',m3:'complete'}}};
  const logout = (body: object) => call('plugin/logout',body,token);
  expect((await logout({...next,world:'Beta'})).status).toBe(401);
  expect((await logout({...next,moogle:{event:'a',tomes:0,owned:['<bad>']}})).status).toBe(400);
  expect((await sync({...next,moogle:{...next.moogle,book:{m7:'claimed'}}})).status).toBe(400);
  for (const weekly of [{week:0,duty:'hullbreaker'},{week:7,duty:'hullbreaker'},{week:1,duty:'<bad>'}])
    expect((await sync({...next,moogle:{...next.moogle,weekly}})).status).toBe(400);
  expect((await sync({...next,moogle:{...next.moogle,book:null}})).status).toBe(400);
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
  expect(chars[0].plugin).toEqual({pvp:data.pvp,have:data.have,moogle:next.moogle,resistance:{AST:4,PLD:6}});
  const { resistance, ...legacy } = next;
  expect(await (await sync(legacy)).json()).toEqual({changed:false});
  db.exec('UPDATE plugin_links SET synced_at=synced_at-1800');
  expect((await sync(next)).headers.get('X-Sync-After')).toBe('0');
  const afterCooldown = writes();
  const stale = await call('plugin/sync',data,token,firstRevision);
  expect(stale.status).toBe(409);
  expect((await call('plugin/logout',data,token,firstRevision)).status).toBe(409);
  expect(writes()).toBe(afterCooldown);
  const revision = stale.headers.get('X-Snapshot-Revision')!;
  expect(revision).toBeTruthy();
  const optedOut = {...data,shareArtifacts:false,pvp:{...data.pvp,matches:undefined}};
  expect(await (await call('plugin/sync',optedOut,token,revision)).json()).toEqual({changed:true});
  const optedOutPlugin = (await (await call('characters')).json())[0].plugin;
  expect(optedOutPlugin.pvp.matches).toBeUndefined();
  expect(optedOutPlugin.resistance).toBeNull();
  expect(optedOutPlugin.have).toBeNull();
  await call('plugin/revoke',{id:'123'});
  expect((await read()).status).toBe(401);
  expect((await sync(data)).status).toBe(401);
  db.close();
});

test('sync settings are direct-only until this account opts in', async ({ page }) => {
  let user = '';
  const writes: string[] = [];
  await page.route('**/api/**', route => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    if (req.method() !== 'GET') writes.push(path);
    if (!user) return route.fulfill({status:401});
    if (path === '/api/me') return route.fulfill({json:{username:user,discordId:user}});
    if (path === '/api/characters') return route.fulfill({json:['1','2'].map(id => ({
      lodestoneId:id, characterName:'Test '+id, characterWorld:'Alpha',data:'l=5'
    }))});
    if (path === '/api/plugin/link') return route.fulfill({json:{code:'example-key'}});
    return route.fulfill({status:404});
  });
  await page.goto('/connect/');
  await expect(page.locator('#sign-in')).toBeVisible();
  await expect(page.locator('#pair-link')).toHaveCount(0);
  user = 'first';
  await page.reload();
  await page.check('#show-sync');
  await page.goto('/');
  await page.locator('#pairing summary').click();
  await expect(page.locator('.connection-shortcut')).toHaveAttribute('href','/connect/');
  await page.selectOption('#character','2');
  await expect(page.locator('#pair-character')).toHaveValue('2');
  await page.click('#pair-link');
  await expect(page.locator('#pair-status')).toHaveText('example-key');
  await page.selectOption('#character','1');
  await expect(page.locator('#pair-status')).toBeEmpty();
  await page.goto('/series/');
  await expect(page.locator('.connection-shortcut')).toHaveCount(1);
  await page.goto('/moogle/');
  await expect(page.locator('.connection-shortcut')).toHaveCount(1);
  user = 'second';
  await page.goto('/');
  await expect(page.locator('#welcome')).toHaveText('Test 1');
  await expect(page.locator('.connection-shortcut')).toHaveCount(0);
  user = 'first';
  await page.goto('/connect/');
  await page.uncheck('#show-sync');
  await page.goto('/');
  await expect(page.locator('#welcome')).toHaveText('Test 1');
  await expect(page.locator('#pairing')).toBeHidden();
  expect(writes.filter(path => path.startsWith('/api/plugin/'))).toEqual(['/api/plugin/link']);
});

test('all trackers consume a linked snapshot without a manual save', async ({page}) => {
  await pinTestDate(page);
  const char = { lodestoneId:'123', characterName:'Test Player', characterWorld:'Alpha',
    updatedAt:'2026-12-01',data:'l=1&x=0&g=23&cl=123&cn=Test+Player&cw=Alpha',
    plugin:{pvp:{series:12,level:11,xp:345,claimed:8},moogle:{event:'moogle-2026-astronomy-2',tomes:17,tokens:2,
      signals:['m1'],owned:['dodo_horn'],weekly:{week:1,duty:'hullbreaker'},book:{first_w6_1:'claimed',w1_1:'claimed',u1:'complete'}},have:{tortured:3}} };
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
  await expect(page.locator('#welcome')).toHaveText('Test Player');
  await expect(page.locator('#pair-link')).toHaveCount(0);
  await page.goto('/connect/');
  await expect(page.locator('#show-sync')).not.toBeChecked();
  page.once('dialog',dialog => dialog.accept());
  await page.locator('#pair-link').click();
  await expect(page.locator('#pair-status')).toHaveText('sample-code');
  await page.goto('/series/');
  await expect(page.locator('#inp-level')).toHaveValue('11');
  await page.locator('#settings-toggle').click();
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
  await expect(page.getByText('Hullbreaker Isle',{exact:true}).filter({visible:true})).toHaveCount(1);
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
  await page.locator('#tab-btn-farm').click();
  await expect(page.locator('#manual-balance')).toBeHidden();
  await expect(page.locator('#session-tomes')).toHaveText('4');
  await expect(page.locator('#route-output')).toContainText('83 tomes to farm');
  await page.locator('[data-duty="hullbreaker"] [data-action="add"]').click();
  await expect(page.locator('#session-tomes')).toHaveText('8');
  await expect(page.locator('#route-output')).toContainText('83 tomes to farm');
  char.plugin.moogle.tomes = 52;
  await page.evaluate(() => {
    const now = Date.now();
    Date.now = () => now + 901000;
    window.dispatchEvent(new Event('focus'));
  });
  await expect(page.locator('#route-output')).toContainText('48 tomes to farm');
  await expect(page.locator('#w-tomes-current')).toHaveText('52');
  await expect(page.locator('#w-tomes-remaining')).toHaveText('48');
  await page.goto('/artifacts/');
  await expect.poll(() => page.evaluate(() => (window as any).artMaterialCount('shadowbringers-resistance', 'tortured'))).toBe(3);
});


test('Resistance snapshots refresh for the linked character without changing manual progress', async ({page}) => {
  const expansion = 'shadowbringers-resistance';
  let snapshot: {resistance: Record<string, number>; have: Record<string, number>} | null =
    {resistance:{AST:5}, have:{tortured:3}};
  const writes: string[] = [];
  await page.route('**/api/**', route => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() !== 'GET') writes.push(request.method());
    if (url.pathname === '/api/me') return route.fulfill({json:{username:'Tester'}});
    if (url.pathname === '/api/characters') return route.fulfill({json:[
      {lodestoneId:'123', characterName:'Test Player', characterWorld:'Alpha', plugin:snapshot},
      {lodestoneId:'456', characterName:'Other Player', characterWorld:'Alpha', plugin:{resistance:{PLD:6}}},
    ]});
    if (url.pathname === '/api/artifacts/' + expansion) return route.fulfill({json:{
      trackedJobs:'["AST","PLD"]', steps:'{"AST:1":"done"}', have:'{"tortured":8}',
    }});
    return route.fulfill({status:404});
  });
  await page.addInitScript(() => {
    localStorage.setItem('artifact-character', JSON.stringify({name:'Test Player',world:'Alpha',lodestoneId:'123'}));
  });
  await page.goto('/artifacts/expansion.html?exp=' + expansion);
  const progress = () => page.evaluate(key => {
    const {artStepState, artMaterialCount} = window as any;
    return {
      manual:artStepState(key,'AST',1),
      weapon:artStepState(key,'AST',5),
      other:artStepState(key,'PLD',6),
      prerequisite:artStepState(key,'*','ot1'),
      have:artMaterialCount(key,'tortured'),
    };
  }, expansion);
  await expect.poll(progress).toEqual({
    manual:'done', weapon:'plugin-owned', other:'tracked', prerequisite:'plugin-owned', have:3,
  });
  snapshot = null;
  await page.evaluate(() => {
    const now = Date.now();
    Date.now = () => now + 901000;
    window.dispatchEvent(new Event('focus'));
  });
  await expect.poll(progress).toEqual({
    manual:'done', weapon:'tracked', other:'tracked', prerequisite:'tracked', have:8,
  });
  expect(writes).toEqual([]);
});

test('Resistance sync advances Resume for tracked jobs on the linked character', async ({page}) => {
  await page.setViewportSize({width:390,height:844});
  let resistance: Record<string,number> | null = {AST:5,PLD:3};
  const writes: string[] = [];
  await page.route('**/api/**',route => {
    const req = route.request();
    const url = new URL(req.url());
    if (req.method() !== 'GET') writes.push(req.method());
    if (url.pathname === '/api/me') return route.fulfill({json:{username:'Tester'}});
    if (url.pathname === '/api/characters') return route.fulfill({json:[
      {lodestoneId:'123',characterName:'Test Player',characterWorld:'Alpha',plugin:{resistance}},
      {lodestoneId:'456',characterName:'Other Player',characterWorld:'Alpha',plugin:{resistance:{PLD:6}}},
    ]});
    if (url.pathname === '/api/artifacts/shadowbringers-resistance') {
      const id = url.searchParams.get('character');
      return route.fulfill({json:{lodestoneId:id,trackedJobs:'["AST","MNK"]',steps:'{}'}});
    }
    return route.fulfill({status:404});
  });
  await page.addInitScript(() => {
    localStorage.setItem('artifact-character',JSON.stringify({name:'Test Player',world:'Alpha',lodestoneId:'123'}));
  });
  const path = '/artifacts/expansion.html?exp=shadowbringers-resistance';
  await page.goto(path);
  const resume = page.locator('#art-resume');
  await resume.locator('summary').click();
  await expect(resume.locator('select option')).toHaveText(['AST']);
  await expect(resume.locator('output')).toHaveText("Step 5 · Augmented Law's Order Astrometer · Detected by Aetherlog");
  const check = () => page.evaluate(() => {
    const state = (window as any).artStepState;
    return ['ot1','ot2a','ot2b','ot2c'].map(step => state('shadowbringers-resistance','*',step));
  });
  expect(await check()).toEqual(['plugin-owned','tracked','tracked','tracked']);
  await resume.getByRole('button', {name:/resume|next quest/i}).click();
  await expect(page.getByRole('region',{name:'Next action'})).toContainText('A New Playing Field');
  resistance = {AST:6,PLD:3};
  await page.evaluate(() => {
    const now = Date.now();
    Date.now = () => now + 901000;
    window.dispatchEvent(new Event('focus'));
  });
  await expect.poll(check).toEqual(Array(4).fill('plugin-owned'));
  await expect(page.locator('#art-resume-complete')).toBeVisible();
  await resume.locator('summary').click();
  await expect(resume.locator('select option')).toHaveText(['AST']);
  const saved = await page.evaluate(() =>
    JSON.parse(localStorage.getItem('artifact:shadowbringers-resistance:123') || '{}'));
  expect(saved.jobs).toEqual({AST:true,MNK:true});
  expect(saved.steps).toEqual({});
  await page.evaluate(() => (window as any).artUseCloudChar('456'));
  await resume.locator('summary').click();
  await expect(resume.locator('#art-resume-empty')).toBeVisible();
  resistance = null;
  await page.goto(path);
  await resume.locator('summary').click();
  await expect(resume.locator('#art-resume-empty')).toBeVisible();
  expect(writes).toEqual([]);
});
