import type { Env, MoogleProgressRow } from './types';
import { getSession } from './session';
import { jsonResponse, errorResponse, readBodyCapped } from './utils';

const normalInterval = 30 * 60;
const logoutInterval = 15 * 60;

// Older saves store JSON strings, including arrays for empty objective groups.
function entries(raw?: string) {
  try {
    const value = JSON.parse(raw || '{}');
    if (value && typeof value === 'object' && !Array.isArray(value)) return Object.entries(value);
  } catch {}
  return [];
}

async function readPlan(env: Env, saveId: number, event: string) {
  // Never use the account-wide Moogle fallback or expose a character's full save.
  const row = await env.DB.prepare(`SELECT s.data, m.wishlist, m.weekly_objectives,
      m.standard_objectives, m.minimog_challenges, m.ultimog_challenges
    FROM tracker_saves s LEFT JOIN moogle_progress m ON m.user_id=s.user_id
      AND m.lodestone_id=s.lodestone_id AND m.event_key=? WHERE s.id=?`)
    .bind(event,saveId).first<MoogleProgressRow & {data:string}>();
  if (!row) return errorResponse('Character unavailable',404);
  const goal = Number(new URLSearchParams(row.data).get('g'));
  const quantity = (value: unknown, fallback: number) =>
    typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? Math.min(value,9999) : fallback;
  const wishlist: Record<string,{qty:number,bought:number}> = {};
  const ignored: string[] = [];
  for (const [id,entry] of entries(row.wishlist)) {
    if (!/^[a-z0-9_-]{1,80}$/.test(id) || !entry || typeof entry !== 'object') continue;
    const item = entry as Record<string,unknown>;
    if (item.state === 'ignored') ignored.push(id);
    if (item.state === 'wished') {
      wishlist[id] = { qty: Math.max(1,quantity(item.qty,1)), bought: quantity(item.qtyPurchased,0) };
    }
  }
  const completed = [row.weekly_objectives,row.standard_objectives,row.minimog_challenges,row.ultimog_challenges]
    .flatMap(entries).filter(([id,done]) => done === true && /^[a-z0-9_-]{1,80}$/.test(id)).map(([id]) => id);
  return jsonResponse({ goal: Number.isInteger(goal) && goal >= 1 && goal <= 255 ? goal : 25,
    event, wishlist, ignored, completed, hasMoogle: row.wishlist != null });
}
const materials = ['thav_scalepowder','tortured','sorrowful','harrowing','bitter_memories',
  'loathsome_memories','haunting','vexatious','timeworn_artifact','compact_axle',
  'compact_spring','day_realm','day_rift','bleak','lurid','raw_emotions'];
const resistanceJobs = ['PLD','WAR','DRK','GNB','WHM','SCH','AST','MNK','DRG','NIN',
  'SAM','BRD','MCH','DNC','BLM','SMN','RDM'];

async function digest(value: string) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), n => n.toString(16).padStart(2,'0')).join('');
}

