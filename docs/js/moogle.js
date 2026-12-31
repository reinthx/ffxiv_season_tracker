// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  MOOGLE TOME TRACKER  —  state, logic, init
//  Companion files: moogle-render.js, moogle-collect.js,
//                   moogle-character.js, moogle-auth.js
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

// FFXIV servers run on Pacific time — event starts/ends are at midnight PT.
// Always derive "today" in the PT timezone so events go live at the correct moment.
function todayPT() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(new Date());
}

// ── Data ──────────────────────────────────────────────
let EVENT          = null;   // active event from moogle_events.json
let UPCOMING_EVENT = null;   // announced but not yet started
let ALL_EVENTS     = [];

// ── State ─────────────────────────────────────────────
// wishlist item states: 'wished' | 'purchased' | 'collected' (owned before event) | 'not_wished' | 'ignored'
let EVENT_IS_UPCOMING = false;   // true when using UPCOMING_EVENT for planning — disables purchasing
let WISHLIST     = {};
let TOMES        = 0;     // current tome count
let CHALLENGES   = {};    // { [challengeId]: boolean }
let TOME_HISTORY = [];    // [{ date, delta, reason, balance }]

const STORAGE_KEYS = {
  wishlist:    'moogle-wishlist',
  tomes:       'moogle-tomes',
  challenges:  'moogle-challenges',
  tomeHistory: 'moogle-tome-history',
};

// ── Character state ────────────────────────────────────
let CHAR = { name: null, world: null, lodestoneId: null, avatarUrl: null };

// ── Cloud sync state ───────────────────────────────────
let _cloudUser  = null;
let _cloudChars = [];
let _activeCloudCharId = null;

// ── FFXIV Collect category mapping ─────────────────────
// Maps our shop category → FFXIV Collect resource name (for API + links)
const COLLECT_CATEGORY_MAP = {
  mount:       'mounts',
  minion:      'minions',
  emote:       'emotes',
  hairstyle:   'hairstyles',
  barding:     'bardings',
  orchestrion: 'orchestrions',
  triad:       'triad/cards',
};

// Category display metadata (badge colours reuse series CSS classes)
const CATEGORY_META = {
  mount:       { label: 'Mount',        badgeClass: 'badge-mount'    },
  minion:      { label: 'Minion',       badgeClass: 'badge-minion'   },
  emote:       { label: 'Emote',        badgeClass: 'badge-emote'    },
  hairstyle:   { label: 'Hairstyle',    badgeClass: 'badge-framer'   },
  barding:     { label: 'Barding',      badgeClass: 'badge-attire'   },
  orchestrion: { label: 'Orchestrion',  badgeClass: 'badge-crystals' },
  triad:       { label: 'Triple Triad', badgeClass: 'badge-start'    },
  gear:        { label: 'Gear',         badgeClass: 'badge-start'    },
  housing:     { label: 'Housing',      badgeClass: 'badge-fashion'  },
  map:         { label: 'Map',          badgeClass: 'badge-start'    },
  other:       { label: 'Other',        badgeClass: 'badge-start'    },
};

// CORS_PROXIES, fetchViaProxy are provided by shared.js

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  PERSISTENCE
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

function moogleSnapshot() {
  if (!_cloudUser || !CHAR.lodestoneId || !EVENT) return null;
  const row = _cloudChars.find(c => c.lodestoneId === CHAR.lodestoneId);
  return row?.plugin?.moogle?.event === EVENT.key ? row : null;
}

function challengeName(ch) {
  const weekly = moogleSnapshot()?.plugin.moogle.weekly;
  if (!weekly || ch.week !== weekly.week || ch.id !== `w${weekly.week}_1`) return ch.name;
  return EVENT.duties.find(d => d.id === weekly.duty)?.name || ch.name;
}

function bookState(id) {
  return moogleSnapshot()?.plugin.moogle.book?.[id];
}

function challengeDone(id) {
  return !!(bookState(id) || CHALLENGES[id]);
}

