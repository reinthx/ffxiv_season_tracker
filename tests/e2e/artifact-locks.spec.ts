import { test, expect, Page } from '@playwright/test';

async function finishUnlocks(page: Page) {
  const boxes = page.locator('#art-prereq input[type=checkbox]');
  while (await boxes.count()) await boxes.first().tap();
}

test.use({ viewport:{width:360,height:800}, isMobile:true, hasTouch:true });

test('fresh Resistance weapon follows the full quest chain on mobile', async ({ page }) => {
  // Keep console assertions independent of the external font service.
  await page.route('https://fonts.googleapis.com/**', route =>
    route.fulfill({contentType:'text/css', body:''}));
  const errors: string[] = [];
  const bad: string[] = [];
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error' && !m.text().includes('401') && !m.text().includes('404')) errors.push(m.text()); });
  page.on('response', r => { if (r.status() >= 400) bad.push(`${r.status()} ${r.url()}`); });
  await page.addInitScript(() => {
    localStorage.setItem('artifact:shadowbringers-resistance', JSON.stringify({
      jobs: { AST: true }, have: {}, steps: {}, reqs: {},
    }));
  });
  await page.goto('/artifacts/expansion.html?exp=shadowbringers-resistance');

  const prereq = () => page.locator('#art-prereq');
  const step = (n: number | string) => page.locator(`#art-step-${n}`);

  const complete = (n: number | string) => step(n).locator('.art-mark-done').tap();
  const fits = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();

  await expect(prereq()).toContainText('The City of Lost Angels');
  await expect(page.locator('.art-unlockhero')).toContainText('Kugane · X:12.2, Y:12.3');
  await expect(step(1)).toHaveCount(0);
  await finishUnlocks(page);
  await expect(step(1)).toContainText('Fire in the Forge');
  await expect(step(1)).toContainText('Gangos · X:6.3, Y:5.0');
  await expect(step(1)).toContainText('supplies its own powder');
  await step(1).getByText('Show Gangos map', {exact:true}).tap();
  const map = step(1).getByRole('img',{name:'Gangos map', exact:true}).first();
  await expect(map).toBeVisible();
  await expect.poll(() => map.evaluate((img:HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  await fits();
  await complete(1);

  await expect(prereq()).toContainText('Where Eagles Nest');
  await expect(page.locator('.art-unlockhero')).toContainText('Stressed Soldier');
  await finishUnlocks(page);
  await expect(step(2)).toContainText('Farm 60 memories');
  await step(2).getByRole('button',{name:'Add one Tortured Memories'}).tap();
  await expect(step(2)).toContainText('Farm 59 memories');
  await fits();
  await complete(2);
  await expect(step(3)).toContainText('Farm 6 Bitter Memories');
  await complete(3);

  await expect(prereq()).toContainText('Resistance Rank 10');
  await expect(page.locator('.art-unlockhero')).toContainText('Bozjan Southern Front · X:14.5, Y:29.6');
  await expect(step(4)).toHaveCount(0);
  await finishUnlocks(page);
  await expect(step(4)).toContainText('Castrum Lacus Litore clear');
  await expect(step(4)).toContainText('Random drop');
  await complete(4);
  await expect(step('ot1')).toContainText('One-time per character · 36 items left');
  await expect(step('ot1')).toContainText('Allagan Node (X:5.9, Y:4.8)');
  await expect(step(5)).toHaveCount(0);
  await complete('ot1');
  await expect(step(5)).toContainText('Farm 15 Timeworn Artifact');
  await complete(5);

  await expect(prereq()).toContainText('Futures Rewritten');
  await expect(prereq()).toContainText('What Dreams Are Made Of complete');
  await finishUnlocks(page);
  await expect(page.locator('.art-parallel-note')).toContainText('complete them in any order');
  await expect(step('ot2a')).toHaveAttribute('data-status','open');
  await step('ot2c').locator('summary').first().tap();
  await step('ot2c').getByRole('button',{name:'Add one Bleak Memories of the Dying'}).tap();
  await expect(step('ot2c')).toHaveAttribute('open','');
  await complete('ot2c');
  await expect(step(6)).toHaveCount(0);
  await step('ot2b').locator('summary').first().tap();
  await complete('ot2b');
  await complete('ot2a');
  await expect(prereq()).toContainText('A Done Deal');
  await expect(step(6)).toHaveCount(0);
  await finishUnlocks(page);
  await expect(step(6)).toContainText('Farm 15 Raw Emotions');
  await fits();
  await complete(6);
  await expect(page.locator('#art-guide')).toBeEmpty();
  await expect(page.locator('#art-completed-guide')).toContainText('Completed quests');

  const authNoise = bad.some(u => u.includes('/api/me'));
  const realErrors = errors.filter(e => !(authNoise && /Failed to load resource.*status of (401|404)/.test(e)));
  expect(realErrors).toEqual([]);
});

test('repeat Resistance weapon skips shared quests and preserves the other job on mobile', async ({page}) => {
  await page.addInitScript(() => {
    localStorage.setItem('artifact:shadowbringers-resistance', JSON.stringify({
      jobs:{AST:true}, have:{tortured:60},
      steps:{
        'AST:1':'done', 'AST:2':'done', 'AST:3':'done', 'AST:4':'done', 'AST:5':'done', 'AST:6':'done',
        '*:ot1':'done', '*:ot2a':'done', '*:ot2b':'done', '*:ot2c':'done'
      },
      reqs:{}
    }));
  });
  await page.goto('/artifacts/expansion.html?exp=shadowbringers-resistance');
  await expect(page.locator('#art-guide')).toBeEmpty();
  await page.locator('#art-job-chips-tab').getByRole('button',{name:'MNK',exact:true}).tap();
  const hero = page.locator('#art-next-action .art-stephero');
  for (const [n, label] of [
    [1,'Farm 4 Thavnairian Scalepowder'], [2,'Farm 40 memories'], [3,'Farm 6 Bitter Memories'],
    [4,'Farm 15 Loathsome Memories'], [5,'Farm 15 Timeworn Artifact'], [6,'Farm 15 Raw Emotions']
  ] as const) {
    await expect(hero).toHaveAttribute('data-step',String(n));
    await expect(hero).toContainText(label);
    await expect(page.locator('#art-prereq')).toHaveCount(0);
    if (n === 1) {
      await expect(hero).toContainText('Resistance Is (Not) Futile');
      await expect(hero).toContainText('Gangos · X:6.1, Y:4.9');
    }
    if (n === 4) await expect(hero.locator('.art-queststeps')).toContainText('Next: A New Path of Resistance');
    if (n === 5) await expect(hero.locator('.art-queststeps')).toContainText('Next: Irresistible');
    await hero.getByRole('button',{name:'Mark MNK complete'}).tap();
  }
  await expect(page.locator('#art-guide')).toBeEmpty();
  await expect(page.locator('#art-tab-content')).toContainText('2/2 complete');
});

test('one-time relic progress stays with the character that completed it', async ({page}) => {
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  await page.route('https://ffxivcollect.com/**', async route => {
    if (!route.request().url().includes('/123?')) return route.fulfill({status:404});
    await pending;
    return route.fulfill({json:{last_parsed:new Date().toISOString(),achievements:{ids:[2574]}}});
  });
  await page.addInitScript(() => {
    localStorage.setItem('artifact-character', JSON.stringify({name:'First Player',world:'Alpha',lodestoneId:'123'}));
    localStorage.setItem('artifact:shadowbringers-resistance', JSON.stringify({
      jobs:{AST:true}, have:{}, steps:{'AST:5':'done','*:ot1':'done'}, reqs:{}
    }));
  });
  await page.goto('/artifacts/expansion.html?exp=shadowbringers-resistance');
  await expect(page.locator('#art-prereq')).toContainText('Zadnor');
  const characterUrl = 'https://ffxivcollect.com/api/characters/123?';
  const request = page.waitForRequest(req => req.url().startsWith(characterUrl));
  await page.getByRole('button',{name:'Check owned'}).click();
  await request;
  await page.evaluate(() => (window as any).artUseCharacter('Other Player','Alpha','456',''));
  await expect(page.locator('#art-start')).toBeVisible();
  await page.locator('#art-job-chips').getByRole('button',{name:'AST',exact:true}).tap();
  await expect(page.locator('.art-unlockhero')).toContainText('Unlock Fire in the Forge');
  const response = page.waitForResponse(res => res.url().startsWith(characterUrl));
  release();
  await (await response).finished();
  await expect.poll(() => page.evaluate(() => JSON.parse(
    localStorage.getItem('artifact:shadowbringers-resistance:456') || '{}').jobs)).toEqual({AST:true});
  await page.evaluate(() => (window as any).artUseCharacter('First Player','Alpha','123',''));
  await expect(page.locator('#art-prereq')).toContainText('Zadnor');
});

test('resume lists only tracked jobs with Step 1 complete and uses their recorded weapon', async ({page}) => {
  await page.addInitScript(() => {
    localStorage.setItem('artifact:shadowbringers-resistance', JSON.stringify({
      jobs:{AST:true,MNK:true},have:{},steps:{'AST:1':'done','PLD:5':'done'},reqs:{}
    }));
  });
  await page.goto('/artifacts/expansion.html?exp=shadowbringers-resistance');
  const resume = page.locator('#art-resume');
  await resume.getByText('Resume from my current weapon stage', {exact:true}).tap();
  const jobs = resume.getByRole('combobox',{name:'Job',exact:true});
  await expect(jobs.locator('option')).toHaveText(['AST']);
  await expect(resume.locator('output')).toHaveText('Step 1 · Solstice');
  await resume.getByRole('button',{name:'Resume tracking'}).tap();
  const unlock = page.locator('.art-unlockhero');
  await expect(unlock).toBeFocused();
  await expect(unlock).toContainText('Unlock For Want of a Memory');
  await expect(page.locator('#art-prereq')).toContainText('A Sober Proposal');
  await expect(page.locator('#art-guide')).toContainText('AST walkthrough');
});

test('resume updates after class progress changes without editing other stages', async ({page}) => {
  await page.addInitScript(() => {
    localStorage.setItem('artifact:shadowbringers-resistance', JSON.stringify({
      jobs:{AST:true,MNK:true},have:{bitter_memories:2},steps:{'AST:4':'collect-owned'},reqs:{}
    }));
  });
  await page.goto('/artifacts/expansion.html?exp=shadowbringers-resistance');
  const hero = page.locator('#art-next-action .art-stephero');
  await expect(hero).toHaveAttribute('data-step','ot1');
  const resume = page.locator('#art-resume');
  await resume.getByText('Resume from my current weapon stage',{exact:true}).tap();
  const jobs = resume.getByRole('combobox',{name:'Job',exact:true});
  await expect(jobs.locator('option')).toHaveText(['AST']);
  await page.locator('.art-overview > summary').tap();
  await page.locator('#art-matrix-2 [role="checkbox"][title^="MNK"]').tap();
  await expect(jobs.locator('option')).toHaveText(['AST','MNK']);
  await jobs.selectOption('MNK');
  await expect(resume.locator('output')).toHaveText('Step 2 · Augmented Samsara');
  const save = () => page.evaluate(() => localStorage.getItem('artifact:shadowbringers-resistance:guest'));
  const before = await save();
  await resume.getByRole('button',{name:'Resume tracking'}).tap();
  await expect(hero).toHaveAttribute('data-step','3');
  await expect(hero).toContainText('MNK · Farm 4 Bitter Memories');
  await expect(hero).toBeFocused();
  expect(await save()).toBe(before);
  await page.getByRole('button',{name:'Show all tracked jobs'}).tap();
  await expect(hero).toHaveAttribute('data-step','ot1');
});

test('resume stays unavailable until a tracked job completes Step 1', async ({page}) => {
  await page.goto('/artifacts/expansion.html?exp=shadowbringers-resistance');
  await page.locator('#art-job-chips').getByRole('button',{name:'MNK',exact:true}).tap();
  const resume = page.locator('#art-resume');
  await resume.getByText('Resume from my current weapon stage',{exact:true}).tap();
  await expect(resume.getByText('Complete Step 1 on a tracked job to resume.')).toBeVisible();
  await expect(resume.getByRole('combobox')).toHaveCount(0);
  await expect(resume.getByRole('button',{name:'Resume tracking'})).toBeHidden();
});

test('hub resumes each tracked job into a single mobile next-action card', async ({page}) => {
  await page.addInitScript(() => {
    localStorage.setItem('artifact:shadowbringers-resistance', JSON.stringify({
      jobs:{AST:true,MNK:true,BRD:true},have:{bitter_memories:2,tortured:3},
      steps:{'AST:1':'done','MNK:2':'done','PLD:4':'done'},reqs:{}
    }));
  });
  await page.goto('/artifacts/');
  const tracked = page.getByRole('region',{name:'Your tracked weapons'});
  await expect(tracked.getByRole('link',{name:'Resume AST'})).toBeVisible();
  await expect(tracked.getByRole('link',{name:'Start BRD'})).toBeVisible();
  await expect(tracked.getByRole('link',{name:'Resume PLD'})).toHaveCount(0);
  await tracked.getByRole('link',{name:'Resume MNK'}).tap();
  await expect(page).toHaveURL(/job=MNK/);
  const action = page.getByRole('region',{name:'Next action'});
  await expect(action).toBeVisible();
  await expect(action).toContainText('MNK · Next action');
  await expect(action).toContainText('The Will to Resist');
  await expect(action).toContainText('Zlatan');
  await expect(action).toContainText('need 4');
  expect(await page.evaluate(() => document.querySelector('#art-next-action')!
    .compareDocumentPosition(document.querySelector('#art-tracker-hero')!) & Node.DOCUMENT_POSITION_FOLLOWING)).toBeTruthy();
  await action.getByText('Show Gangos map',{exact:true}).tap();
  await expect(action.getByRole('img',{name:'Gangos map'})).toBeVisible();
  await page.reload();
  await expect(action).toContainText('MNK · Next action');
  await page.goto('/artifacts/expansion.html?exp=shadowbringers-resistance&job=PLD');
  await expect(page.locator('.art-action-job')).toHaveCount(0);
});

test('blocked mobile action includes the unlocking NPC and post-unlock shortfall', async ({page}) => {
  await page.addInitScript(() => {
    localStorage.setItem('artifact:shadowbringers-resistance', JSON.stringify({
      jobs:{AST:true},have:{tortured:3},steps:{'AST:1':'done'},reqs:{}
    }));
  });
  await page.goto('/artifacts/expansion.html?exp=shadowbringers-resistance&job=AST');
  const action = page.getByRole('region',{name:'Next action'});
  await expect(action).toContainText('Unlock For Want of a Memory');
  await expect(action).toContainText('Stressed Soldier');
  await expect(action.getByText('Show Gangos map',{exact:true})).toBeVisible();
  await expect(action).toContainText('17× Tortured Memories');
  await expect(action.getByRole('button',{name:/mark .* complete/i})).toHaveCount(0);
});