function normalize(b: Record<string, any>) {
  const count = (v: number, max = 999999) => Number.isInteger(v) && v >= 0 && v <= max;
  const result: Record<string, unknown> = {};
  if (b.pvp != null) {
    const { series, level, xp, claimed } = b.pvp;
    if (!count(series,255) || !series || !count(level,255) || !level ||
        !count(xp,65535) || !count(claimed,level)) return null;
    const matches = b.pvp.matches;
    // [Unix seconds, mode, result, XP], newest first. Replace as a single
    // rolling window so retries are idempotent and opting out removes it.
    if (matches !== undefined && (!Array.isArray(matches) || matches.length > 50 ||
        matches.some((row: unknown) => !Array.isArray(row) || row.length !== 4 ||
          !count(row[0],4294967295) || !count(row[1],3) || !count(row[2],5) || !count(row[3],65535)))) return null;
    result.pvp = { series, level, xp, claimed, matches };
  }
  if (b.moogle != null) {
    const { event, tomes } = b.moogle;
    if (typeof event !== 'string' || !/^[a-z0-9-]{1,64}$/.test(event) || !count(tomes)) return null;
    const moogle: Record<string,unknown> = { event, tomes };
    if (b.moogle.tokens != null) {
      if (!count(b.moogle.tokens)) return null;
      moogle.tokens = b.moogle.tokens;
    }
    for (const key of ['owned','signals']) {
      const ids = b.moogle[key];
      if (ids == null) continue;
      if (!Array.isArray(ids) || ids.length > 64 ||
          ids.some(id => typeof id !== 'string' || !/^[a-z0-9_-]{1,64}$/.test(id))) return null;
      moogle[key] = [...new Set(ids)].sort();
    }
    const book = b.moogle.book;
    if (book != null) {
      if (event !== 'moogle-2026-astronomy-2' || typeof book !== 'object' || Array.isArray(book) ||
          Object.entries(book).some(([id,state]) => !/^(first_)?(w[1-6]_1|m[1-6]|u1)$/.test(id) ||
            (state !== 'claimed' && state !== 'complete'))) return null;
      moogle.book = book;
    }
    const weekly = b.moogle.weekly;
    if (weekly != null) {
      if (book == null || !count(weekly.week,6) || weekly.week < 1 ||
          typeof weekly.duty !== 'string' || !/^[a-z0-9_-]{1,64}$/.test(weekly.duty)) return null;
      moogle.weekly = { week: weekly.week, duty: weekly.duty };
    }
    result.moogle = moogle;
  }
  if (b.have != null) {
    if (typeof b.have !== 'object' || Array.isArray(b.have) ||
        Object.keys(b.have).some(k => !materials.includes(k) || !count(b.have[k]))) return null;
    result.have = Object.fromEntries(materials.filter(k => k in b.have).map(k => [k,b.have[k]]));
  }
  // Omission preserves older uploads. Explicit null revokes sharing.
  if ('resistance' in b) {
    const stages = b.resistance;
    if (stages !== null && (typeof stages !== 'object' || Array.isArray(stages) ||
        Object.keys(stages).some(job => !resistanceJobs.includes(job) || !count(stages[job],6) || stages[job] < 1)))
      return null;
    result.resistance = stages;
  }
  if (b.shareArtifacts != null && typeof b.shareArtifacts !== 'boolean') return null;
  if (b.shareArtifacts === false) {
    result.have = null;
    result.resistance = null;
  }
  return Object.keys(result).length ? result : null;
}