function tomeHistoryKey() {
  const scope = moogleScope();
  if (scope) return STORAGE_KEYS.tomeHistory + ':' + scope;
  return STORAGE_KEYS.tomeHistory + ':' + EVENT.key + (moogleSnapshot() ? ':' + CHAR.lodestoneId : '');
}

function persist() {
  if (!EVENT) return;
  const key = moogleScope() || EVENT.key;
  try {
    localStorage.setItem(STORAGE_KEYS.wishlist   + ':' + key, JSON.stringify(WISHLIST));
    localStorage.setItem(STORAGE_KEYS.tomes      + ':' + key, String(TOMES));
    localStorage.setItem(STORAGE_KEYS.challenges + ':' + key, JSON.stringify(CHALLENGES));
    localStorage.setItem(tomeHistoryKey(), JSON.stringify(TOME_HISTORY.slice(-90)));
  } catch {}
}

function loadPersisted(allowLegacy = false) {
  if (!EVENT) return;
  const scope = moogleScope();
  const key = scope || EVENT.key;
  WISHLIST = {};
  TOMES = 0;
  CHALLENGES = {};
  TOME_HISTORY = [];
  try {
    const read = store => localStorage.getItem(store + ':' + key)
      ?? (scope && allowLegacy ? localStorage.getItem(store + ':' + EVENT.key) : null);
    const wl = read(STORAGE_KEYS.wishlist);
    WISHLIST = wl ? JSON.parse(wl) : {};
    TOMES    = parseInt(read(STORAGE_KEYS.tomes) || '0') || 0;
    const ch = read(STORAGE_KEYS.challenges);
    CHALLENGES = ch ? JSON.parse(ch) : {};
    const th = localStorage.getItem(tomeHistoryKey()) || (scope && allowLegacy &&
      (localStorage.getItem(STORAGE_KEYS.tomeHistory + ':' + EVENT.key + ':' + CHAR.lodestoneId)
        || localStorage.getItem(STORAGE_KEYS.tomeHistory + ':' + EVENT.key)));
    TOME_HISTORY = th ? JSON.parse(th) : [];
  } catch {}
}

