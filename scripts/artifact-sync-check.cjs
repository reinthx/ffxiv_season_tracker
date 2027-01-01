const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { publicEncrypt, randomBytes, createCipheriv } = require('node:crypto');

async function inspect() {
  const account = process.env.CLOUDFLARE_ACCOUNT_ID;
  const token = process.env.CLOUDFLARE_API_TOKEN;
  const revision = process.env.SNAPSHOT_REVISION;
  assert.match(account || '', /^[a-f0-9]{32}$/i);
  assert.ok(token, 'Missing D1 credentials');
  assert.match(revision || '', /^\d{10}$/);
  const sql = `
    SELECT s.character_name AS name, s.character_world AS world,
      json_extract(p.snapshot,'$.resistance') AS resistance,
      json_type(p.snapshot,'$.have') AS materialType,
      (SELECT count(*) FROM json_each(json_extract(p.snapshot,'$.have'))) AS materials,
      a.tracked_jobs AS tracked, a.steps AS manual
    FROM plugin_links p
    JOIN tracker_saves s ON s.id = p.save_id
    LEFT JOIN artifact_progress a ON a.user_id=s.user_id AND a.lodestone_id=s.lodestone_id
      AND a.expansion_key='shadowbringers-resistance'
    WHERE p.synced_at = ?
    LIMIT 2
  `;
  const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/d1/database/19f10690-b59c-4580-8fa8-c4008eb95be4/query`, {
    method:'POST', redirect:'error', signal:AbortSignal.timeout(15000),
    headers:{ Authorization:'Bearer ' + token, 'Content-Type':'application/json' },
    body:JSON.stringify({ sql, params:[revision] }),
  });
  assert.match(response.headers.get('content-type') || '', /application\/json/, `D1 response HTTP ${response.status}`);
  const result = await response.json();
  assert.ok(response.ok && result.success && result.result[0].success, `Snapshot check failed (HTTP ${response.status})`);
  const rows = result.result[0].results;
  assert.equal(rows.length, 1, 'The requested revision must identify one snapshot');
  const key = randomBytes(32);
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  const body = Buffer.concat([cipher.update(JSON.stringify(rows[0])), cipher.final()]);
  const wrapped = publicEncrypt({key:readFileSync('scripts/artifact-sync-public.pem'),oaepHash:'sha256'}, key);
  const envelope = [wrapped,nonce,cipher.getAuthTag(),body].map(item => item.toString('base64')).join('.');
  console.log('SEALED_SNAPSHOT ' + envelope);
}

inspect().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
