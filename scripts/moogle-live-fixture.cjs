const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { publicEncrypt, randomUUID } = require('node:crypto');

const account = process.env.CLOUDFLARE_ACCOUNT_ID;
const adminToken = process.env.CLOUDFLARE_API_TOKEN;
assert.match(account || '', /^[a-f0-9]{32}$/i);
assert.ok(adminToken, 'Missing D1 credentials');

const cleanupRun = process.env.FIXTURE_CLEANUP_RUN_ID;
const runId = cleanupRun || process.env.GITHUB_RUN_ID;
assert.match(runId || '', /^\d{6,20}$/);
const fixtureId = 'moogle-smoke-run-' + runId;
const dbUrl = `https://api.cloudflare.com/client/v4/accounts/${account}/d1/database/19f10690-b59c-4580-8fa8-c4008eb95be4/query`;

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

async function cleanup() {
  const [user] = await query('SELECT id FROM users WHERE discord_id = ?', [fixtureId]);
  await query('DELETE FROM users WHERE discord_id = ?', [fixtureId]);
  const [session] = await query('SELECT count(*) AS total FROM sessions WHERE discord_id = ?', [fixtureId]);
  assert.equal(session.total, 0, 'The temporary session must be removed');
  if (user) {
    for (const table of ['tracker_saves', 'moogle_progress']) {
      const [rows] = await query(`SELECT count(*) AS total FROM ${table} WHERE user_id = ?`, [user.id]);
      assert.equal(rows.total, 0, 'The temporary account data must be removed');
    }
  }
  console.log('Removed the isolated production account and its data');
}

async function provision() {
  const key = readFileSync('scripts/moogle-live-fixture-public.pem', 'utf8');
  const sessionToken = randomUUID();
  const tokenExpiry = Math.floor(Date.now() / 1000) + 900;
  try {
    const [user] = await query('INSERT INTO users(discord_id, username) VALUES (?, ?) RETURNING id',
      [fixtureId, 'Moogle Smoke Test']);
    await query('INSERT INTO sessions(token,user_id,discord_id,username,expires_at) VALUES (?, ?, ?, ?, ?)',
      [sessionToken, user.id, fixtureId, 'Moogle Smoke Test', tokenExpiry]);
    await query('INSERT INTO tracker_saves(user_id,lodestone_id,character_name,character_world,data) VALUES (?, ?, ?, ?, ?)',
      [user.id, '999999999919', 'Moogle Smoke Test', 'Alpha', 'l=1&x=0&g=25']);
    const [save] = await query(
      'INSERT INTO moogle_progress(user_id,lodestone_id,event_key,tomes_current) VALUES (?, ?, ?, ?) RETURNING revision',
      [user.id, '999999999919', 'moogle-2026-astronomy-2', 7]);
    assert.equal(save.revision, 1, 'D1 migration 0008 supplies revision 1');
    const blob = publicEncrypt({ key, oaepHash: 'sha256' }, Buffer.from(JSON.stringify({ runId, sessionToken })));
    console.log('Production fixture confirmed the D1 revision default');
    console.log('SEALED_FIXTURE ' + blob.toString('base64'));
  } catch (error) {
    await cleanup();
    throw error;
  }
}

(cleanupRun ? cleanup() : provision()).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