function saveCharData() {
  try {
    localStorage.setItem('moogle-character', JSON.stringify(CHAR));
    localStorage.setItem('moogle-char-updated', String(Date.now()));
  } catch {}
}
function loadCharData() {
  try {
    const c = JSON.parse(localStorage.getItem('moogle-character') || 'null');
    if (c) CHAR = c;
  } catch {}
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  DATA LOADING
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

async function loadData() {
  const errEl = document.getElementById('data-load-error');
  try {
    const r = await fetch('/data/moogle_events.json');
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const data = await r.json();
    ALL_EVENTS = data.events || [];
    const today = todayPT();
    // active=true but start in future → treat as upcoming announcement
    EVENT = ALL_EVENTS.find(e => e.active && e.start <= today) || null;
    UPCOMING_EVENT = ALL_EVENTS.find(e => e.active && e.start > today) || null;
    if (!UPCOMING_EVENT) UPCOMING_EVENT = ALL_EVENTS.find(e => e.upcoming) || null;
  } catch (e) {
    if (errEl) { errEl.textContent = 'Failed to load event data. ' + e.message; errEl.style.display = 'block'; }
  }
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  WISHLIST
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

function getItemState(id) {
  return WISHLIST[id]?.state || 'not_wished';
}
function getItemQty(id) {
  return WISHLIST[id]?.qty || 1;
}
function getItemQtyPurchased(id) {
  // Older purchases could be marked complete without saving the stack count.
  if (getItemState(id) === 'purchased') return getItemQty(id);
  return WISHLIST[id]?.qtyPurchased || 0;
}

// Card click: cycle wishlist state. 'collected' (auto-marked via FFXIV Collect) → clears on click.
function toggleWishlist(id) {
  if (!WISHLIST[id]) WISHLIST[id] = { state: 'not_wished', qty: 1, qtyPurchased: 0 };
  const current = getItemState(id);
  if (current === 'collected') {
    WISHLIST[id].state = 'not_wished';   // un-mark collected
  } else if (current === 'not_wished' || current === 'ignored') {
    WISHLIST[id].state = 'wished';
  } else if (current === 'wished') {
    WISHLIST[id].state = 'not_wished';
    WISHLIST[id].qtyPurchased = 0;
  } else {
    // purchased → back to wished
    WISHLIST[id].state = 'wished';
    WISHLIST[id].qtyPurchased = 0;
  }
  persist(); saveToCloud(); renderShopGrid(); renderSummary();
}

// Mark an item as already owned (collected) — same state as FFXIV Collect auto-detection.
// Calling again on a collected item clears it back to not_wished.
function markCollected(id) {
  if (!WISHLIST[id]) WISHLIST[id] = { state: 'not_wished', qty: 1, qtyPurchased: 0 };
  WISHLIST[id].state = WISHLIST[id].state === 'collected' ? 'not_wished' : 'collected';
  persist(); saveToCloud(); renderShopGrid(); renderSummary();
}

// Explicit "Mark Bought" toggle — disabled in planning/upcoming mode.
function markPurchased(id) {
  if (EVENT_IS_UPCOMING) return;
  const item = EVENT.shop.find(i => i.id === id);
  if (!item) return;
  if (!WISHLIST[id]) WISHLIST[id] = { state: 'wished', qty: 1, qtyPurchased: 0 };
  const current = getItemState(id);
  if (current === 'purchased') {
    WISHLIST[id].state = 'wished';
    WISHLIST[id].qtyPurchased = 0;
  } else {
    const target = item.unique ? 1 : getItemQty(id);
    const added = target - getItemQtyPurchased(id);
    WISHLIST[id].state = 'purchased';
    WISHLIST[id].qtyPurchased = target;
    if (!moogleSnapshot() && added > 0) recordTomeHistory(-item.cost * added, `Purchased: ${item.name}`);
  }
  persist(); saveToCloud(); renderShopGrid(); renderSummary();
  if (current !== 'purchased' && item?.tokenCost && tokenEarned() < item.tokenCost) {
    showToast(`⚠ Only ${tokenEarned()}/${item.tokenCost} tokens earned — finish minimog/ultimog challenges for the rest.`);
  }
}

// Legacy alias kept for any callers in cloud-loaded data paths
function cycleItemState(id) { toggleWishlist(id); }

function adjustItemQty(id, delta) {
  const item = EVENT.shop.find(i => i.id === id);
  if (!item || item.unique) return;
  if (!WISHLIST[id]) WISHLIST[id] = { state: 'not_wished', qty: 1, qtyPurchased: 0 };
  const entry = WISHLIST[id];
  entry.qtyPurchased = getItemQtyPurchased(id);
  const next = Math.min(9999, Math.max(1, entry.qtyPurchased, (entry.qty || 1) + delta));
  if (next === entry.qty) return;
  entry.qty = next;
  if (entry.state === 'purchased' || entry.state === 'wished')
    entry.state = entry.qtyPurchased >= next ? 'purchased' : 'wished';
  persist();
  queueQuantitySave();
  renderShopGrid();
  renderSummary();

}

function adjustQtyPurchased(id, delta) {
  if (EVENT_IS_UPCOMING) return;
  const item = EVENT.shop.find(i => i.id === id);
  if (!item || item.unique) return;
  if (!WISHLIST[id]) WISHLIST[id] = { state: 'wished', qty: 1, qtyPurchased: 0 };
  const maxPurchased = WISHLIST[id].qty || 1;
  const prev = getItemQtyPurchased(id);
  const next = Math.max(0, Math.min(maxPurchased, prev + delta));
  if (next === prev) return;
  WISHLIST[id].qtyPurchased = next;
  if (delta > 0 && !moogleSnapshot()) recordTomeHistory(-item.cost, `Purchased: ${item.name}`);
  if (next >= maxPurchased) WISHLIST[id].state = 'purchased';
  else WISHLIST[id].state = 'wished';
  persist();
  queueQuantitySave();
  renderShopGrid();
  renderSummary();

}

function wishlistTotalCost() {
  if (!EVENT) return 0;
  return EVENT.shop.reduce((sum, item) => {
    const entry = WISHLIST[item.id];
    if (!entry || entry.state === 'not_wished' || entry.state === 'collected' || entry.state === 'ignored') return sum;
    const qty = item.unique ? 1 : (entry.qty || 1);
    return sum + item.cost * qty;
  }, 0);
}

function wishlistRemainingCost() {
  if (!EVENT) return 0;
  return EVENT.shop.reduce((sum, item) => {
    const entry = WISHLIST[item.id];
    if (!entry || entry.state === 'not_wished' || entry.state === 'purchased' || entry.state === 'collected' || entry.state === 'ignored') return sum;
    const qty = item.unique ? 1 : (entry.qty || 1);
    const bought = item.unique ? 0 : (entry.qtyPurchased || 0);
    return sum + item.cost * Math.max(0, qty - bought);
  }, 0);
}

// Sum of bonus tomes from challenges not yet completed.
// Week-gated challenges only count while still earnable: weeklies in the
// live week, minimog in live or future weeks. Expired weeks are lost
// (Mogpendium rewards can't be backfilled), so they're excluded.
function projectedChallengeEarnings(liveOnly = false) {
  if (!EVENT) return 0;
  const today    = todayPT();
  const weekDefs = EVENT.weeks || [];

  // Week numbers that are currently live (started but not yet ended)
  const liveWeeks = new Set(weekDefs.filter(w => today >= w.start && today <= w.end).map(w => w.week));

  let total = 0;
  for (const [type, challenges] of Object.entries(EVENT.challenges)) {
    for (const ch of (challenges || [])) {
      if (challengeDone(ch.id)) continue;
      if (liveOnly && ch.week && !liveWeeks.has(ch.week)) continue;
      if (type === 'weekly') {
        // Weekly must be done in its own week: only the live week counts.
        if (!ch.week || !liveWeeks.has(ch.week)) continue;
      } else if (ch.week) {
        // Minimog etc: live or upcoming weeks count; expired weeks are lost.
        const wd = weekDefs.find(w => w.week === ch.week);
        if (wd && today > wd.end) continue;
      }
      total += ch.bonus || 0;
    }
  }
  return total;
}

// ── Uolon Horn Tokens ───────────────────────────────────────────────
// Headline items can require challenge tokens on top of tomes (e.g. Uolon
// Horn: 100 tomes + 10 tokens — 1/week from minimog, 5 from ultimog).
// tokenCost lives on shop items, tokens on challenges; events without them
// simply yield 0 everywhere below.
function tokenEarned() {
  if (!EVENT) return 0;
  const tokens = moogleSnapshot()?.plugin.moogle.tokens;
  if (Number.isInteger(tokens)) return tokens;
  let t = 0;
  for (const challenges of Object.values(EVENT.challenges || {})) {
    for (const ch of (challenges || [])) {
      if (bookState(ch.id) === 'claimed' || (!bookState(ch.id) && CHALLENGES[ch.id])) t += ch.tokens || 0;
    }
  }
  return t;
}

// Tokens still needed for wished (not yet bought/owned/ignored) items.
function tokenNeeded() {
  if (!EVENT) return 0;
  return EVENT.shop.reduce((sum, item) => {
    if (!item.tokenCost) return sum;
    const e = WISHLIST[item.id];
    if (!e || e.state === 'not_wished' || e.state === 'purchased' || e.state === 'collected' || e.state === 'ignored') return sum;
    return sum + item.tokenCost;
  }, 0);
}

// Tokens still earnable this event: uncompleted minimog/ultimog challenges in
// live or future weeks. Expired weeks are lost (their tokens can't be
// backfilled), so they're excluded — if the remainder can't cover a wished
// headline item, the UI flags the shortfall as unearnable this event.
function tokenAvailable() {
  if (!EVENT) return 0;
  const today    = todayPT();
  const weekDefs = EVENT.weeks || [];
  let total = 0;
  for (const challenges of Object.values(EVENT.challenges || {})) {
    for (const ch of (challenges || [])) {
      if (bookState(ch.id) !== 'complete' && challengeDone(ch.id)) continue;
      if (ch.week) {
        const wd = weekDefs.find(w => w.week === ch.week);
        if (wd && today > wd.end) continue;
      }
      total += ch.tokens || 0;
    }
  }
  return total;
}
// Weeks remaining in the event (including current week), capped to total weeks.
function weeksRemainingInEvent() {
  if (!EVENT?.weeks) return null;
  const today = todayPT();
  return EVENT.weeks.filter(w => today <= w.end).length;
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  TOMES
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

function applyTomes() {
  if (moogleSnapshot()) return;
  const val = parseInt(document.getElementById('inp-tomes')?.value || '0') || 0;
  const prev = TOMES;
  TOMES = Math.max(0, val);
  if (TOMES !== prev) recordTomeHistory(TOMES - prev, 'Manual update');
  persist();
  saveToCloud();
  renderSummary();

  renderTomeHistory();
  showToast('Tomes updated!');
}

function recordTomeHistory(delta, reason) {
  TOME_HISTORY.push({ date: todayPT(), delta, reason, balance: TOMES });
  if (TOME_HISTORY.length > 90) TOME_HISTORY.shift();
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  CHALLENGES
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

function toggleChallenge(id) {
  if (bookState(id)) return;
  CHALLENGES[id] = !CHALLENGES[id];
  const ch = findChallenge(id);
  if (ch && !moogleSnapshot()) {
    const gained = CHALLENGES[id] ? ch.bonus : -ch.bonus;
    TOMES = Math.max(0, TOMES + gained);
    document.getElementById('inp-tomes').value = TOMES;
    recordTomeHistory(gained, `Challenge: ${challengeName(ch)}`);
  }
  persist();
  saveToCloud();
  renderChallenges();
  renderSummary();

  renderTomeHistory();
  showToast(moogleSnapshot() ? 'Checklist saved locally. Balance follows the plugin.' :
    CHALLENGES[id] ? `+${ch?.bonus || 0} tomes from challenge!` : 'Challenge unmarked.');
}

function findChallenge(id) {
  if (!EVENT) return null;
  for (const type of ['weekly', 'standard', 'minimog', 'ultimog']) {
    const found = EVENT.challenges[type]?.find(c => c.id === id);
    if (found) return found;
  }
  return null;
}

// setTheme, loadTheme, setText, setW, cap, fmtDate, showToast are provided by shared.js

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  INIT
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

window.addEventListener('load', async () => {
  loadTheme();
  loadCharData();
  buildWorldSelect('mog-char-world');
  await loadData();
  if (!EVENT && UPCOMING_EVENT) {
    EVENT = UPCOMING_EVENT;
    EVENT_IS_UPCOMING = true;
    renderUpcomingBanner(UPCOMING_EVENT);
  }
  loadPersisted();
  await initCloudAuth();
  checkPluginOnReturn(moogleSnapshot, refreshPluginBalance);

  document.getElementById('main-content').style.display = 'block';

  if (!EVENT) {
    document.getElementById('no-active-event').style.display = 'block';
    ['wishlist','farm','challenges'].forEach(t => {
      const btn = document.getElementById(`tab-btn-${t}`);
      if (btn) btn.style.display = 'none';
    });
    switchTab('history');
    return;
  }

  document.getElementById('event-banner').style.display = EVENT_IS_UPCOMING ? 'none' : 'block';

  document.getElementById('inp-tomes').value = TOMES;
  renderAll();
  renderCharDisplay();

  // Refresh a tab left open across a reset without fetching or saving progress.
  let renderedDay = todayPT();
  function refreshDay() {
    const day = todayPT();
    if (day === renderedDay || document.hidden || EVENT_IS_UPCOMING) return;
    renderedDay = day;
    renderEventBanner();
    renderChallenges();
    renderSummary();
  }
  window.addEventListener('focus',refreshDay);
  document.addEventListener('visibilitychange',refreshDay);
  setInterval(refreshDay,60000);

  document.getElementById('inp-tomes')?.addEventListener('keydown', e => { if (e.key === 'Enter') applyTomes(); });
  document.getElementById('mog-lodestone-url')?.addEventListener('keydown', e => { if (e.key === 'Enter') applyLodestoneUrl(); });
});