export async function pluginApi(req: Request, env: Env) {
  const url = new URL(req.url);
  const action = url.pathname.slice('/api/plugin/'.length);
  const now = Math.floor(Date.now()/1000);
  const denied = () => errorResponse('Invalid or expired link',401);
  const invalid = () => errorResponse('Invalid request',400);
  if (req.method !== 'POST') return errorResponse('POST required',405);
  const raw = await readBodyCapped(req,4096);
  if (!raw) return invalid();
  let body;
  try { body = JSON.parse(raw); } catch { return invalid(); }
  if (!body || typeof body !== 'object') return invalid();

  if (action === 'link' || action === 'revoke') {
    if (req.headers.get('Origin') !== url.origin) return denied();
    const user = await getSession(env,req);
    if (!user) return denied();
    if (typeof body.id !== 'string' || !/^\d+$/.test(body.id)) return invalid();
    const save = await env.DB.prepare(
      'SELECT id FROM tracker_saves WHERE user_id=? AND lodestone_id=? AND character_world IS NOT NULL'
    ).bind(user.userId,body.id).first<{id:number}>();
    if (!save) return invalid();
    if (action === 'revoke') {
      await env.DB.prepare('DELETE FROM plugin_links WHERE save_id=?').bind(save.id).run();
      return jsonResponse({ revoked:true });
    }
    const code = crypto.randomUUID();
    await env.DB.prepare(`INSERT INTO plugin_links(save_id,secret,pairing_until) VALUES(?,?,?)
      ON CONFLICT(save_id) DO UPDATE SET secret=excluded.secret,pairing_until=excluded.pairing_until`)
      .bind(save.id,await digest(code),now+600).run();
    return jsonResponse({ code });
  }

  const token = req.headers.get('Authorization')?.match(/^Bearer ([a-f0-9-]{36})$/)?.[1];
  if (!token) return denied();
  const hash = await digest(token);
  const link = await env.DB.prepare(`SELECT save_id, pairing_until, snapshot, synced_at,
    character_name,character_world FROM plugin_links JOIN tracker_saves ON id=save_id WHERE secret=?`)
    .bind(hash).first<{save_id:number,pairing_until:number|null,snapshot:string|null,
      synced_at:number|null,character_name:string,character_world:string}>();
  if (!link || typeof body.name !== 'string' || typeof body.world !== 'string' ||
      link.character_name.toLowerCase() !== body.name.toLowerCase() ||
      link.character_world?.toLowerCase() !== body.world.toLowerCase()) return denied();

  if (action === 'pair') {
    const key = crypto.randomUUID();
    const res = await env.DB.prepare(`UPDATE plugin_links SET secret=?, pairing_until=NULL
      WHERE secret=? AND pairing_until>?`).bind(await digest(key),hash,now).run();
    return res.meta.changes ? jsonResponse({ token:key }) : denied();
  }
  if (link.pairing_until !== null) return denied();
  if (action === 'plan') {
    if (typeof body.event !== 'string' || !/^[a-z0-9-]{1,64}$/.test(body.event)) return invalid();
    return readPlan(env,link.save_id,body.event);
  }
  if (action !== 'sync' && action !== 'logout') return denied();
  // Logout is client-reported. Both paths share one server-side timestamp,
  // so even a client that always reports logout must wait 15 minutes.
  const interval = action === 'logout' ? logoutInterval : normalInterval;
  const data = normalize(body);
  if (!data) return invalid();
  const previous = JSON.parse(link.snapshot || '{}');
  // Only positive observations are sent. Keep earlier claims through cache gaps.
  // Omitting the book entirely opts out and drops it on the next Moogle snapshot.
  const moogle = data.moogle as {event:string,book?:Record<string,string>} | undefined;
  if (moogle?.book) {
    const prior = previous.moogle?.event === moogle.event ? previous.moogle.book : undefined;
    const merged = { ...prior, ...moogle.book };
    moogle.book = Object.fromEntries(Object.keys(merged).sort().map(id =>
      [id,prior?.[id] === 'claimed' ? 'claimed' : merged[id]]));
  }
  // Missing sources (e.g. while zoning) are unknown, never zero.
  if (data.have) data.have = { ...previous.have, ...data.have as Record<string,number> };
  if (data.resistance) {
    const observed = data.resistance as Record<string,number>;
    data.resistance = Object.fromEntries(resistanceJobs
      .map(job => [job,Math.max(previous.resistance?.[job] || 0,observed[job] || 0)] as const)
      .filter(([,stage]) => stage > 0));
  }
  const snapshot = JSON.stringify({ ...previous, ...data });
  // A changed snapshot advances this timestamp at most once per 15 minutes.
  // It doubles as an optimistic concurrency token without another D1 write.
  const revision = String(link.synced_at ?? 0);
  const base = req.headers.get('X-Base-Revision');
  const wait = Math.max(0,(link.synced_at || 0)+interval-now);
  const headers = {'X-Snapshot-Revision':revision,'X-Sync-After':String(wait)};
  if (snapshot === link.snapshot) {
    const response = jsonResponse({changed:false});
    for (const [key,value] of Object.entries(headers)) response.headers.set(key,value);
    return response;
  }
  // A lost ACK can leave a retry on the prior revision. Accept identical
  // state above, but require a fresh observation for any conflicting payload.
  if (base !== null && base !== revision)
    return new Response(null,{status:409,headers});
  if (!wait) {
    const res = await env.DB.prepare(`UPDATE plugin_links SET snapshot=?,synced_at=?
      WHERE save_id=? AND secret=? AND synced_at IS ? AND (synced_at IS NULL OR synced_at<=?) AND snapshot IS NOT ?`)
      .bind(snapshot,now,link.save_id,hash,link.synced_at,now-interval,snapshot).run();
    if (res.meta.changes) {
      const response = jsonResponse({changed:true});
      response.headers.set('X-Snapshot-Revision',String(now));
      return response;
    }
  }
  return new Response(null,{status:429,headers:{'Retry-After':String(wait || interval),'X-Snapshot-Revision':revision}});
}
