import { test, expect, type Page } from '@playwright/test';
import { DatabaseSync } from 'node:sqlite';
import { readdirSync, readFileSync } from 'node:fs';
import { handleApi } from '../../worker/src/api';
import { pinTestDate } from './helpers';

const event = 'moogle-2026-astronomy-2';
const body = {
  lodestone_id:'123', baseRevision:0, tomes_current:12, wishlist:'{}',
  weekly_objectives:'{}', standard_objectives:'{}', minimog_challenges:'{}', ultimog_challenges:'{}'
};

test('Moogle revisions protect migrated saves and acknowledge an exact retry', async () => {
  const db = new DatabaseSync(':memory:');
  const files = readdirSync('worker/migrations').sort();
  for (const file of files.filter(file => file < '0008')) db.exec(readFileSync('worker/migrations/' + file,'utf8'));
  db.exec(`INSERT INTO users(id,discord_id,username) VALUES (1,'d','Tester');
    INSERT INTO sessions VALUES ('test',1,'d','Tester',NULL,9999999999);
    INSERT INTO moogle_progress(user_id,lodestone_id,event_key,tomes_current) VALUES
    (1,'123','${event}',7), (1,'','${event}',4);`);
  for (const file of files.filter(file => file >= '0008')) db.exec(readFileSync('worker/migrations/' + file,'utf8'));
  const env = { DB:{prepare(sql:string) {
    const statement = db.prepare(sql);
    return {bind: (...args:any[]) => ({first: () => statement.get(...args)})};
  }}} as any;
  const call = (character:string, payload?:object, account = 'd') => handleApi(new Request(
    'http://127.0.0.1/api/moogle/' + event + '?character=' + character,
    {method:payload ? 'PUT' : 'GET',
      headers:{Cookie:'__session=test','X-Moogle-Account':account},
      ...(payload ? {body:JSON.stringify(payload)} : {})}
  ), env);
  expect(await (await call('123')).json()).toMatchObject({revision:1,tomesCurrent:7});
  expect((await call('123',{...body,baseRevision:undefined})).status).toBe(428);
  expect((await call('123',{...body,baseRevision:1},'other')).status).toBe(403);
  const first = {...body,baseRevision:1};
  const writes = await Promise.all([call('123',first),call('123',{...first,tomes_current:19})]);
  expect(writes.map(response => response.status).sort()).toEqual([204,409]);
  const winningTomes = writes[0].ok ? 12 : 19;
  const duplicate = await call('123',{...first,tomes_current:winningTomes});
  expect(duplicate.status).toBe(204);
  expect(duplicate.headers.get('X-Moogle-Revision')).toBe('2');
  expect(await (await call('123')).json()).toMatchObject({revision:2,tomesCurrent:winningTomes});
  expect(await (await call('456')).json()).toMatchObject({lodestoneId:'',revision:1,tomesCurrent:4});
  expect((await call('456',{...body,lodestone_id:'456'})).status).toBe(204);
  expect(await (await call('456')).json()).toMatchObject({lodestoneId:'456',revision:1,tomesCurrent:12});
  expect(await (await call('789')).json()).toMatchObject({lodestoneId:'',revision:1,tomesCurrent:4});
  db.close();
});

async function signIn(page: Page) {
  await pinTestDate(page);
  await page.route('**/api/me', route => route.fulfill({json:{username:'Tester',discordId:'d'}}));
  await page.route('**/api/characters', route => route.fulfill({json:['123','456'].map(lodestoneId => ({
    lodestoneId, characterName:'Tester ' + lodestoneId, characterWorld:'Alpha', updatedAt:'2026-12-05'
  }))}));
}

async function editTomes(page: Page, value: string) {
  const input = page.locator('#inp-tomes');
  await input.fill(value);
  await input.press('Enter');
}

test('Moogle retries the same body and saves later edits after it is acknowledged', async ({page}) => {
  await signIn(page);
  const writes: Array<typeof body> = [];
  let release!: () => void;
  const firstWrite = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/moogle/' + event + '*', async route => {
    if (route.request().method() === 'GET') return route.fulfill({status:404});
    writes.push(route.request().postDataJSON());
    if (writes.length === 1) {
      await firstWrite;
      return route.fulfill({status:503,headers:{'Retry-After':'1'}});
    }
    return route.fulfill({status:204,headers:{'X-Moogle-Revision':String(writes.length-1)}});
  });
  await page.goto('/moogle/');
  const status = page.locator('#moogle-cloud-status');
  await expect(status).toContainText('Changes will save');
  await page.getByRole('button',{name:'Farming',exact:true}).click();
  await editTomes(page,'12');
  await expect(status).toHaveText('Saving to the cloud…');
  await editTomes(page,'19');
  release();
  await expect(status).toContainText('Retrying');
  await expect(status).toContainText('up to date');
  expect(writes.map(({baseRevision,tomes_current}) => [baseRevision,tomes_current])).toEqual([[0,12],[0,12],[1,19]]);
});

test('Moogle keeps the draft across character switches and reload until a conflict is resolved', async ({page}) => {
  await signIn(page);
  const writes: Array<typeof body> = [];
  let cloudRevision = 2;
  let cloudTomes = 23;
  await page.route('**/api/moogle/' + event + '*', route => {
    const request = route.request();
    if (request.method() === 'GET') {
      const character = new URL(request.url()).searchParams.get('character');
      return route.fulfill({json:{
        lodestoneId:character, revision:character === '456' || !writes.length ? 1 : cloudRevision,
        wishlist:'{}', tomesCurrent:character === '456' ? 5 : writes.length ? cloudTomes : 7
      }});
    }
    const update = request.postDataJSON();
    writes.push(update);
    if (update.baseRevision === cloudRevision) {
      cloudTomes = update.tomes_current;
      return route.fulfill({status:204,headers:{'X-Moogle-Revision':String(++cloudRevision)}});
    }
    return route.fulfill({status:409});
  });
  await page.goto('/moogle/');
  const status = page.locator('#moogle-cloud-status');
  await expect(status).toContainText('up to date');
  await page.evaluate(() => {
    const input = document.getElementById('inp-tomes') as HTMLInputElement;
    input.value = '12';
    (window as any).applyTomes();
    (window as any).applyCharacter('Tester 456','Alpha','456','');
  });
  await expect(page.locator('#inp-tomes')).toHaveValue('5');
  await expect.poll(() => writes.length).toBe(1);
  expect(writes[0]).toMatchObject({lodestone_id:'123',baseRevision:1,tomes_current:12});
  await page.evaluate(() => (window as any).applyCharacter('Tester 123','Alpha','123',''));
  await expect(status).toContainText('changed elsewhere');
  await page.reload();
  await expect(page.locator('#inp-tomes')).toHaveValue('12');
  await expect(status).toContainText('changed elsewhere');
  expect(writes).toHaveLength(1);
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button',{name:'Use cloud save'}).click();
  await expect(page.locator('#inp-tomes')).toHaveValue('23');
  await expect(status).toContainText('up to date');

  cloudRevision = 3;
  cloudTomes = 31;
  await page.getByRole('button',{name:'Farming',exact:true}).click();
  await editTomes(page,'27');
  await expect(status).toContainText('changed elsewhere');
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button',{name:'Replace cloud save'}).click();
  await expect(status).toContainText('up to date');
  expect(writes.at(-1)).toMatchObject({baseRevision:3,tomes_current:27});
});
