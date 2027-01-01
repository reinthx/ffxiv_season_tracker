const assert = require('node:assert/strict');
const { chromium, expect } = require('@playwright/test');

const site = 'https://ffxiv.reinth.win';
const deployedCommit = '1d5a041b5375c487de4c275367d87d8c2ce94902';
const event = 'moogle-2026-astronomy-2';
const character = '999999999919';
const api = `/api/moogle/${event}`;
async function getNewPage(browser, sessionToken) {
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

async function verifyMoogleLive({ sessionToken }) {
  assert.match(sessionToken, /^[a-f0-9-]{36}$/);
  let browser;
  try {
    browser = await chromium.launch({ channel: 'chrome' });
    const publicPage = await browser.newPage();
    const versionResponse = await publicPage.goto(site + '/data/version.json', { waitUntil: 'domcontentloaded' });
    assert.equal(versionResponse.status(), 200, 'Production version request');
    assert.match(versionResponse.headers()['content-type'] || '', /application\/json/, 'Production version is JSON');
    assert.equal((await versionResponse.json()).commit, deployedCommit, 'Expected the Moogle release in production');
    await publicPage.close();
    console.log('Production browser reached the expected build');

    const first = await getNewPage(browser, sessionToken);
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

    const second = await getNewPage(browser, sessionToken);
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
    if (browser) await browser.close();
  }
}

module.exports = { verifyMoogleLive };
