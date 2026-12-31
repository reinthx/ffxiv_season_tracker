const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { chromium, expect } = require('@playwright/test');

const site = 'https://ffxiv.reinth.win';
const deployedCommit = '1d5a041b5375c487de4c275367d87d8c2ce94902';
const event = 'moogle-2026-astronomy-2';
const character = '999999999919';
const api = `/api/moogle/${event}`;
const account = process.env.CLOUDFLARE_ACCOUNT_ID;
const adminToken = process.env.CLOUDFLARE_API_TOKEN;
delete process.env.CLOUDFLARE_ACCOUNT_ID;
delete process.env.CLOUDFLARE_API_TOKEN;
assert.match(account || '', /^[a-f0-9]{32}$/i);
assert.ok(adminToken, 'Missing D1 credentials');

const fixtureId = 'moogle-smoke-' + randomUUID();
const sessionToken = randomUUID();
const dbUrl = `https://api.cloudflare.com/client/v4/accounts/${account}/d1/database/19f10690-b59c-4580-8fa8-c4008eb95be4/query`;
const tokenExpiry = Math.floor(Date.now() / 1000) + 600;

async function query(sql, params = []) {
  const response = await fetch(dbUrl, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
    headers: { Authorization: 'Bearer ' + adminToken, 'Content-Type': 'application/json' },
    body: JSON.stringify({ sql, params: params.map(String) }),
  });
  assert.match(response.headers.get('content-type') || '', /application\/json/,
    `D1 returned an unexpected response (HTTP ${response.status})`);
  const result = await response.json();
  assert.ok(response.ok && result.success && result.result.every(part => part.success),
    `D1 fixture query failed (HTTP ${response.status})`);
  return result.result[0].results;
}

async function getNewPage(browser) {
  const context = await browser.newContext({ baseURL: site });
  await context.addCookies([{ name: '__session', value: sessionToken, url: site, httpOnly: true, secure: true }]);
  const page = await context.newPage();
  await page.clock.setFixedTime(new Date('2026-12-06T20:00:00.000Z'));
  return page;
}

async function readSave(page, revision, tomes) {
  const response = await page.request.get(`${api}?character=${character}`);
  assert.equal(response.status(), 200);
  const save = await response.json();
  assert.equal(save.revision, revision);
  assert.equal(save.tomesCurrent, tomes);
}

async function editTomes(page, value) {
  await page.getByRole('button', { name: 'Farming', exact: true }).click();
  const input = page.locator('#inp-tomes');
  await input.fill(String(value));
  await input.press('Enter');
}

function status(page) {
  return page.locator('#moogle-cloud-status');
}

async function readOutcome() {
  let browser;
  let fixtureStarted = false;
  try {
    browser = await chromium.launch();
    const publicPage = await browser.newPage();
    const versionResponse = await publicPage.goto(site + '/data/version.json', { waitUntil: 'domcontentloaded' });
    assert.equal(versionResponse.status(), 200, 'Production version request');
    assert.match(versionResponse.headers()['content-type'] || '', /application\/json/, 'Production version is JSON');
    assert.equal((await versionResponse.json()).commit, deployedCommit, 'Expected the Moogle release in production');
    await publicPage.close();
    console.log('Production browser reached the expected build');

    fixtureStarted = true;
    const [user] = await query('INSERT INTO users(discord_id, username) VALUES (?, ?) RETURNING id',
      [fixtureId, 'Moogle Smoke Test']);
    await query('INSERT INTO sessions(token,user_id,discord_id,username,expires_at) VALUES (?, ?, ?, ?, ?)',
      [sessionToken, user.id, fixtureId, 'Moogle Smoke Test', tokenExpiry]);
    await query('INSERT INTO tracker_saves(user_id,lodestone_id,character_name,character_world,data) VALUES (?, ?, ?, ?, ?)',
      [user.id, character, 'Moogle Smoke Test', 'Alpha', 'l=1&x=0&g=25']);
    const [schemaCheck] = await query(
      'INSERT INTO moogle_progress(user_id,lodestone_id,event_key,tomes_current) VALUES (?, ?, ?, ?) RETURNING revision',
      [user.id, character, event, 7]);
    assert.equal(schemaCheck.revision, 1, 'D1 migration 0008 supplies revision 1');

    const first = await getNewPage(browser);
    await first.goto('/moogle/');
    await expect(status(first)).toHaveText('Cloud save is up to date.');
    await expect(first.locator('#inp-tomes')).toHaveValue('7');
    await readSave(first, 1, 7);
    console.log('Production save and migrated revision loaded');

    const bodies = [];
    let firstAcknowledgement;
    await first.route('**' + api + '*', async route => {
      if (route.request().method() !== 'PUT') return route.continue();
      bodies.push(route.request().postData());
      if (bodies.length !== 1) return route.continue();
      const saved = await route.fetch({ maxRedirects: 0 });
      firstAcknowledgement = [saved.status(), saved.headers()['x-moogle-revision']];
      await route.fulfill({ status: 503, headers: { 'Retry-After': '1' } });
    });
    await editTomes(first, 12);
    await expect(status(first)).toContainText('Retrying');
    await expect(status(first)).toHaveText('Cloud save is up to date.');
    assert.deepEqual(firstAcknowledgement, [204, '2'], 'The first request must commit before losing its response');
    assert.equal(bodies.length, 2);
    assert.equal(bodies[0], bodies[1], 'The retry must send the exact original body');
    await readSave(first, 2, 12);
    await first.unroute('**' + api + '*');
    console.log('A lost acknowledgement retried the exact write and kept D1 at the same revision');

    const second = await getNewPage(browser);
    await second.goto('/moogle/');
    await expect(status(second)).toHaveText('Cloud save is up to date.');
    await expect(second.locator('#inp-tomes')).toHaveValue('12');

    await editTomes(first, 19);
    await expect(status(first)).toHaveText('Cloud save is up to date.');
    await readSave(first, 3, 19);
    await editTomes(second, 27);
    await expect(status(second)).toContainText('changed elsewhere');
    await second.reload();
    await expect(status(second)).toContainText('changed elsewhere');
    await expect(second.locator('#inp-tomes')).toHaveValue('27');
    await readSave(second, 3, 19);
    second.once('dialog', dialog => dialog.accept());
    await second.getByRole('button', { name: 'Use cloud save' }).click();
    await expect(status(second)).toHaveText('Cloud save is up to date.');
    await expect(second.locator('#inp-tomes')).toHaveValue('19');
    console.log('A real stale write conflicted, survived reload, and loaded the cloud copy on request');

    await editTomes(first, 31);
    await expect(status(first)).toHaveText('Cloud save is up to date.');
    await readSave(first, 4, 31);
    await editTomes(second, 25);
    await expect(status(second)).toContainText('changed elsewhere');
    second.once('dialog', dialog => dialog.accept());
    await second.getByRole('button', { name: 'Replace cloud save' }).click();
    await expect(status(second)).toHaveText('Cloud save is up to date.');
    await readSave(second, 5, 25);
    console.log('Replacing the cloud copy explicitly stored the draft at the next revision');
  } finally {
    try {
      if (browser) await browser.close();
    } finally {
      if (fixtureStarted) {
        await query('DELETE FROM users WHERE discord_id = ?', [fixtureId]);
        const [session] = await query('SELECT count(*) AS total FROM sessions WHERE discord_id = ?', [fixtureId]);
        assert.equal(session.total, 0, 'The temporary session must be removed');
        console.log('Removed the isolated production account and its data');
      }
    }
  }
}

readOutcome().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
