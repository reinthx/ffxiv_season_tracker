// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  UTILS
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  DATA — loaded from data/series.json at runtime
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

let LEVEL_THRESHOLDS = [0,2000,4000,6000,8000,11000,14000,17000,20000,23000,27000,31000,35000,39000,43000,48500,54000,59500,65000,70500,78000,85500,93000,100500,108000];
let EXTRA_LEVEL_COST = 20000;
let CURRENT_SERIES   = { num:0, name:'Loading…', patch:'', patchStart:'', patchEnd:'', patchEndEstimated:false };
let REWARDS          = [];
let OLD_SERIES       = [];

const TYPE_META = {
  start:    { label:'Start',           badgeClass:'badge-start',    iconBg:'rgba(107,122,150,0.2)' },
  crystals: { label:'Trophy Crystals', badgeClass:'badge-crystals', iconBg:'rgba(200,169,110,0.18)' },
  emote:    { label:'Emote',           badgeClass:'badge-emote',    iconBg:'rgba(251,191,36,0.2)' },
  framer:   { label:"Framer's Kit",    badgeClass:'badge-framer',   iconBg:'rgba(91,160,224,0.2)' },
  minion:   { label:'Minion',          badgeClass:'badge-minion',   iconBg:'rgba(74,222,128,0.2)' },
  mount:    { label:'Mount',           badgeClass:'badge-mount',    iconBg:'rgba(167,139,250,0.2)' },
  attire:   { label:'Attire Coffer',   badgeClass:'badge-attire',   iconBg:'rgba(251,146,60,0.2)' },
  fashion:  { label:'Fashion Acc.',    badgeClass:'badge-fashion',  iconBg:'rgba(244,114,182,0.2)' },
};

const ACT_AVG = { cc:800, fl:1250, rw:1000, dailyBonus:1250 };

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  LEVEL MATH
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

function xpToStartLevel(level) {
  if (level <= 1) return 0;
  const idx = level - 1;
  if (idx < LEVEL_THRESHOLDS.length) return LEVEL_THRESHOLDS[idx];
  return LEVEL_THRESHOLDS[LEVEL_THRESHOLDS.length - 1] + (idx - LEVEL_THRESHOLDS.length + 1) * EXTRA_LEVEL_COST;
}
function xpPerLevel(level) { return xpToStartLevel(level + 1) - xpToStartLevel(level); }

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  STATE
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

let S = { level:1, xp:0, goal:25, userStart:null, charName:null, charWorld:null, charLodestoneId:null, charAvatar:null, charPortrait:null, charClass:null, charClassLevel:null, charTitle:null, charFC:null };
let _viewingShare = false;    // true when displaying someone else's share link
let _cardBlob = null;         // holds the last generated character card blob
let _sharedSeriesData = null; // decoded past-series from a share link [{seriesNum,levelReached,msCount}]

// ── Cloud sync state (populated only when logged in via Discord) ──────
let _cloudUser  = null;  // { id, discordId, username, avatar } | null
let _cloudChars = [];    // array of server-side character saves

function encodeS(s, includeSd = false) {
  const p = new URLSearchParams();
  p.set('l', s.level); p.set('x', s.xp); p.set('g', s.goal);
  if (s.userStart)       p.set('us', s.userStart);
  if (s.charName)        p.set('cn', s.charName);
  if (s.charWorld)       p.set('cw', s.charWorld);
  if (s.charLodestoneId) p.set('cl', s.charLodestoneId);
  if (includeSd) { const sd = buildSeriesDataString(); if (sd) p.set('sd', sd); }
  return p.toString();
}
function decodeS(raw) {
  try {
    const p  = new URLSearchParams(raw);
    const lv = Math.max(1, parseInt(p.get('l')) || 1);
    const xp = Math.max(0, parseInt(p.get('x')) || 0);
    return {
      level:          lv,
      xp:             Math.min(xp, xpPerLevel(lv)-1),
      goal:           Math.max(1, parseInt(p.get('g')) || 25),
      userStart:      p.get('us') || null,
      charName:       p.get('cn') || null,
      charWorld:      p.get('cw') || null,
      charLodestoneId:p.get('cl') || null,
      charAvatar:     p.get('ca') || null,
    };
  } catch { return null; }
}
// Compact series-history encoder: positional, 2 base-36 chars per series.
// Each 2-char chunk = (levelReached-1)*10 + msCount + 1 (0="00"=not played).
// Series position implied (chunk 0 = Series 1, chunk 1 = Series 2, …).
// 20 series = max 40 chars; gaps use "00".
function buildSeriesDataString() {
  const ps = loadPS();
  if (!ps.length) return '';
  const maxNum = Math.max(...ps.map(e => e.seriesNum));
  const chunks = [];
  for (let n = 1; n <= maxNum; n++) {
    const e = ps.find(p => p.seriesNum === n);
    if (!e || e.levelReached <= 0) { chunks.push('00'); continue; }
    const code = (Math.min(50, e.levelReached) - 1) * 10 + Math.min(9, (e.itemsObtained || []).length) + 1;
    chunks.push(code.toString(36).padStart(2, '0'));
  }
  // strip trailing "not played" chunks
  while (chunks.length && chunks[chunks.length - 1] === '00') chunks.pop();
  return chunks.join('');
}
function decodeSeriesData(sd) {
  if (!sd || sd.length % 2 !== 0) return [];
  const result = [];
  for (let i = 0; i < sd.length; i += 2) {
    const code = parseInt(sd.slice(i, i + 2), 36);
    if (!code) continue; // 0 = not played
    const val = code - 1;
    result.push({ seriesNum: i / 2 + 1, levelReached: Math.floor(val / 10) + 1, msCount: val % 10 });
  }
  return result;
}

function persist() {
  history.replaceState(null, '', '#' + encodeS(S));
  if (!_viewingShare) {
    try { localStorage.setItem('ffxiv-tracker', encodeS(S)); } catch {}
  }
}
function loadPersisted() {
  const hash = location.hash.slice(1);
  if (hash) { const s = decodeS(hash); if (s) return s; }
  try {
    const st = localStorage.getItem('ffxiv-tracker');
    if (st) { const s = decodeS(st); if (s) return s; }
  } catch {}
  return null;
}

// Fetch portrait (and class) from Lodestone for a given ID, silently — used when loading a share link on a new device
async function fetchPortraitByLodestoneId(lodestoneId) {
  try {
    const resp = await fetchViaProxy('https://na.finalfantasyxiv.com/lodestone/character/' + lodestoneId + '/');
    if (!resp.ok) return;
    const html = await resp.text();
    const doc  = new DOMParser().parseFromString(html, 'text/html');
    const parsed = parseCharFromDoc(html, doc);
    if (parsed.portrait)          S.charPortrait   = parsed.portrait;
    if (parsed.activeClass && !S.charClass)      S.charClass      = parsed.activeClass;
    if (parsed.activeClassLevel && !S.charClassLevel) S.charClassLevel = parsed.activeClassLevel;
    if (parsed.charTitle && !S.charTitle)        S.charTitle      = parsed.charTitle;
    if (parsed.freeCompany && !S.charFC)         S.charFC         = parsed.freeCompany;
  } catch { /* best-effort */ }

  // Avatar (face thumbnail) is only reliably available on the search results page — fetch it if still missing
  if (!S.charAvatar && S.charName && S.charWorld) {
    try {
      const searchUrl = `https://na.finalfantasyxiv.com/lodestone/character/?q=${encodeURIComponent(S.charName)}&worldname=${encodeURIComponent(S.charWorld)}`;
      const searchResp = await fetchViaProxy(searchUrl);
      if (searchResp.ok) {
        const searchHtml = await searchResp.text();
        const searchDoc  = new DOMParser().parseFromString(searchHtml, 'text/html');
        for (const a of searchDoc.querySelectorAll('a[href*="/lodestone/character/"]')) {
          const m = a.getAttribute('href').match(/\/character\/(\d+)\//);
          if (m && m[1] === String(lodestoneId)) {
            const avatarEl = a.querySelector('img') || a.closest('li')?.querySelector('img');
            if (avatarEl) { S.charAvatar = avatarEl.getAttribute('src') || null; break; }
          }
        }
      }
    } catch { /* best-effort */ }
  }

  if (S.charPortrait || S.charAvatar || S.charClass) {
    if (!_viewingShare) saveCharExt();
    renderPlayerCard();
    renderCharDisplay();
  }
}

// Extended char data (portrait/class — not in URL, stored separately)
function saveCharExt() {
  try { localStorage.setItem('ffxiv-char-ext', JSON.stringify({ lodestoneId: S.charLodestoneId, portrait: S.charPortrait, avatar: S.charAvatar, cls: S.charClass, clsLv: S.charClassLevel, title: S.charTitle, fc: S.charFC })); } catch {}
}
function loadCharExt() {
  try { return JSON.parse(localStorage.getItem('ffxiv-char-ext') || 'null'); } catch { return null; }
}
function clearCharExt() {
  try { localStorage.removeItem('ffxiv-char-ext'); } catch {}
}

// Only an active, signed-in character may supply match history.
const XP_HIST_KEY = 'ffxiv-xp-history';
function seriesSnapshot() {
  if (_viewingShare || !_cloudUser || !S.charLodestoneId) return null;
  const row = _cloudChars.find(c => c.lodestoneId === S.charLodestoneId);
  return row?.plugin?.pvp?.series === CURRENT_SERIES.num ? row : null;
}


// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  COMPUTED STATS
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

function computeStats() {
  const totalXP    = xpToStartLevel(S.level) + S.xp;
  const goalXP     = xpToStartLevel(S.goal);
  const xpRemain   = Math.max(0, goalXP - totalXP);
  const seasonPct  = goalXP > 0 ? Math.min(100, (totalXP / goalXP) * 100) : 100;
  const levelPct   = xpPerLevel(S.level) > 0 ? Math.min(100, (S.xp / xpPerLevel(S.level)) * 100) : 0;

  const MS_DAY  = 86_400_000;
  const now     = Date.now();
  const psMs    = new Date(CURRENT_SERIES.patchStart).getTime();
  const peMs    = new Date(CURRENT_SERIES.patchEnd).getTime();
  const seriesD = Math.max(1, Math.round((peMs - psMs) / MS_DAY));
  const elapsed = Math.max(0, Math.floor((now - psMs) / MS_DAY));
  const daysLeft= Math.max(0, Math.ceil((peMs - now) / MS_DAY));
  const seriesPct = Math.min(100, (elapsed / seriesD) * 100);

  const startMs  = S.userStart ? new Date(S.userStart).getTime() : psMs;
  const trackDays= Math.max(1, Math.floor((now - startMs) / MS_DAY));
  const xpPerDay = totalXP > 0 ? Math.round(totalXP / trackDays) : null;
  const usingUserStart = !!S.userStart;

  const minXpPerDay = daysLeft > 0 && xpRemain > 0 ? Math.ceil(xpRemain / daysLeft) : null;

  let daysToGoal = null, finishDate = null;
  if (xpPerDay > 0) {
    daysToGoal = Math.ceil(xpRemain / xpPerDay);
    finishDate = new Date(now + daysToGoal * MS_DAY);
  }

  let makeIt = null;
  if (xpPerDay > 0) {
    if (xpRemain === 0)              makeIt = 'done';
    else if (daysToGoal <= daysLeft) makeIt = 'yes';
    else                             makeIt = 'no';
  }

  const nextReward  = REWARDS.find(r => r.level > S.level) || null;
  const nextSpecial = REWARDS.find(r => r.level > S.level && r.milestone) || null;
  const nextLvXP    = xpPerLevel(S.level) - S.xp;

  return { totalXP, goalXP, xpRemain, seasonPct, levelPct, elapsed, daysLeft, seriesPct, xpPerDay, usingUserStart, minXpPerDay, daysToGoal, finishDate, makeIt, nextReward, nextSpecial, nextLvXP };
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  FORMATTING
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

const fmt  = n => Number(n).toLocaleString();
const fmtD = d => d.toLocaleDateString('en-US', { month:'short', day:'numeric', year:'numeric' });
const fmtDS= s => new Date(s+'T12:00:00').toLocaleDateString('en-US', { month:'short', day:'numeric', year:'numeric' });
function estimatePatchEnd(patchStart) {
  const MS_DAY = 86_400_000;
  const targetMs = new Date(patchStart + 'T12:00:00').getTime() + 133 * MS_DAY;
  const dow = new Date(targetMs).getDay();
  const fwd = (2 - dow + 7) % 7;
  const bck = dow === 2 ? 0 : 7 - fwd;
  return new Date(targetMs + (fwd <= bck ? fwd : -bck) * MS_DAY).toISOString().split('T')[0];
}
function badgeHTML(type) { const m = TYPE_META[type] || TYPE_META.start; return `<span class="badge ${m.badgeClass}">${m.label}</span>`; }
function extractMilestones(rewards) {
  return (rewards || []).filter(r => r.milestone).map(r => ({ lv:r.level, type:r.type, icon:r.icon, name:r.name, imgUrl:r.imgUrl||null, demoUrl:r.demoUrl||null, desc:r.desc||'' }));
}
// parseCharFromDoc is provided by shared.js

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  RENDER
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

let _renderTimer = null;
function render() {
  if (_renderTimer) { clearTimeout(_renderTimer); _renderTimer = null; }
  _renderTimer = setTimeout(_renderImmediate, 80);
}
const settingsToggle = document.getElementById('settings-toggle');
const settingsBody = document.getElementById('progress-settings');
function expandSettings(open) {
  settingsBody.hidden = !open;
  settingsToggle.setAttribute('aria-expanded',String(open));
}
settingsToggle.addEventListener('click', () => expandSettings(settingsBody.hidden));

// Only reset the disclosure when the source changes, never during an XP refresh.
let managedCharacter;
function renderSettings(linked) {
  const id = linked?.lodestoneId ?? null;
  if (managedCharacter === id) return;
  managedCharacter = id;
  settingsToggle.hidden = !linked;
  document.getElementById('manual-heading').hidden = !!linked;
  expandSettings(!linked);
}

function _renderImmediate() {
  _renderTimer = null;
  const st = computeStats();
  const linked = seriesSnapshot();
  renderSettings(linked);
  const note = document.getElementById('series-plugin-status');
  note.hidden = !linked;
  if (linked) {
    const when = linked.syncedAt ? ' · ' + new Date(linked.syncedAt * 1000).toLocaleString() : '';
    const claimed = linked.plugin.pvp.claimed;
    note.textContent = 'Plugin progress' + when + (claimed != null ? ' · Rewards claimed through level ' + claimed : '');
  }
  document.getElementById('inp-level').readOnly = !!linked;
  document.getElementById('inp-xp').readOnly = !!linked;

  // Series timeline
  setText('banner-remain', st.daysLeft + (st.daysLeft === 1 ? ' day left' : ' days left'));
  setW('series-timeline-bar', st.seriesPct);
  setText('banner-start-label', fmtDS(CURRENT_SERIES.patchStart));
  const endLabel = (CURRENT_SERIES.patchEndEstimated ? '~' : '') + fmtDS(CURRENT_SERIES.patchEnd);
  setText('banner-end-label',   endLabel);
  setText('banner-pct-label', st.seriesPct.toFixed(1) + '% elapsed');

  // Progress bars
  setText('season-pct', st.seasonPct.toFixed(1)+'%');
  setW('season-bar', st.seasonPct);
  setText('season-xp-label', `${fmt(st.totalXP)} / ${fmt(st.goalXP)} XP`);
  setText('season-goal-label', `Goal: Lv. ${S.goal}`);
  setText('level-pct', st.levelPct.toFixed(1)+'%');
  setW('level-bar', st.levelPct);
  setText('lv-label', `Level ${S.level}`);
  setText('level-xp-label', `${fmt(S.xp)} / ${fmt(xpPerLevel(S.level))} XP`);
  setText('lv-next-label', `→ Level ${S.level+1}`);

  // Stats
  setText('s-total-xp',  fmt(st.totalXP));
  setText('s-xp-rem',    fmt(st.xpRemain));
  setText('s-xp-day',    st.xpPerDay !== null ? fmt(st.xpPerDay) : '—');
  setText('s-xp-day-label', st.usingUserStart ? 'Avg XP / Day (your start)' : 'Avg XP / Day (patch start)');
  setText('s-min-xp-day', st.minXpPerDay !== null ? fmt(st.minXpPerDay) : (st.xpRemain===0 ? '✓ Done!' : '—'));
  setText('s-days-left',  st.daysLeft + (st.daysLeft===1 ? ' day' : ' days'));
  setText('s-days-goal',  st.daysToGoal !== null ? st.daysToGoal + (st.daysToGoal===1 ? ' day' : ' days') : (st.xpRemain===0 ? '✓' : '—'));
  setText('s-completion', st.finishDate ? fmtD(st.finishDate) : (st.xpRemain===0 ? '✓ Done!' : '—'));

  const miEl = document.getElementById('s-make-it');
  if      (st.makeIt==='done') { miEl.textContent='🎉 Done!';       miEl.style.color='var(--green)'; }
  else if (st.makeIt==='yes')  { miEl.textContent='✓ On track!';    miEl.style.color='var(--green)'; }
  else if (st.makeIt==='no')   { miEl.textContent='⚠ Behind pace';  miEl.style.color='var(--red)'; }
  else                         { miEl.textContent='—';              miEl.style.color='var(--text-muted)'; }

  // Next level info
  setText('next-level-info', st.nextLvXP > 0
    ? `${fmt(st.nextLvXP)} XP to Level ${S.level+1}${st.nextSpecial ? ` · Next special: Lv.${st.nextSpecial.level} ${st.nextSpecial.name}` : ''}`
    : (st.xpRemain===0 ? '🎉 Goal reached!' : ''));

  renderUpcoming(st);
  renderRewards(st);
  renderCatchup(st);
  calcActivities(st);
  renderCharDisplay();
  renderPlayerCard();
  xpActivity.render(st);
}

function renderUpcoming(st) {
  const el = document.getElementById('upcoming-list');
  const upcoming = REWARDS.filter(r => r.level > S.level).slice(0, 5);
  if (!upcoming.length) { el.innerHTML = `<p style="color:var(--gold);font-size:13px;">🎉 All rewards earned for your goal!</p>`; return; }
  const totalXP = xpToStartLevel(S.level) + S.xp;
  el.innerHTML = upcoming.map((r, i) => {
    const isNext = i === 0;
    const xpNeed = Math.max(0, xpToStartLevel(r.level) - totalXP);
    const imgTag = r.imgUrl
      ? `<img src="${r.imgUrl}" alt="${r.name}" style="width:30px;height:30px;object-fit:contain;image-rendering:pixelated;flex-shrink:0;" onerror="this.outerHTML='<span style=\\'font-size:1.3rem;flex-shrink:0;\\'>${r.icon}</span>'">`
      : `<span style="font-size:1.3rem;flex-shrink:0;">${r.icon}</span>`;
    return `<div class="upcoming-item ${isNext ? 'is-next' : ''}">
      ${imgTag}
      <div style="flex:1;min-width:0;">
        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;"><span style="font-size:12px;font-weight:600;">Lv.${r.level}</span>${badgeHTML(r.type)}</div>
        <div style="font-size:11px;color:var(--text-muted);margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${r.name}</div>
      </div>
      <div style="text-align:right;white-space:nowrap;flex-shrink:0;">
        <div style="font-size:12px;font-weight:600;color:${isNext ? 'var(--gold)' : 'var(--text-muted)'};">${fmt(xpNeed)} XP</div>
        ${isNext ? `<div style="font-size:10px;color:var(--text-muted);">next up</div>` : ''}
      </div>
    </div>`;
  }).join('');
}

function renderRewards(st) {
  renderMilestoneCounter();
  const linked = seriesSnapshot()?.plugin.pvp;
  const grid   = document.getElementById('rewards-grid');
  const totalXP = xpToStartLevel(S.level) + S.xp;
  const nextLv  = REWARDS.find(r => r.level > S.level)?.level;
  grid.innerHTML = REWARDS.map(r => {
    const completed = r.level <= S.level;
    const earned = linked && r.level > 1 && r.level <= linked.level;
    const claim = earned ? (r.level <= linked.claimed ? 'Claimed' : 'Ready to claim') : '';
    const isGoal    = r.level === S.goal;
    const isNext    = r.level === nextLv;
    const xpNeed    = Math.max(0, xpToStartLevel(r.level) - totalXP);
    const m         = TYPE_META[r.type] || TYPE_META.start;
    const shortName = r.name.length > 22 ? r.name.slice(0, 20) + '…' : r.name;
    const imgOrEmoji = r.imgUrl
      ? `<img src="${r.imgUrl}" alt="${r.name}" class="reward-img" onerror="this.style.display='none';this.nextElementSibling.style.display='block'"><span class="reward-emoji" style="display:none;">${r.icon}</span>`
      : `<span class="reward-emoji">${r.icon}</span>`;
    return `<div class="reward-card tip-wrap ${completed ? 'completed' : 'locked'} ${isGoal ? 'is-goal' : ''} ${isNext ? 'is-next' : ''} ${r.milestone ? 'is-special' : ''}" ${r.milestone ? `onclick="openModal(${r.level})"` : ''}>
      <span class="reward-check">${claim === 'Ready to claim' ? '!' : '✓'}</span>
      <div style="padding:8px 0 6px;background:${m.iconBg};border-radius:6px;margin-bottom:6px;">${imgOrEmoji}</div>
      <div style="font-size:11px;font-weight:700;color:var(--gold);margin-bottom:4px;">LV.${r.level}</div>
      ${badgeHTML(r.type)}
      <div style="font-size:9.5px;color:var(--text-muted);margin-top:5px;line-height:1.3;">${shortName}</div>
      ${isGoal ? `<div style="font-size:9px;margin-top:3px;color:var(--gold);">⭐ Goal</div>` : ''}
      <div class="tip-box">
        <div class="font-cinzel" style="font-size:11px;color:var(--gold);margin-bottom:5px;">Level ${r.level}</div>
        <div style="font-weight:600;margin-bottom:4px;">${r.name}</div>
        <div style="color:var(--text-muted);font-size:11px;line-height:1.5;margin-bottom:6px;">${r.desc.slice(0,100)}${r.desc.length>100?'…':''}</div>
        ${badgeHTML(r.type)}
        <div style="margin-top:7px;font-size:11px;color:${completed ? 'var(--green)' : 'var(--text-muted)'};">${claim || (completed ? '✓ Unlocked' : `${fmt(xpNeed)} XP needed`)}</div>
      </div>
    </div>`;
  }).join('');
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  CATCH-UP SECTION
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

function renderCatchup(st) {
  const sec = document.getElementById('catchup-section');
  if (st.makeIt !== 'no' || !st.minXpPerDay || st.totalXP === 0) { sec.style.display = 'none'; return; }
  sec.style.display = 'block';

  const deficit = st.minXpPerDay - (st.xpPerDay || 0);
  setText('cu-min-xp',  fmt(st.minXpPerDay) + ' XP/day');
  setText('cu-cur-xp',  st.xpPerDay ? fmt(st.xpPerDay) + ' XP/day' : '—');
  setText('cu-deficit', '+' + fmt(Math.max(0, deficit)) + ' XP/day needed');

  const extraCC        = Math.max(0, Math.ceil(deficit / ACT_AVG.cc));
  const withFLnoBonus  = Math.max(0, Math.ceil((deficit - ACT_AVG.fl) / ACT_AVG.cc));
  const withFLandBonus = Math.max(0, Math.ceil((deficit - ACT_AVG.fl - ACT_AVG.dailyBonus) / ACT_AVG.cc));

  document.getElementById('cu-options').innerHTML = `
    <div class="catchup-option">
      ⚔ +${extraCC} CC/day <span class="catchup-xp">+${fmt(extraCC*ACT_AVG.cc)} XP</span>
    </div>
    <div class="catchup-option">
      ⚔ +1 FL (no bonus) + ${withFLnoBonus} CC
      <span class="catchup-xp">+${fmt(ACT_AVG.fl + withFLnoBonus*ACT_AVG.cc)} XP</span>
    </div>
    <div class="catchup-option" style="border-color:rgba(200,169,110,0.3);">
      ⭐ +1 FL (with daily bonus) + ${withFLandBonus} CC
      <span class="catchup-xp" style="color:var(--gold);">+${fmt(ACT_AVG.fl+ACT_AVG.dailyBonus+withFLandBonus*ACT_AVG.cc)} XP</span>
    </div>`;
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  PORTRAIT BG / SPARKLINE / MILESTONE COUNTER / CONFETTI
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

const showSeriesPortrait = trackerPortrait(document.getElementById('series-portrait'));
function renderPlayerCard() {
  setText('series-character-label', S.charName ? 'Manage character' : 'Link your character');
  setText('series-title', S.charTitle || (_viewingShare ? 'Shared progress' : 'PvP Series'));
  setText('series-player', S.charName || 'Your progress');
  setText('series-world', [S.charWorld, S.charClass, S.charClassLevel && 'Lv. ' + S.charClassLevel].filter(Boolean).join(' · '));
  setText('series-level', 'Series level ' + S.level);
  showSeriesPortrait(_viewingShare ? null : _cloudUser, S.charLodestoneId, S.charName, S.charPortrait, S.charAvatar);
}

function renderMilestoneCounter() {
  const el = document.getElementById('milestone-counter-wrap');
  if (!el || !REWARDS.length) return;
  const milestones = REWARDS.filter(r => r.milestone);
  if (!milestones.length) { el.style.display = 'none'; return; }
  const unlocked = milestones.filter(r => r.level <= S.level).length;
  const linked = seriesSnapshot();
  const ready = linked ? milestones.filter(r => r.level <= linked.plugin.pvp.level && r.level > linked.plugin.pvp.claimed).length : 0;
  const total    = milestones.length;
  const pct      = Math.round((unlocked / total) * 100);
  el.style.display = 'block';
  el.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:5px;">
      <span style="font-size:11px;color:var(--text-muted);letter-spacing:0.04em;">Milestones Unlocked${linked ? ' · ' + ready + ' ready to claim' : ''}</span>
      <span style="font-size:12px;font-weight:700;color:var(--gold);">${unlocked} / ${total}</span>
    </div>
    <div class="progress-track" style="height:5px;margin-bottom:0;">
      <div class="progress-fill" style="width:${pct}%;background:var(--gold);"></div>
    </div>`;
}

let confettiActive = false;
function fireConfetti() {
  if (confettiActive) return;
  const canvas = document.getElementById('confetti-canvas');
  if (!canvas) return;
  canvas.width  = window.innerWidth;
  canvas.height = window.innerHeight;
  canvas.style.display = 'block';
  const ctx     = canvas.getContext('2d');
  confettiActive = true;
  const colors  = ['#c8a96e','#f0c040','#4ade80','#5ba0e0','#a78bfa','#fb923c','#f472b6','#fff'];
  const parts   = Array.from({length: 130}, () => ({
    x:    Math.random() * canvas.width,
    y:    Math.random() * canvas.height - canvas.height,
    w:    5 + Math.random() * 7,
    h:    3 + Math.random() * 4,
    col:  colors[Math.floor(Math.random() * colors.length)],
    vy:   2 + Math.random() * 3,
    vx:   (Math.random() - 0.5) * 2,
    rot:  Math.random() * Math.PI * 2,
    rotV: (Math.random() - 0.5) * 0.15,
  }));
  const end = Date.now() + 4000;
  function frame() {
    if (Date.now() > end) { canvas.style.display = 'none'; confettiActive = false; return; }
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    for (const p of parts) {
      p.x += p.vx; p.y += p.vy; p.rot += p.rotV;
      if (p.y > canvas.height) { p.y = -10; p.x = Math.random() * canvas.width; }
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = p.col;
      ctx.fillRect(-p.w/2, -p.h/2, p.w, p.h);
      ctx.restore();
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  ACTIVITY CALCULATOR
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

function calcActivities(st) {
  const cc  = Math.max(0, parseInt(document.getElementById('c-cc').value) || 0);
  const fl  = Math.max(0, parseInt(document.getElementById('c-fl').value) || 0);
  const rw  = Math.max(0, parseInt(document.getElementById('c-rw').value) || 0);
  const bonus   = fl > 0 ? ACT_AVG.dailyBonus : 0;
  const dailyXP = cc*ACT_AVG.cc + fl*ACT_AVG.fl + rw*ACT_AVG.rw + bonus;

  if (!st) st = computeStats();
  const out = document.getElementById('calc-output');

  if (dailyXP === 0) { out.innerHTML = `<p style="font-size:12px;color:var(--text-muted);">Enter match counts above.</p>`; return; }

  const daysNeeded = st.xpRemain > 0 ? Math.ceil(st.xpRemain / dailyXP) : 0;
  const finish     = new Date(Date.now() + daysNeeded * 86_400_000);
  const minXP      = st.minXpPerDay;
  const meetsMin   = minXP ? dailyXP >= minXP : null;
  const flDailies  = st.daysLeft;

  out.innerHTML = `
    <div style="background:rgba(255,255,255,0.025);border:1px solid var(--border);border-radius:6px;padding:12px;font-size:12px;">
      <div style="display:flex;justify-content:space-between;margin-bottom:5px;">
        <span style="color:var(--text-muted);">Daily XP</span>
        <span style="font-weight:600;color:var(--gold);">${fmt(dailyXP)}</span>
      </div>
      ${bonus > 0 ? `<div style="display:flex;justify-content:space-between;margin-bottom:5px;"><span style="color:var(--text-muted);">  ↳ incl. frontline daily bonus</span><span style="color:var(--gold);">+${fmt(bonus)}</span></div>` : ''}
      ${minXP ? `<div style="display:flex;justify-content:space-between;margin-bottom:5px;">
        <span style="color:var(--text-muted);">Min needed/day</span>
        <span style="font-weight:600;color:${meetsMin ? 'var(--green)' : 'var(--red)'};">${fmt(minXP)} ${meetsMin ? '✓' : '✗'}</span>
      </div>` : ''}
      <div style="display:flex;justify-content:space-between;margin-bottom:${daysNeeded > 0 ? 5 : 0}px;">
        <span style="color:var(--text-muted);">Days to goal</span>
        <span style="font-weight:600;">${daysNeeded > 0 ? daysNeeded : '✓ Done!'}</span>
      </div>
      ${daysNeeded > 0 ? `
      <div style="display:flex;justify-content:space-between;margin-bottom:8px;">
        <span style="color:var(--text-muted);">Est. finish</span>
        <span style="font-weight:600;color:var(--green);">${fmtD(finish)}</span>
      </div>
      <hr style="border:none;border-top:1px solid var(--border);margin-bottom:8px;">
      <div style="color:var(--text-muted);line-height:2;">
        <div>Frontline dailies left in series: <strong style="color:var(--text);">${flDailies}</strong> (+${fmt(flDailies*ACT_AVG.dailyBonus)} potential bonus XP)</div>
        ${cc > 0 ? `<div>${fmt(cc*daysNeeded)} total CC matches</div>` : ''}
        ${fl > 0 ? `<div>${fmt(fl*daysNeeded)} total Frontline runs</div>` : ''}
        ${rw > 0 ? `<div>${fmt(rw*daysNeeded)} total Rival Wings runs</div>` : ''}
      </div>` : ''}
    </div>`;
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  MODAL
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

function openItemModal({ name, type, icon, imgUrl, demoUrl, desc, titleText, xpHtml }) {
  const imgEl = document.getElementById('modal-img'), emojiEl = document.getElementById('modal-emoji');
  if (imgUrl) {
    imgEl.src = imgUrl; imgEl.style.display = 'block'; emojiEl.style.display = 'none';
    imgEl.onerror = () => { imgEl.style.display = 'none'; emojiEl.textContent = icon; emojiEl.style.display = 'block'; };
  } else { imgEl.style.display = 'none'; emojiEl.textContent = icon; emojiEl.style.display = 'block'; }
  setText('modal-level', titleText || '');
  setText('modal-name',  name);
  document.getElementById('modal-badge-wrap').innerHTML = badgeHTML(type);
  setText('modal-desc',  desc || '');
  const xpEl = document.getElementById('modal-xp-info');
  if (xpHtml) { xpEl.innerHTML = xpHtml; xpEl.style.display = 'block'; } else { xpEl.style.display = 'none'; }
  const demoEl = document.getElementById('modal-demo');
  demoEl.innerHTML = '';
  if (demoUrl) {
    const vid = ytId(demoUrl);
    if (vid) {
      demoEl.innerHTML = `
        <div class="demo-thumb-wrap" onclick="playYtEmbed(this,'${vid}')" title="Click to play">
          <img class="demo-thumb" src="https://img.youtube.com/vi/${vid}/hqdefault.jpg" alt="Preview" onerror="this.parentElement.style.display='none'">
        </div>
        <a href="${demoUrl}" target="_blank" rel="noopener" class="demo-btn">▶ Watch on YouTube</a>`;
    } else {
      demoEl.innerHTML = `<a href="${demoUrl}" target="_blank" rel="noopener" class="demo-btn">▶ View Item Preview</a>`;
    }
  }
  document.getElementById('modal-card').classList.toggle('has-video', !!(demoUrl && ytId(demoUrl)));
  document.getElementById('modal-overlay').classList.add('open');
  document.addEventListener('keydown', modalEscHandler);
}

function openModal(level) {
  const r = REWARDS.find(r => r.level === level); if (!r) return;
  const totalXP   = xpToStartLevel(S.level) + S.xp;
  const xpNeed    = Math.max(0, xpToStartLevel(r.level) - totalXP);
  const completed = r.level <= S.level;
  const xpHtml    = completed
    ? `<span style="color:var(--green);">✓ Unlocked</span> — You've earned this reward!`
    : `<span style="color:var(--text-muted);">XP needed: </span><strong style="color:var(--gold);">${fmt(xpNeed)} XP</strong> <span style="color:var(--text-muted);">(reach Level ${r.level})</span>`;
  openItemModal({ name:r.name, type:r.type, icon:r.icon, imgUrl:r.imgUrl, demoUrl:r.demoUrl||null, desc:r.desc, titleText:`${CURRENT_SERIES.name} · Level ${r.level} Reward`, xpHtml });
}

function ytId(url) {
  if (!url) return null;
  const m = url.match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?v=|embed\/|shorts\/))([A-Za-z0-9_-]{11})/);
  return m ? m[1] : null;
}
function playYtEmbed(el, vid) {
  const wrap = document.createElement('div');
  wrap.className = 'demo-iframe-wrap';
  wrap.innerHTML = `<iframe src="https://www.youtube.com/embed/${vid}?autoplay=1&rel=0" frameborder="0" allow="autoplay; encrypted-media; fullscreen" allowfullscreen class="demo-iframe"></iframe>`;
  el.replaceWith(wrap);
}
function closeModal() {
  const iframe = document.querySelector('#modal-demo .demo-iframe');
  if (iframe) iframe.src = '';
  document.getElementById('modal-card').classList.remove('has-video');
  document.getElementById('modal-overlay').classList.remove('open');
  document.removeEventListener('keydown', modalEscHandler);
}
function maybeCloseModal(e) { if (e.target === document.getElementById('modal-overlay')) closeModal(); }
function modalEscHandler(e) { if (e.key === 'Escape') closeModal(); }

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  PAST SEASONS (localStorage — browser-only)
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

const PSK = 'ffxiv-past-seasons';
function loadPS() { try { return JSON.parse(localStorage.getItem(PSK) || '[]'); } catch { return []; } }
function savePS(arr) { try { localStorage.setItem(PSK, JSON.stringify(arr)); } catch {} }

function recordPastSeason(num) {
  const lvInput = document.getElementById('rec-lv-' + num);
  const lv = Math.max(1, parseInt(lvInput?.value) || 0);
  if (!lv) { lvInput?.focus(); return; }
  const old = OLD_SERIES.find(s => s.num === num);
  const ms  = old?.milestones || extractMilestones(old?.rewards);
  const obtained = ms.filter(m => {
    const cb = document.getElementById(`rec-ms-${num}-${m.lv}`);
    return cb?.checked;
  }).map(m => m.lv);
  const arr = loadPS();
  arr.push({
    seriesNum:     num,
    name:          old?.name || 'Series ' + num,
    patch:         old?.patch || '',
    patchStart:    old?.start || old?.patchStart || '',
    patchEnd:      old?.end   || old?.patchEnd   || '',
    levelReached:  lv,
    xpInLevel:     0,
    goalLevel:     25,
    savedAt:       new Date().toISOString().split('T')[0],
    rewards:       old?.rewards || null,
    milestones:    ms,
    itemsObtained: obtained,
  });
  savePS(arr);
  renderDataTab();
  showToast(`Series ${num} progress saved!`);
}

function deletePastSeason(num) {
  if (!confirm(`Remove Series ${num} from history?`)) return;
  savePS(loadPS().filter(s => s.seriesNum !== num));
  renderDataTab();
}

function editPastSeason(num) {
  const arr = loadPS();
  const s   = arr.find(s => s.seriesNum === num); if (!s) return;
  const lvl = prompt(`Edit level reached for ${s.name}:`, s.levelReached);
  if (lvl === null) return;
  const parsed = Math.max(1, parseInt(lvl) || 1);
  s.levelReached = parsed; s.xpInLevel = 0;
  savePS(arr);
  renderDataTab();
}

function toggleItemObtained(seriesNum, lv) {
  const arr = loadPS();
  const s   = arr.find(s => s.seriesNum === seriesNum); if (!s) return;
  if (!s.itemsObtained) s.itemsObtained = [];
  const idx = s.itemsObtained.indexOf(lv);
  const nowCollected = idx < 0;
  if (idx >= 0) s.itemsObtained.splice(idx, 1); else s.itemsObtained.push(lv);
  savePS(arr);
  // Update card visual
  const card = document.getElementById(`ms-card-${seriesNum}-${lv}`);
  if (card) {
    card.classList.toggle('is-collected', nowCollected);
    const badge = card.querySelector('.ms-collected-badge');
    if (nowCollected && !badge) {
      const b = document.createElement('div');
      b.className = 'ms-collected-badge';
      b.textContent = '✓';
      card.insertBefore(b, card.firstChild);
    } else if (!nowCollected && badge) {
      badge.remove();
    }
    card.title = nowCollected ? `${card.dataset.name || ''} — click to mark uncollected` : `${card.dataset.name || ''} — click to mark collected`;
  }
  const ms     = s.milestones || [];
  const col    = s.itemsObtained.filter(l => ms.some(m => m.lv === l)).length;
  const summEl = document.getElementById('ps-summary-' + seriesNum);
  if (summEl) summEl.textContent = ms.length ? `${col}/${ms.length} milestones collected` : 'no milestone data';
}

function toggleRecMs(seriesNum, lv) {
  const cb   = document.getElementById(`rec-ms-${seriesNum}-${lv}`);
  if (!cb) return;
  cb.checked = !cb.checked;
  const card = document.getElementById(`ms-card-${seriesNum}-${lv}`);
  if (card) {
    card.classList.toggle('is-collected', cb.checked);
    const badge = card.querySelector('.ms-collected-badge');
    if (cb.checked && !badge) {
      const b = document.createElement('div');
      b.className = 'ms-collected-badge';
      b.textContent = '✓';
      card.insertBefore(b, card.firstChild);
    } else if (!cb.checked && badge) {
      badge.remove();
    }
  }
}

function autoRecMs(seriesNum, value) {
  const lv = parseInt(value);
  document.querySelectorAll(`[id^="rec-ms-${seriesNum}-"]`).forEach(cb => {
    const parts       = cb.id.split('-');
    const msLv        = parseInt(parts[parts.length - 1]);
    const shouldCheck = !isNaN(lv) && msLv <= lv;
    if (cb.checked === shouldCheck) return;
    cb.checked = shouldCheck;
    const card = document.getElementById(`ms-card-${seriesNum}-${msLv}`);
    if (!card) return;
    card.classList.toggle('is-collected', shouldCheck);
    const badge = card.querySelector('.ms-collected-badge');
    if (shouldCheck && !badge) {
      const b = document.createElement('div');
      b.className = 'ms-collected-badge';
      b.textContent = '✓';
      card.insertBefore(b, card.firstChild);
    } else if (!shouldCheck && badge) {
      badge.remove();
    }
  });
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  USER ACTIONS
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

function applyProgress() {
  const level = Math.max(1, parseInt(document.getElementById('inp-level').value) || 1);
  const xp    = Math.max(0, parseInt(document.getElementById('inp-xp').value) || 0);
  const goal  = Math.max(1, parseInt(document.getElementById('inp-goal').value) || 25);
  const us    = document.getElementById('inp-user-start').value || null;
  const cn    = document.getElementById('inp-char-name').value.trim() || null;
  // Read world from select first, fall back to custom text input
  const wSel  = document.getElementById('inp-char-world');
  const wCustom = document.getElementById('inp-char-world-custom');
  let cw = null;
  if (wSel && wSel.value && wSel.value !== '__custom__') {
    cw = wSel.value;
  } else if (wCustom && wCustom.value.trim()) {
    cw = wCustom.value.trim();
  }
  const maxXP    = xpPerLevel(level) - 1;
  const prevLevel = S.level;
  if (xp > maxXP) showToast(`XP capped at ${fmt(maxXP)} for Level ${level}`);
  S = {
    level, xp: Math.min(xp, maxXP), goal, userStart: us,
    charName: cn, charWorld: cw,
    charLodestoneId: S.charLodestoneId, charAvatar: S.charAvatar,
    charPortrait: S.charPortrait, charClass: S.charClass, charClassLevel: S.charClassLevel,
    charTitle: S.charTitle, charFC: S.charFC,
  };
  xpActivity.record();
  _viewingShare = false;
  persist(); render(); showToast('Progress updated!');
  if (level >= goal && prevLevel < goal) fireConfetti();
  saveToCloud();
}

function shareURL() {
  const url = location.origin + location.pathname + '#' + encodeS(S, true) + '&sh=1';
  navigator.clipboard.writeText(url).then(() => showToast('Share link copied! 📋')).catch(() => prompt('Copy this link:', url));
}

function loadOwnProgress() {
  let ownRaw = null;
  try { ownRaw = localStorage.getItem('ffxiv-tracker'); } catch {}
  const ownState = ownRaw ? decodeS(ownRaw) : null;
  if (!ownState) { showToast('No saved progress found.'); return; }
  _viewingShare = false;
  _sharedSeriesData = null;
  S = ownState;
  document.getElementById('inp-level').value     = S.level;
  document.getElementById('inp-xp').value        = S.xp;
  document.getElementById('inp-goal').value       = S.goal;
  document.getElementById('inp-user-start').value = S.userStart || '';
  document.getElementById('inp-char-name').value  = S.charName || '';
  syncWorldSelectFromState();
  const ext = loadCharExt();
  if (ext && ext.lodestoneId && ext.lodestoneId === S.charLodestoneId) {
    S.charPortrait    = ext.portrait || null;
    S.charAvatar      = ext.avatar   || S.charAvatar || null;
    S.charClass       = ext.cls      || null;
    S.charClassLevel  = ext.clsLv    || null;
  }
  history.replaceState(null, '', '#' + encodeS(S));
  const banner = document.getElementById('share-view-banner');
  if (banner) banner.style.display = 'none';
  render();
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  CHARACTER CARD GENERATOR
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

// Capture the character and theme together before any asynchronous image loads.
async function renderSeriesCard(player, stats, series, milestones) {
  const style = getComputedStyle(document.body);
  const color = name => style.getPropertyValue('--'+name).trim();
  const bg = color('bg'), panel = color('card'), ink = color('text');
  const accent = color('series-ink'), gold = color('gold');
  const scene = color('card-scene-original').match(/url\(["']?([^"')]+)/)?.[1];

  async function load(url, proxy = false) {
    if (!url) return null;
    try {
      const blob = url instanceof Blob ? url : await (await (proxy ? fetchViaProxy(url) : fetch(url))).blob();
      return await createImageBitmap(blob);
    } catch { return null; }
  }

  async function portrait() {
    const account = _cloudUser?.discordId || _cloudUser?.id || _cloudUser?.username;
    if (!_viewingShare && account && player.charLodestoneId) {
      const saved = await portraitStorage([account,player.charLodestoneId]).catch(() => null);
      const image = await load(saved?.file);
      if (image) return {image, position:saved.position.split(' ').map(n=>parseFloat(n)/100)};
    }
    const standing = await load(player.charPortrait,true);
    if (standing) return {image:standing,position:[.5,.15],standing:true};
    return {image:await load(player.charAvatar,true)};
  }

  const [face,landscape,icons] = await Promise.all([
    portrait(),load(scene),Promise.all(milestones.map(r => load(r.imgUrl))),
    document.fonts.ready
  ]);
  const canvas = document.createElement('canvas');
  const w = 1000, h = 540, left = 350;
  canvas.width = w*2;
  canvas.height = h*2;
  const ctx = canvas.getContext('2d');
  ctx.scale(2,2);
  ctx.imageSmoothingQuality = 'high';

  function box(x,y,width,height,radius,fill,opacity=1) {
    ctx.globalAlpha = opacity;
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.roundRect(x,y,width,height,radius);
    ctx.fill();
    ctx.globalAlpha = 1;
  }
  function label(value,x,y,size,fill=ink,align='left',width=580,weight=600,family='Inter, sans-serif') {
    ctx.font = weight+' '+size+'px '+family;
    ctx.fillStyle = fill;
    ctx.textAlign = align;
    ctx.fillText(value,x,y,width);
  }
  function cover(image,x,y,width,height,[px,py]=[.5,.5]) {
    const scale = Math.max(width/image.width,height/image.height);
    const iw = image.width*scale, ih = image.height*scale;
    ctx.drawImage(image,x+(width-iw)*px,y+(height-ih)*py,iw,ih);
    image.close();
  }

  box(0,0,w,h,0,bg);
  if (landscape) cover(landscape,0,0,w,h);
  box(0,0,w,h,0,accent,.14);
  const shade = ctx.createLinearGradient(0,0,0,h);
  shade.addColorStop(0,'#070d2055');
  shade.addColorStop(.4,'#070d2022');
  shade.addColorStop(.73,'#070d20db');
  shade.addColorStop(1,'#070d20fa');
  box(0,0,w,h,0,shade);
  box(left,0,w-left,h,0,bg,.96);
  const center = left/2;
  const white = '#ffffff', pale = '#e1e8fa';
  function identity(value,y,size,fill=white,family) {
    label(value,center,y,size,fill,'center',310,600,family);
  }
  const serif = 'Cinzel, Georgia, serif';
  box(99,26,152,30,15,'#091125',.78);
  identity('✦  A E T H E R L O G',46,12,white,serif);
  // Match the dashboard's square crop and standing portrait transform.
  box(63,81,224,224,112,white,.7);
  box(65,83,220,220,110,'#10192b');
  if (face.image) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(center,193,106,0,Math.PI*2);
    ctx.clip();
    ctx.translate(69,87);
    if (face.standing) {
      ctx.translate(106,212*.11);
      ctx.scale(3.65,3.65);
      ctx.translate(-106,-212*.11);
    }
    cover(face.image,0,0,212,212,face.position);
    ctx.restore();
  } else {
    const initials = player.charName?.split(/\s+/).map(part=>part[0]).join('').slice(0,2);
    identity(initials || '✦',218,72,pale,serif);
  }
  if (player.charTitle) identity(player.charTitle,339,14,pale);
  identity(player.charName || 'My PvP Series',378,27,white,serif);
  const job = player.charClass && player.charClass + (player.charClassLevel ? ' Lv. '+player.charClassLevel : '');
  identity([player.charWorld,job].filter(Boolean).join('   ·   '),407,16,pale);
  if (player.charFC) identity('‹ '+player.charFC+' ›',434,14,pale);
  identity('FINAL FANTASY XIV',491,13,white,serif);
  identity('Imagery © SQUARE ENIX',511,11,pale);

  const done = stats.xpRemain === 0;
  const status = done ? 'Goal reached' : !stats.daysLeft ? 'Series ended' :
    stats.makeIt === 'yes' ? 'On track' : stats.makeIt === 'no' ? 'Behind pace' : 'Starting out';
  const tone = done || status === 'On track' ? color('green') : status === 'Behind pace' ? color('red') : accent;
  label('P V P    /    '+series.name.toUpperCase(),385,49,15,accent,'left',380);
  box(825,25,140,36,18,tone,.14);
  label(status,895,48,15,tone,'center',126);
  label('Level '+player.level,385,112,38,ink,'left',250,700,serif);
  label('Goal  ·  Lv. '+player.goal,965,108,19,ink,'right');
  box(385,134,580,15,8,ink,.13);
  const length = 580*stats.seasonPct/100;
  if (length > 0) box(385,134,length,15,8,done ? tone : accent);
  label(fmt(stats.totalXP)+' / '+fmt(stats.goalXP)+' XP',385,180,17);
  label(stats.seasonPct.toFixed(1)+'%',965,180,18,accent,'right');

  const metrics = [
    ['XP TO GOAL',fmt(stats.xpRemain)],
    ['XP / DAY NEEDED',stats.minXpPerDay ? fmt(stats.minXpPerDay) : done ? '0' : '—'],
    ['DAYS LEFT',String(stats.daysLeft)]
  ];
  metrics.forEach(([title,value],i) => {
    const x = 385+i*197;
    box(x,207,186,86,14,panel);
    box(x,207,186,86,14,accent,.08);
    label(title,x+93,235,12,ink,'center');
    label(value,x+93,272,26,accent,'center',170,700);
  });
  label('MILESTONE REWARDS',385,337,14,gold);
  label(milestones.filter(r=>r.level<=player.level).length+' / '+milestones.length+' earned',965,337,14,ink,'right');
  milestones.forEach((reward,i) => {
    const slot = 590/milestones.length;
    const x = 385+i*slot, mid = x+(slot-10)/2;
    const earned = reward.level <= player.level;
    box(x,353,slot-10,106,13,earned ? gold : ink,earned ? .13 : .05);
    ctx.globalAlpha = earned ? 1 : .45;
    if (icons[i]) {
      ctx.drawImage(icons[i],mid-26,365,52,52);
      icons[i].close();
    } else label(reward.icon || '✦',mid,404,30,ink,'center');
    ctx.globalAlpha = 1;
    label((earned ? '✓  ' : '')+'Lv. '+reward.level,mid,444,15,earned ? gold : ink,'center',slot-14);
  });
  const next = stats.nextSpecial;
  label(next ? 'Next  ·  '+next.name : 'All milestones reached',385,503,14,ink,'left',350);
  label((series.patchEndEstimated ? 'Est. end  ' : 'Ends  ')+fmtDS(series.patchEnd),965,503,14,accent,'right',215);
  return new Promise(resolve => canvas.toBlob(resolve,'image/png'));
}

let cardFileName;
async function generateCharCard() {
  const btn = document.getElementById('btn-char-card');
  if (btn.disabled) return;
  btn.disabled = true;
  btn.querySelector('span').textContent = 'Generating…';
  try {
    const player = {...S};
    const blob = await renderSeriesCard(player,computeStats(),CURRENT_SERIES,REWARDS.filter(r=>r.milestone));
    if (!blob) throw new Error('PNG unavailable');
    closeCardPreview();
    _cardBlob = blob;
    cardFileName = 'Aetherlog-Series-'+(player.charName || 'progress').replace(/[^\p{L}\p{N}-]+/gu,'-')+'.png';
    document.getElementById('card-preview-img').src = URL.createObjectURL(blob);
    document.getElementById('card-preview-overlay').style.display = 'flex';
  } catch {
    showToast('Could not create the card. Please try again.');
  } finally {
    btn.disabled = false;
    btn.querySelector('span').textContent = 'Create Character Card';
  }
}

function closeCardPreview(e) {
  if (e && e.target.id !== 'card-preview-overlay') return;
  const overlay = document.getElementById('card-preview-overlay');
  const img = document.getElementById('card-preview-img');
  if (img && img.src.startsWith('blob:')) URL.revokeObjectURL(img.src);
  if (img) img.src = '';
  overlay.style.display = 'none';
  _cardBlob = null;
}

function downloadCardImage() {
  if (!_cardBlob) return;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(_cardBlob);
  a.download = cardFileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

async function copyCardImage() {
  if (!_cardBlob) return;
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': _cardBlob })]);
    showToast('Card image copied to clipboard! 📋');
  } catch {
    showToast('Clipboard copy not supported here — use Download or right-click → Save.');
  }
}

function resetAll() {
  if (!confirm('Reset all progress? Character info will also be cleared.')) return;
  S = { level:1, xp:0, goal:25, userStart:null, charName:null, charWorld:null, charLodestoneId:null, charAvatar:null, charPortrait:null, charClass:null, charClassLevel:null, charTitle:null, charFC:null };
  clearCharExt();
  document.getElementById('inp-level').value      = '1';
  document.getElementById('inp-xp').value         = '0';
  document.getElementById('inp-goal').value        = '25';
  document.getElementById('inp-user-start').value  = '';
  document.getElementById('inp-char-name').value   = '';
  const wSel = document.getElementById('inp-char-world');
  if (wSel) wSel.value = '';
  const wCustom = document.getElementById('inp-char-world-custom');
  if (wCustom) wCustom.value = '';
  const lookupResult = document.getElementById('char-lookup-result');
  if (lookupResult) lookupResult.innerHTML = '';
  _viewingShare = false;
  persist(); render(); showToast('Progress reset.');
}

function clearCharacter() {
  S.charName = null; S.charWorld = null; S.charLodestoneId = null; S.charAvatar = null;
  S.charPortrait = null; S.charClass = null; S.charClassLevel = null; S.charTitle = null; S.charFC = null;
  clearCharExt();
  document.getElementById('inp-char-name').value = '';
  const wSel = document.getElementById('inp-char-world');
  if (wSel) wSel.value = '';
  const wCustom = document.getElementById('inp-char-world-custom');
  if (wCustom) wCustom.value = '';
  const lookupResult = document.getElementById('char-lookup-result');
  if (lookupResult) lookupResult.innerHTML = '';
  persist(); render(); renderPlayerCard(); renderCharSwitcher();
}

function setCharacterDetails(open) {
  document.querySelector('.char-card-section').classList.toggle('open',open);
  document.querySelector('.char-card-header').setAttribute('aria-expanded',String(open));
}

function renderCharDisplay() {
  const el = document.getElementById('char-display');
  if (!el) return;
  if (!S.charName) { renderCharBadge(el, null, ''); return; }
  const charObj = {
    name:            S.charName,
    world:           S.charWorld,
    lodestoneId:     S.charLodestoneId,
    avatarUrl:       S.charAvatar,
    activeClass:     S.charClass,
    activeClassLevel:S.charClassLevel,
    charTitle:       S.charTitle,
    freeCompany:     S.charFC,
  };
  const refreshBtn = `<button id="char-refresh-btn" class="btn btn-ghost" style="padding:1px 6px;font-size:10px;" title="Re-fetch from Lodestone" onclick="_seriesRefreshChar()">↻</button>`;
  const clearBtn   = `<button class="btn btn-ghost" style="padding:1px 6px;font-size:10px;" onclick="clearCharacter()">✕</button>`;
  renderCharBadge(el, charObj, refreshBtn + clearBtn);
}

function _seriesRefreshChar() {
  const nameInput = document.getElementById('inp-char-name');
  const wSel      = document.getElementById('inp-char-world');
  if (nameInput && S.charName) nameInput.value = S.charName;
  if (wSel && S.charWorld) {
    const opts = Array.from(wSel.options).map(o => o.value);
    if (opts.includes(S.charWorld)) { wSel.value = S.charWorld; onWorldSelectChange(); }
  }
  setCharacterDetails(true);
  lookupCharacter(true);
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  CHARACTER WORLD SELECT HELPERS
// WORLD_DATA, buildWorldSelect(selectId) are in shared.js
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

function syncWorldSelectFromState() {
  const sel = document.getElementById('inp-char-world');
  const customInput = document.getElementById('inp-char-world-custom');
  if (!sel || !S.charWorld) return;
  const opts = Array.from(sel.options).map(o => o.value);
  if (opts.includes(S.charWorld)) {
    sel.value = S.charWorld;
  } else {
    sel.value = '__custom__';
    if (customInput) customInput.value = S.charWorld;
  }
  onWorldSelectChange();
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  LODESTONE CHARACTER LOOKUP (via CORS proxy)
// CHAR_CACHE_KEY, CHAR_CACHE_TTL, loadCharCache, saveCharCache
// are provided by shared-character.js
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

function getWorldVal() {
  const wSel    = document.getElementById('inp-char-world');
  const wCustom = document.getElementById('inp-char-world-custom');
  if (wSel && wSel.value && wSel.value !== '__custom__') return wSel.value;
  if (wCustom && wCustom.value.trim()) return wCustom.value.trim();
  return '';
}

function onWorldSelectChange() {
  const btn = document.getElementById('btn-char-lookup');
  const hint = btn && btn.nextElementSibling;
  const hasWorld = !!getWorldVal();
  if (btn) btn.disabled = !hasWorld;
  if (hint) hint.style.display = hasWorld ? 'none' : '';
  // Also handle showing/hiding custom input (mirrors buildWorldSelect logic)
  const wSel = document.getElementById('inp-char-world');
  const customWrap = document.getElementById('char-world-custom-wrap');
  if (wSel && customWrap) {
    customWrap.style.display = (wSel.value === '__custom__') ? 'block' : 'none';
  }
}

async function lookupCharacter(forceRefresh = false) {
  const nameVal  = document.getElementById('inp-char-name').value.trim();
  const worldVal = getWorldVal();
  const resultEl = document.getElementById('char-lookup-result');

  if (!nameVal) { resultEl.innerHTML = `<span style="color:var(--text-muted);font-size:12px;">Enter a character name first.</span>`; return; }
  if (!worldVal) { resultEl.innerHTML = `<span style="color:var(--text-muted);font-size:12px;">Select a Home World first.</span>`; return; }

  const cacheKey = `${nameVal.toLowerCase()}|${worldVal.toLowerCase()}`;
  if (!forceRefresh) {
    const cache = loadCharCache();
    const entry = cache[cacheKey];
    if (entry && (Date.now() - entry.cachedAt < CHAR_CACHE_TTL)) {
      showCharResult(resultEl, entry);
      return;
    }
  }

  resultEl.innerHTML = `<span class="lookup-spinner"></span><span style="color:var(--text-muted);">Searching Lodestone…</span>`;

  try {
    const searchUrl = `https://na.finalfantasyxiv.com/lodestone/character/?q=${encodeURIComponent(nameVal)}&worldname=${encodeURIComponent(worldVal)}`;
    const resp = await fetchViaProxy(searchUrl);
    if (!resp.ok) throw new Error('HTTP ' + resp.status);
    const html = await resp.text();
    const parser = new DOMParser();
    const doc    = parser.parseFromString(html, 'text/html');

    let linkEl = null, lodestoneId = null;
    for (const a of doc.querySelectorAll('a[href*="/lodestone/character/"]')) {
      const m = a.getAttribute('href').match(/\/character\/(\d+)\//);
      if (m) { linkEl = a; lodestoneId = m[1]; break; }
    }
    if (!linkEl) {
      resultEl.innerHTML = `<span style="color:var(--text-muted);">No characters found for "${esc(nameVal)}" on ${esc(worldVal)}. <a href="${searchUrl}" target="_blank" rel="noopener" style="color:var(--blue);">Search on Lodestone</a></span>`;
      return;
    }

    const avatarEl  = linkEl.querySelector('img') || doc.querySelector('.entry__chara__face img');
    const avatarUrl = avatarEl ? (avatarEl.getAttribute('src') || '') : '';
    const nameEl    = doc.querySelector('.entry__chara__name') || doc.querySelector('.entry__name');
    const charName  = nameEl ? nameEl.textContent.trim() : nameVal;
    const worldEl   = doc.querySelector('.entry__world') || doc.querySelector('.entry__world-dcgroup--world');
    const charWorld = worldEl ? worldEl.textContent.trim().split(/\s*[\n[]/)[0].trim() : worldVal;

    const entry = { name: charName, world: charWorld, lodestoneId, avatarUrl, cachedAt: Date.now() };

    try {
      const charResp = await fetchViaProxy('https://na.finalfantasyxiv.com/lodestone/character/' + lodestoneId + '/');
      if (charResp.ok) {
        const charHtml = await charResp.text();
        const charDoc  = parser.parseFromString(charHtml, 'text/html');
        const parsed = parseCharFromDoc(charHtml, charDoc);
        if (parsed.portrait)        entry.portrait        = parsed.portrait;
        if (parsed.activeClass)     entry.activeClass     = parsed.activeClass;
        if (parsed.activeClassLevel)entry.activeClassLevel= parsed.activeClassLevel;
        if (parsed.charTitle)       entry.charTitle       = parsed.charTitle;
        if (parsed.freeCompany)     entry.freeCompany     = parsed.freeCompany;
      }
    } catch { /* portrait is best-effort */ }

    const cache = loadCharCache();
    cache[cacheKey] = entry;
    saveCharCache(cache);
    showCharResult(resultEl, entry);
  } catch (e) {
    resultEl.innerHTML = `<span style="color:var(--red);font-size:12px;">⚠ Lookup failed: ${esc(e.message)} — try pasting your character URL in the field above.</span>`;
  }
}

async function applyLodestoneUrl() {
  const input    = document.getElementById('inp-lodestone-url');
  const resultEl = document.getElementById('char-lookup-result');
  if (!input) return;
  const val     = input.value.trim();
  const idMatch = val.match(/\/character\/(\d+)/) || (val.match(/^\d+$/) ? [null, val] : null);
  if (!idMatch) { showToast('Paste your full Lodestone character URL'); return; }
  const lodestoneId = idMatch[1];
  const nameVal     = document.getElementById('inp-char-name').value.trim();
  const worldVal    = getWorldVal();
  resultEl.innerHTML = `<span class="lookup-spinner"></span><span style="color:var(--text-muted);">Loading character…</span>`;
  try {
    const charResp = await fetchViaProxy('https://na.finalfantasyxiv.com/lodestone/character/' + lodestoneId + '/');
    if (!charResp.ok) throw new Error('HTTP ' + charResp.status);
    const charHtml = await charResp.text();
    const charDoc  = new DOMParser().parseFromString(charHtml, 'text/html');
    const nameEl   = charDoc.querySelector('.frame__chara__name') || charDoc.querySelector('.character__name');
    const worldEl  = charDoc.querySelector('.frame__chara__world') || charDoc.querySelector('.character__world');
    const charName  = (nameEl && nameEl.textContent.trim()) || nameVal || '(Unknown)';
    const charWorld = (worldEl && worldEl.textContent.trim().split(/\s*[\n[]/)[0].trim()) || worldVal || '';
    const entry = { name: charName, world: charWorld, lodestoneId, avatarUrl: '', cachedAt: Date.now() };
    const parsed = parseCharFromDoc(charHtml, charDoc);
    if (parsed.portrait)        entry.portrait        = parsed.portrait;
    if (parsed.activeClass)     entry.activeClass     = parsed.activeClass;
    if (parsed.activeClassLevel)entry.activeClassLevel= parsed.activeClassLevel;
    if (parsed.charTitle)       entry.charTitle       = parsed.charTitle;
    if (parsed.freeCompany)     entry.freeCompany     = parsed.freeCompany;
    const avatarEl = charDoc.querySelector('.character__detail__face img') || charDoc.querySelector('.js__c_face img');
    if (avatarEl) entry.avatarUrl = avatarEl.getAttribute('src') || '';
    const cacheKey = `${(nameVal || charName).toLowerCase()}|${(worldVal || charWorld).toLowerCase()}`;
    const cache = loadCharCache();
    cache[cacheKey] = entry;
    saveCharCache(cache);
    showCharResult(resultEl, entry);
  } catch (e) {
    // Proxies failed — create a minimal entry from just the ID and whatever the user typed
    const charName  = nameVal || '(Unknown)';
    const charWorld = worldVal || '';
    const entry = { name: charName, world: charWorld, lodestoneId, avatarUrl: '', cachedAt: Date.now() };
    const cacheKey = `${charName.toLowerCase()}|${charWorld.toLowerCase()}`;
    const cache = loadCharCache();
    cache[cacheKey] = entry;
    saveCharCache(cache);
    showCharResult(resultEl, entry);
    showToast('Portrait unavailable — character linked by ID only.');
  }
}

function showCharResult(resultEl, entry) {
  const lodestoneUrl = `https://na.finalfantasyxiv.com/lodestone/character/${entry.lodestoneId}/`;
  const safeName  = entry.name.replace(/'/g, "\\'");
  const safeWorld = entry.world.replace(/'/g, "\\'");
  const safeAvatar = (entry.avatarUrl || '').replace(/'/g, "\\'");
  resultEl.innerHTML = `
    <div class="char-result-card">
      ${entry.avatarUrl ? `<img src="${entry.avatarUrl}" alt="${entry.name}" onerror="this.style.display='none'">` : ''}
      <div class="char-result-info">
        <div class="char-result-name">${entry.name}</div>
        <div class="char-result-server">${entry.world}</div>
        <a href="${lodestoneUrl}" target="_blank" rel="noopener">🔗 Lodestone Profile</a>
      </div>
      <button class="btn btn-gold" style="padding:5px 12px;font-size:12px;" onclick="applyLookupResult('${safeName}','${safeWorld}','${entry.lodestoneId}','${safeAvatar}')">Use</button>
    </div>`;
}

function applyLookupResult(name, server, lodestoneId, avatarUrl) {
  // Update name and world fields
  document.getElementById('inp-char-name').value = name;
  const wSel = document.getElementById('inp-char-world');
  const wCustom = document.getElementById('inp-char-world-custom');
  const wWrap   = document.getElementById('char-world-custom-wrap');
  // Try to match server to select
  if (wSel) {
    const opts = Array.from(wSel.options).map(o => o.value);
    // Extract just world name (server may be "WorldName [DC]" or just "WorldName")
    const worldOnly = server.replace(/\s*\[.*\]/, '').trim();
    if (opts.includes(worldOnly)) {
      wSel.value = worldOnly;
      if (wWrap) wWrap.style.display = 'none';
    } else if (opts.includes(server)) {
      wSel.value = server;
      if (wWrap) wWrap.style.display = 'none';
    } else {
      wSel.value = '__custom__';
      if (wCustom) wCustom.value = server;
      if (wWrap) wWrap.style.display = 'block';
    }
  }
  S.charName        = name;
  S.charWorld       = server || null;
  S.charLodestoneId = lodestoneId;
  S.charAvatar      = avatarUrl || null;
  // Pull portrait/class from char cache if available
  const cache = loadCharCache();
  const cacheKey = (name + '|' + (server || '')).toLowerCase();
  const cached = cache[cacheKey] || Object.values(cache).find(e => e.lodestoneId === lodestoneId);
  if (cached) {
    S.charPortrait    = cached.portrait || null;
    S.charClass       = cached.activeClass || null;
    S.charClassLevel  = cached.activeClassLevel || null;
    S.charTitle       = cached.charTitle || null;
    S.charFC          = cached.freeCompany || null;
  }
  saveCharExt();
  persist();
  renderCharDisplay();
  renderPlayerCard();
  showToast(`Character set: ${name}`);
  saveToCloud();
  // If portrait or avatar are still missing, fetch them now (char page fetch may have failed during lookup)
  if (!S.charPortrait || !S.charAvatar) fetchPortraitByLodestoneId(lodestoneId);
  // Collapse the lookup section after successful use
  setCharacterDetails(false);
}


// setTheme, loadTheme are provided by shared.js

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  JSON LOADER
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

async function loadData() {
  const errEl = document.getElementById('data-load-error');
  try {
    const r = await fetch('../data/series.json');
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const data = await r.json();
    if (Array.isArray(data.levelThresholds)) LEVEL_THRESHOLDS = data.levelThresholds;
    if (data.extraLevelCost) EXTRA_LEVEL_COST = data.extraLevelCost;
    const cur = data.series?.find(s => s.current);
    if (cur) {
      if (cur.rewards) REWARDS = cur.rewards.map(r => r.imgUrl ? { ...r, imgUrl: '../' + r.imgUrl } : r);
      const patchEndEstimated = !cur.patchEnd && !!cur.patchStart;
      CURRENT_SERIES = { num:cur.num, name:cur.name||'Series '+cur.num, patch:cur.patch||'', patchStart:cur.patchStart, patchEnd:cur.patchEnd || (patchEndEstimated ? estimatePatchEnd(cur.patchStart) : ''), patchEndEstimated };
      setText('banner-series-name', CURRENT_SERIES.name);
      setText('banner-patch', 'Patch ' + CURRENT_SERIES.patch);
      const rt = document.getElementById('rewards-title');
      if (rt) rt.textContent = CURRENT_SERIES.name + ' Rewards';
    }
    const old = data.series?.filter(s => !s.current) || [];
    if (old.length) OLD_SERIES = old.map(s => {
      const rewards = s.rewards ? s.rewards.map(r => r.imgUrl ? { ...r, imgUrl: '../' + r.imgUrl } : r) : null;
      return { num:s.num, name:s.name||'Series '+s.num, patch:s.patch, start:s.patchStart, end:s.patchEnd, rewards, milestones:extractMilestones(rewards) };
    });
    if (errEl) errEl.style.display = 'none';
  } catch (e) {
    if (errEl) { errEl.style.display = 'block'; errEl.textContent = 'Could not load series data. Make sure you are serving this page over HTTP (not file://).'; }
  }
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  AUTO-ARCHIVE (series transition detection)
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

function checkSeriesTransition() {
  const stored = parseInt(localStorage.getItem('ffxiv-series-num') || '0');
  localStorage.setItem('ffxiv-series-num', String(CURRENT_SERIES.num));
  if (stored <= 0 || stored >= CURRENT_SERIES.num) return;
  const arr     = loadPS();
  const already = arr.find(s => s.seriesNum === stored);
  if (already) return;
  if (S.level <= 1 && S.xp === 0) return;
  const old   = OLD_SERIES.find(s => s.num === stored);
  const entry = {
    seriesNum:     stored,
    name:          old?.name || 'Series ' + stored,
    patch:         old?.patch || '',
    patchStart:    old?.start || '',
    patchEnd:      old?.end || '',
    levelReached:  S.level,
    xpInLevel:     S.xp,
    goalLevel:     S.goal,
    savedAt:       new Date().toISOString().split('T')[0],
    auto:          true,
    rewards:       old?.rewards || null,
    milestones:    old?.milestones || [],
    itemsObtained: [],
  };
  arr.push(entry);
  savePS(arr);
  S = { level:1, xp:0, goal:25, userStart:null, charName:S.charName, charWorld:S.charWorld, charLodestoneId:S.charLodestoneId, charAvatar:S.charAvatar };
  document.getElementById('inp-level').value     = '1';
  document.getElementById('inp-xp').value        = '0';
  document.getElementById('inp-goal').value       = '25';
  document.getElementById('inp-user-start').value = '';
  persist();
  showToast(`🎉 Series ${CURRENT_SERIES.num} has begun! Series ${stored} auto-archived.`);
}

function checkPatchEndExpiry() {
  if (!CURRENT_SERIES.patchEnd) return;
  const endMs = new Date(CURRENT_SERIES.patchEnd + 'T12:00:00').getTime();
  if (Date.now() <= endMs) return;
  const arr = loadPS();
  if (arr.find(p => p.seriesNum === CURRENT_SERIES.num)) return;
  if (S.level <= 1 && S.xp === 0) return;
  arr.push({ seriesNum:CURRENT_SERIES.num, name:CURRENT_SERIES.name, patch:CURRENT_SERIES.patch, patchStart:CURRENT_SERIES.patchStart, patchEnd:CURRENT_SERIES.patchEnd, levelReached:S.level, xpInLevel:S.xp, goalLevel:S.goal, savedAt:new Date().toISOString().split('T')[0], auto:true, rewards:REWARDS, milestones:extractMilestones(REWARDS), itemsObtained:[] });
  savePS(arr);
  showToast(`${CURRENT_SERIES.name} has ended — progress auto-archived.`);
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  TAB SYSTEM
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

function switchTab(name) {
  ['tracker', 'data'].forEach(t => {
    document.getElementById('tab-' + t + '-content').style.display = t === name ? 'block' : 'none';
    document.getElementById('tab-btn-' + t).classList.toggle('active', t === name);
  });
  if (name === 'data') renderDataTab();
}

let DATA_MODAL_CACHE = [];

function renderDataTab() {
  const el = document.getElementById('data-series-list');
  if (!el) return;
  DATA_MODAL_CACHE = [];
  const now = Date.now();
  const curMilestones = extractMilestones(REWARDS);
  const curEntry = { num:CURRENT_SERIES.num, name:CURRENT_SERIES.name, patch:CURRENT_SERIES.patch, start:CURRENT_SERIES.patchStart, end:CURRENT_SERIES.patchEnd, rewards:null, milestones:curMilestones };
  // Build a psOverrideMap from shared series data so the data tab reflects the shared user's history
  let psOverrideMap = null;
  if (_viewingShare && _sharedSeriesData && _sharedSeriesData.length) {
    psOverrideMap = {};
    _sharedSeriesData.forEach(entry => {
      const old = OLD_SERIES.find(s => s.num === entry.seriesNum);
      const msList = old?.milestones || (old?.rewards || []).filter(r => r.milestone).map(r => ({ lv: r.level }));
      // Assume lowest msCount milestones were collected (best approximation from compact format)
      const itemsObtained = msList.slice(0, entry.msCount).map(m => m.lv);
      psOverrideMap[entry.seriesNum] = { seriesNum: entry.seriesNum, levelReached: entry.levelReached, goalLevel: 25, itemsObtained, _isShared: true };
    });
  }

  el.innerHTML = [renderDataCard(curEntry, true, now, psOverrideMap), ...OLD_SERIES.map(s => renderDataCard(s, false, now, psOverrideMap))].join('');

  // Completion stats + streak
  const ps = loadPS();
  const recorded  = ps.length;
  const cleared   = ps.filter(e => e.levelReached >= (e.goalLevel || 25)).length;
  let streak = 0;
  for (const s of [...OLD_SERIES].sort((a,b) => b.num - a.num)) {
    const entry = ps.find(p => p.seriesNum === s.num);
    if (entry && entry.levelReached >= (entry.goalLevel || 25)) { streak++; }
    else { break; }
  }
  const streakEl = document.getElementById('streak-display');
  if (streakEl) {
    if (recorded === 0) { streakEl.style.display = 'none'; return; }
    streakEl.style.display = 'block';
    const total = OLD_SERIES.length;
    const clearRate = recorded > 0 ? Math.round((cleared / recorded) * 100) : 0;
    const streakPill = streak >= 2
      ? `<span class="stat-pill streak-pill">🔥 ${streak}-Series Streak</span>`
      : '';
    streakEl.innerHTML = `
      <div class="series-stats-bar">
        <span class="stat-pill" style="color:var(--green);">✓ ${cleared} Cleared</span>
        <span class="stat-pill" style="color:var(--text-muted);">${recorded} Recorded</span>
        <span class="stat-pill" style="color:var(--gold);">${clearRate}% Clear Rate</span>
        ${streakPill}
      </div>`;
  }
}

function openDataModal(cacheIdx) {
  const m = DATA_MODAL_CACHE[cacheIdx]; if (!m) return;
  openItemModal({ name:m.name, type:m.type, icon:m.icon, imgUrl:m.imgUrl, demoUrl:m.demoUrl, desc:m.desc||'', titleText:m._seriesLabel, xpHtml:null });
}

function renderDataCard(s, isCurrent, now, psOverrideMap) {
  const start    = s.start || s.patchStart;
  const end      = s.end   || s.patchEnd;
  const startMs  = new Date(start + 'T12:00:00').getTime();
  const endMs    = new Date(end + 'T12:00:00').getTime();
  const totalDays = Math.round((endMs - startMs) / 86_400_000);
  const isPast    = endMs < now;
  const barPct    = isPast ? 100 : (startMs > now ? 0 : Math.min(100, ((now - startMs) / (endMs - startMs)) * 100));
  const daysLeft  = isPast ? 0 : Math.ceil((endMs - now) / 86_400_000);

  const statusBadge = isCurrent
    ? `<span style="background:rgba(74,222,128,0.18);color:var(--green);border-radius:4px;padding:2px 8px;font-size:10px;font-weight:700;letter-spacing:0.05em;">ACTIVE</span>`
    : `<span style="background:rgba(107,122,150,0.1);color:var(--text-muted);border-radius:4px;padding:2px 8px;font-size:10px;letter-spacing:0.05em;">ENDED</span>`;

  const seriesLabel = (s.name || 'Series ' + s.num);
  const milestones = s.rewards ? extractMilestones(s.rewards) : (s.milestones || []);

  // For past series, get obtained state upfront so cards can show collected overlay
  let psEntry = null, obtained = [];
  if (!isCurrent) {
    psEntry = psOverrideMap ? (psOverrideMap[s.num] || null) : loadPS().find(p => p.seriesNum === s.num);
    obtained = psEntry ? (psEntry.itemsObtained || []) : [];
  }

  const mCardHtml = milestones.map(m => {
    const tm  = TYPE_META[m.type] || TYPE_META.crystals;
    const img = m.imgUrl
      ? `<img src="${m.imgUrl}" alt="${m.name}" style="width:36px;height:36px;object-fit:contain;image-rendering:pixelated;display:block;margin:0 auto;" onerror="this.outerHTML='<span style=\\'font-size:1.5rem;display:block;text-align:center;\\'>${m.icon}</span>'">`
      : `<span style="font-size:1.5rem;display:block;text-align:center;">${m.icon}</span>`;
    const shortName = m.name.length > 30 ? m.name.slice(0, 28) + '…' : m.name;
    const idx = DATA_MODAL_CACHE.length;
    DATA_MODAL_CACHE.push({ ...m, _seriesLabel: `${seriesLabel} · Level ${m.lv}` });
    const hasDetail = m.imgUrl || m.demoUrl || m.desc;
    const safeName  = m.name.replace(/"/g, '&quot;');

    let cardAttrs = '', collectedBadge = '';
    if (isCurrent) {
      // Current series: click opens detail modal
      cardAttrs = hasDetail
        ? `onclick="openDataModal(${idx})" style="cursor:pointer;" title="${safeName}"`
        : '';
    } else if (psEntry) {
      // Recorded past season: show collected state; only allow toggling if not a shared read-only entry
      const isCollected = obtained.includes(m.lv);
      collectedBadge = isCollected ? `<div class="ms-collected-badge">✓</div>` : '';
      if (psEntry._isShared) {
        cardAttrs = `id="ms-card-${s.num}-${m.lv}" data-name="${safeName}" title="${safeName}"`;
        if (isCollected) cardAttrs += ` class="data-milestone is-milestone is-collected"`;
      } else {
        const titleText = isCollected ? `${safeName} — click to mark uncollected` : `${safeName} — click to mark collected`;
        cardAttrs = `id="ms-card-${s.num}-${m.lv}" data-name="${safeName}" onclick="toggleItemObtained(${s.num},${m.lv})" style="cursor:pointer;" title="${titleText}"`;
        if (isCollected) cardAttrs += ` class="data-milestone is-milestone is-collected"`;
      }
    } else {
      // Record Your Progress: click pre-selects milestone
      cardAttrs = `id="ms-card-${s.num}-${m.lv}" data-name="${safeName}" onclick="toggleRecMs(${s.num},${m.lv})" style="cursor:pointer;" title="${safeName} — click to mark collected"`;
    }

    // Preview button — full-width, in-flow at bottom of card, only for past-series with demoUrl
    const previewBtn = (!isCurrent && m.demoUrl)
      ? `<button class="ms-preview-btn" onclick="openDataModal(${idx});event.stopPropagation();" title="Watch preview">▶ Preview</button>`
      : '';

    const openTag = (psEntry && obtained.includes(m.lv))
      ? `<div ${cardAttrs}>`
      : `<div class="data-milestone is-milestone" ${cardAttrs}>`;

    return `${openTag}
      ${collectedBadge}
      <div style="margin-bottom:6px;">${img}</div>
      <div style="font-size:10px;font-weight:700;color:var(--gold);margin-bottom:3px;">LV.${m.lv}</div>
      <div class="badge ${tm.badgeClass}" style="font-size:9px;padding:1px 5px;margin-bottom:4px;">${tm.label}</div>
      <div style="font-size:9px;color:var(--text-muted);line-height:1.3;margin-bottom:${previewBtn ? '5px' : '0'};">${shortName}</div>
      ${hasDetail && isCurrent ? `<div style="font-size:8px;color:var(--text-muted);margin-top:3px;">click for details</div>` : ''}
      ${previewBtn}
    </div>`;
  }).join('');

  const rewardsHtml = milestones.length
    ? `<div style="font-size:10px;font-weight:600;letter-spacing:0.08em;text-transform:uppercase;color:var(--text-muted);margin-bottom:8px;">Milestones</div>
       <div class="ms-grid">${mCardHtml}</div>`
    : '';

  let personalHtml = '';
  if (!isCurrent) {
    if (psEntry) {
      const collected = obtained.filter(lv => milestones.some(m => m.lv === lv)).length;
      const total     = milestones.length;
      const cleared   = psEntry.levelReached >= (psEntry.goalLevel || 25);
      const summText  = total ? `${collected}/${total} milestones collected` : 'no milestone data';
      const editDeleteBtns = psEntry._isShared ? '' : `
            <div style="display:flex;gap:6px;">
              <button class="btn btn-ghost" onclick="editPastSeason(${s.num})" style="padding:3px 8px;font-size:11px;" title="Edit level reached">✏</button>
              <button class="btn btn-ghost" onclick="deletePastSeason(${s.num})" style="padding:3px 8px;font-size:11px;" title="Remove entry">✕</button>
            </div>`;
      personalHtml = `
        <div style="margin-top:14px;padding-top:12px;border-top:1px solid var(--border);">
          <div class="data-ps-row" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
            <span style="font-size:12px;">
              Reached <strong style="color:${cleared ? 'var(--green)' : 'var(--text)'};">Level ${psEntry.levelReached}</strong>
              ${cleared ? ' <span style="color:var(--green);font-size:11px;">✓ Cleared!</span>' : ''}
              &nbsp;·&nbsp;
              <span id="ps-summary-${s.num}" style="color:var(--text-muted);font-size:11px;">${summText}</span>
            </span>
            ${editDeleteBtns}
          </div>
          ${(!psEntry._isShared && milestones.length) ? `<div style="font-size:10px;color:var(--text-muted);margin-top:8px;">Click a milestone above to toggle collected.</div>` : ''}
        </div>`;
    } else if (!psOverrideMap) {
      // Hidden checkboxes feed recordPastSeason(); cards are the visible toggle UI
      const hiddenCbs = milestones.map(m =>
        `<input type="checkbox" id="rec-ms-${s.num}-${m.lv}" style="display:none;">`
      ).join('');
      const goalLv = s.goalLevel || 25;
      personalHtml = `
        <div style="margin-top:14px;padding-top:12px;border-top:1px solid var(--border);">
          <div style="font-size:11px;font-weight:600;color:var(--text-muted);letter-spacing:0.06em;text-transform:uppercase;margin-bottom:10px;">Record Your Progress</div>
          ${hiddenCbs}
          <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:8px;">
            <label style="font-size:12px;color:var(--text-muted);">Level reached</label>
            <input type="number" id="rec-lv-${s.num}" min="1" max="50" placeholder="e.g. ${goalLv}"
              style="width:72px;padding:5px 8px;background:var(--input-bg);border:1px solid var(--border);border-radius:6px;color:var(--input-text);font-size:13px;"
              oninput="autoRecMs(${s.num},this.value)"
              onkeydown="if(event.key==='Enter')recordPastSeason(${s.num})">
            <button class="btn btn-gold" onclick="recordPastSeason(${s.num})" style="padding:5px 14px;font-size:12px;">Save</button>
          </div>
          ${milestones.length ? `<div style="font-size:10px;color:var(--text-muted);">Click milestone cards above to mark which you collected.</div>` : ''}
        </div>`;
    }
  }

  return `<div class="data-series-card ${isCurrent ? 'is-current' : ''}">
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;flex-wrap:wrap;gap:8px;">
      <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
        <span class="font-cinzel" style="color:var(--gold);font-size:0.92rem;font-weight:600;">${s.name || 'Series ' + s.num}</span>
        <span style="color:var(--text-muted);font-size:0.78rem;">Patch ${s.patch||''}</span>
        ${statusBadge}
      </div>
      <div class="data-card-dates" style="font-size:0.78rem;color:var(--text-muted);">
        ${fmtDS(start)} → ${fmtDS(end)}
        <span style="margin-left:8px;opacity:0.65;">${totalDays} days</span>
      </div>
    </div>
    <div class="progress-track thin" style="margin-bottom:6px;">
      <div class="progress-fill pf-purple" style="width:${barPct.toFixed(1)}%"></div>
    </div>
    <div style="font-size:10.5px;color:var(--text-muted);margin-bottom:${rewardsHtml ? 12 : 0}px;">
      ${isPast ? 'Series concluded' : `${barPct.toFixed(1)}% of series elapsed · ${daysLeft} days remaining`}
    </div>
    ${rewardsHtml}
    ${personalHtml}
  </div>`;
}

// setText, setW, showToast are provided by shared.js

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  INIT
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

window.addEventListener('load', async () => {
  loadTheme();
  try { localStorage.removeItem('ffxiv-icon-cache'); } catch {}
  buildWorldSelect('inp-char-world');

  // Detect whether we're opening a share link while local data already exists
  const _initHash = location.hash.slice(1);
  const _hashState = _initHash ? decodeS(_initHash) : null;
  let _localRaw = null;
  try { _localRaw = localStorage.getItem('ffxiv-tracker'); } catch {}
  const _localState = _localRaw ? decodeS(_localRaw) : null;
  _viewingShare = !!(_hashState && new URLSearchParams(_initHash).has('sh'));
  if (_viewingShare) {
    try {
      const sdParam = new URLSearchParams(_initHash).get('sd');
      if (sdParam) _sharedSeriesData = decodeSeriesData(sdParam);
    } catch {}
  }
  const saved = _hashState || _localState;

  if (saved) {
    S = saved;
    document.getElementById('inp-level').value     = S.level;
    document.getElementById('inp-xp').value        = S.xp;
    document.getElementById('inp-goal').value       = S.goal;
    document.getElementById('inp-user-start').value = S.userStart || '';
    document.getElementById('inp-char-name').value  = S.charName || '';
    syncWorldSelectFromState();
    // Restore portrait/class from extended localStorage cache
    const ext = loadCharExt();
    if (ext && ext.lodestoneId && ext.lodestoneId === S.charLodestoneId) {
      S.charPortrait    = ext.portrait || null;
      S.charAvatar      = ext.avatar   || S.charAvatar || null;
      S.charClass       = ext.cls      || null;
      S.charClassLevel  = ext.clsLv    || null;
      S.charTitle       = ext.title    || null;
      S.charFC          = ext.fc       || null;
    }
    // If portrait or avatar are missing (e.g. share link on a new device), fetch them silently
    if (S.charLodestoneId && (!S.charPortrait || !S.charAvatar)) {
      fetchPortraitByLodestoneId(S.charLodestoneId);
    }
    // Show banner when viewing someone else's share link
    if (_viewingShare) {
      const banner = document.getElementById('share-view-banner');
      if (banner) {
        const nameEl = document.getElementById('share-view-charname');
        if (nameEl) nameEl.textContent = S.charName ? ` — ${S.charName}'s progress` : '';
        banner.style.display = 'flex';
      }
    }
  }

  await loadData();
  checkSeriesTransition();
  await initCloudAuth();
  checkPluginOnReturn(() => _cloudUser && !_viewingShare && _cloudChars.length, () => syncCloudCharacters(true));
  checkPatchEndExpiry();
  render();

  document.querySelectorAll('#inp-level,#inp-xp,#inp-goal,#inp-user-start,#inp-char-name')
    .forEach(el => el.addEventListener('keydown', e => { if (e.key === 'Enter') applyProgress(); }));
  const wSel = document.getElementById('inp-char-world');
  if (wSel) wSel.addEventListener('keydown', e => { if (e.key === 'Enter') applyProgress(); });
  const wCustom = document.getElementById('inp-char-world-custom');
  if (wCustom) wCustom.addEventListener('keydown', e => { if (e.key === 'Enter') applyProgress(); });
  document.querySelectorAll('#c-cc,#c-fl,#c-rw').forEach(el => el.addEventListener('input', calcActivities));

  const lodestoneUrlInput = document.getElementById('inp-lodestone-url');
  if (lodestoneUrlInput) lodestoneUrlInput.addEventListener('keydown', e => { if (e.key === 'Enter') applyLodestoneUrl(); });

  // Character section collapse/expand toggle
  const charHeader = document.querySelector('.char-card-section .char-card-header');
  if (charHeader) {
    charHeader.addEventListener('click', () => {
      setCharacterDetails(charHeader.getAttribute('aria-expanded') !== 'true');
    });
  }

  // Escape closes card preview
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && document.getElementById('card-preview-overlay')?.style.display !== 'none') {
      closeCardPreview();
    }
  });
});

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  CLOUD SYNC  (Discord login — fully optional)
//
//  Login is never required. localStorage always works as-is for guests.
//  When logged in, saves are mirrored to Cloudflare D1 automatically,
//  enabling cross-device access and the character switcher for alts.
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

async function initCloudAuth() {
  // If running on plain GitHub Pages (no Worker), the fetch will either
  // 404 or fail entirely. Silently skip in both cases.
  try {
    const resp = await fetch('/api/me', { credentials: 'same-origin' });
    if (!resp.ok) { renderAuthUI(null); return; }
    _cloudUser = await resp.json();
    renderAuthUI(_cloudUser);
    await syncCloudCharacters(true);
    // If returning from a successful login redirect, clear the query param and save immediately
    if (location.search.includes('auth=success')) {
      history.replaceState(null, '', location.pathname + location.hash);
      if (S.charName && !_viewingShare && !seriesSnapshot()) saveToCloud();
    }
  } catch {
    renderAuthUI(null); // offline or non-Worker deploy
  }
}

async function refreshSeriesPlugin() {
  const button = document.getElementById('refresh-plugin');
  button.disabled = true;
  const ok = await syncCloudCharacters(true);
  button.disabled = false;
  showToast(!ok ? 'Could not reach your saves.' : seriesSnapshot()
    ? 'Showing the latest uploaded progress.' : 'No current Series snapshot selected.');
}

function renderPluginOptions() {
  const options = document.getElementById('series-plugin-options');
  options.replaceChildren();
  options.hidden = true;
  const visible = _cloudUser && !_viewingShare && _cloudChars.some(c => c.plugin);
  document.getElementById('refresh-plugin').style.display = visible ? 'inline-flex' : 'none';
  if (!visible || seriesSnapshot()) return;
  for (const char of _cloudChars.filter(c => c.plugin?.pvp?.series === CURRENT_SERIES.num)) {
    const button = document.createElement('button');
    button.className = 'btn btn-ghost';
    button.textContent = 'Load plugin progress · ' + char.characterName + ' @ ' + char.characterWorld;
    button.onclick = () => loadCloudCharacter(char.lodestoneId);
    options.append(button);
    options.hidden = false;
  }
}

async function syncCloudCharacters(selectIfEmpty = false) {
  try {
    const resp = await fetch('/api/characters', { credentials: 'same-origin' });
    if (!resp.ok) return;
    const rows = await resp.json();
    if (!_cloudUser) return;
    _cloudChars = rows;
    for (const char of _cloudChars) {
      const p = char.plugin?.pvp;
      if (!p || p.series !== CURRENT_SERIES.num) continue;
      const data = new URLSearchParams(char.data);
      data.set('cl',char.lodestoneId);
      data.set('cn',char.characterName);
      if (char.characterWorld) data.set('cw',char.characterWorld);
      data.set('l', p.level);
      data.set('x', p.xp);
      char.data = data.toString();
      if (!_viewingShare && char.lodestoneId === S.charLodestoneId) {
        S.level = p.level;
        S.xp = p.xp;
        document.getElementById('inp-level').value = S.level;
        document.getElementById('inp-xp').value = S.xp;
        xpActivity.record();
        persist();
        render();
      }
    }
    const linked = rows.filter(c => c.plugin?.pvp?.series === CURRENT_SERIES.num);
    if (selectIfEmpty && !_viewingShare && linked.length === 1 && !location.hash &&
        !S.charLodestoneId && !S.charName && !S.userStart && S.level === 1 && S.xp === 0 && S.goal === 25) {
      await loadCloudCharacter(linked[0].lodestoneId, true);
    }
    renderCharSwitcher();
    // Enrich current character with any lodestone fields missing from local state.
    if (!seriesSnapshot()) render();
    // Covers new-device loads where ffxiv-char-ext is empty but DB has the data.
    if (S.charLodestoneId) {
      const rec = _cloudChars.find(c => c.lodestoneId === S.charLodestoneId);
      if (rec) {
        let changed = false;
        if (!S.charPortrait   && rec.portraitUrl)          { S.charPortrait    = rec.portraitUrl;          changed = true; }
        if (!S.charAvatar     && rec.avatarUrl)             { S.charAvatar      = rec.avatarUrl;            changed = true; }
        if (!S.charTitle      && rec.lodestoneTitle)        { S.charTitle       = rec.lodestoneTitle;       changed = true; }
        if (!S.charFC         && rec.lodestoneFC)           { S.charFC          = rec.lodestoneFC;          changed = true; }
        if (!S.charClass      && rec.lodestoneClass)        { S.charClass       = rec.lodestoneClass;       changed = true; }
        if (!S.charClassLevel && rec.lodestoneClassLevel)   { S.charClassLevel  = rec.lodestoneClassLevel;  changed = true; }
        if (changed) { saveCharExt(); renderCharDisplay(); renderPlayerCard(); }
      }
    }
    return true;
  } catch { return false; }
}

// Called after applyProgress() and applyLookupResult() — fire-and-forget.
// localStorage remains the local source of truth; cloud is additive.
async function saveToCloud() {
  if (!_cloudUser || !S.charName) return;
  const lodestoneId = S.charLodestoneId
    || ('manual:' + (S.charName || '').toLowerCase().trim() + '|' + (S.charWorld || '').toLowerCase().trim());
  try {
    await fetch('/api/characters/' + encodeURIComponent(lodestoneId), {
      method: 'PUT',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        characterName:       S.charName,
        characterWorld:      S.charWorld        || null,
        portraitUrl:         S.charPortrait     || null,
        avatarUrl:           S.charAvatar       || null,
        lodestoneTitle:      S.charTitle        || null,
        lodestoneFC:         S.charFC           || null,
        lodestoneClass:      S.charClass        || null,
        lodestoneClassLevel: S.charClassLevel   || null,
        data:                encodeS(S, true),
      }),
    });
    await syncCloudCharacters();
  } catch {}
}

// Load a cloud character into the tracker (switches active character).
async function loadCloudCharacter(lodestoneId, silent = false) {
  const char = _cloudChars.find(c => c.lodestoneId === lodestoneId);
  if (!char) return;
  const s = decodeS(char.data);
  if (!s) return;
  s.charPortrait = char.portraitUrl || null;
  s.charAvatar   = char.avatarUrl   || null;
  // Prefer cloud-saved lodestone data; fall back to local cache for older saves
  const ext = loadCharExt();
  const extMatch = ext && ext.lodestoneId && ext.lodestoneId === s.charLodestoneId;
  s.charTitle      = char.lodestoneTitle      || (extMatch ? ext.title : null) || null;
  s.charFC         = char.lodestoneFC         || (extMatch ? ext.fc    : null) || null;
  s.charClass      = char.lodestoneClass      || (extMatch ? ext.cls   : null) || null;
  s.charClassLevel = char.lodestoneClassLevel || (extMatch ? ext.clsLv : null) || null;
  S = s;
  _viewingShare = false;
  if (seriesSnapshot()) xpActivity.record();
  document.getElementById('inp-level').value      = S.level;
  document.getElementById('inp-xp').value         = S.xp;
  document.getElementById('inp-goal').value        = S.goal;
  document.getElementById('inp-user-start').value = S.userStart || '';
  document.getElementById('inp-char-name').value  = S.charName  || '';
  syncWorldSelectFromState();
  persist();
  saveCharExt();
  render();
  renderCharSwitcher();
  if (!silent) showToast('Loaded: ' + (char.label || char.characterName));
}

async function deleteCloudCharacter(lodestoneId) {
  const char  = _cloudChars.find(c => c.lodestoneId === lodestoneId);
  const label = char ? (char.label || char.characterName) : lodestoneId;
  if (!confirm(`Remove "${label}" from cloud saves?`)) return;
  try {
    await fetch('/api/characters/' + encodeURIComponent(lodestoneId), {
      method: 'DELETE',
      credentials: 'same-origin',
    });
    await syncCloudCharacters();
    showToast(`Removed ${label} from cloud.`);
  } catch {
    showToast('Could not remove — check your connection.');
  }
}

async function renameCloudCharacter(lodestoneId, currentLabel) {
  const next = prompt('New label for this character:', currentLabel || '');
  if (!next || !next.trim()) return;
  try {
    await fetch('/api/characters/' + encodeURIComponent(lodestoneId), {
      method: 'PATCH',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ label: next.trim() }),
    });
    await syncCloudCharacters();
  } catch {
    showToast('Could not rename — check your connection.');
  }
}

async function handleLogout() {
  try { await fetch('/auth/logout', { method: 'POST', credentials: 'same-origin' }); } catch {}
  _cloudUser  = null;
  _cloudChars = [];
  renderAuthUI(null);
  renderCharSwitcher();
  render();
  showToast('Logged out.');
}

function toggleProfileMenu() {
  const menu = document.getElementById('profile-menu');
  if (!menu) return;
  menu.style.display = menu.style.display === 'none' ? 'block' : 'none';
}

function renderAuthUI(user) {
  const el = document.getElementById('discord-auth-widget');
  if (!el) return;
  if (!user) {
    el.innerHTML = `
      <a href="/auth/login?returnTo=/series/" style="display:inline-flex;align-items:center;gap:7px;padding:6px 12px;border-radius:8px;border:1px solid #5865F2;background:rgba(88,101,242,0.12);color:#7289da;font-size:11px;font-weight:600;text-decoration:none;transition:background 0.15s;"
        onmouseover="this.style.background='rgba(88,101,242,0.22)'" onmouseout="this.style.background='rgba(88,101,242,0.12)'">
        <svg width="14" height="14" viewBox="0 0 71 55" fill="#7289da" xmlns="http://www.w3.org/2000/svg"><path d="M60.1 4.9A58.6 58.6 0 0 0 45.5.4a.2.2 0 0 0-.2.1 40.8 40.8 0 0 0-1.8 3.7 54.1 54.1 0 0 0-16.2 0A37.8 37.8 0 0 0 25.4.5a.2.2 0 0 0-.2-.1A58.4 58.4 0 0 0 10.6 4.9a.2.2 0 0 0-.1.1C1.5 18.4-.9 31.5.3 44.5a.2.2 0 0 0 .1.2 58.9 58.9 0 0 0 17.7 9 .2.2 0 0 0 .2-.1 42 42 0 0 0 3.6-5.9.2.2 0 0 0-.1-.3 38.8 38.8 0 0 1-5.5-2.6.2.2 0 0 1 0-.4l1.1-.8a.2.2 0 0 1 .2 0c11.5 5.3 24 5.3 35.4 0a.2.2 0 0 1 .2 0l1.1.8a.2.2 0 0 1 0 .4 36 36 0 0 1-5.5 2.6.2.2 0 0 0-.1.3 47.1 47.1 0 0 0 3.6 5.9.2.2 0 0 0 .2.1 58.7 58.7 0 0 0 17.8-9 .2.2 0 0 0 .1-.2c1.4-15-2.4-28-10.1-39.6a.2.2 0 0 0-.1-.1ZM23.7 36.8c-3.5 0-6.4-3.2-6.4-7.2s2.8-7.2 6.4-7.2c3.6 0 6.5 3.3 6.4 7.2 0 4-2.8 7.2-6.4 7.2Zm23.6 0c-3.5 0-6.4-3.2-6.4-7.2s2.8-7.2 6.4-7.2c3.6 0 6.5 3.3 6.4 7.2 0 4-2.8 7.2-6.4 7.2Z"/></svg>
        Login with Discord
      </a>`;
    return;
  }
  const avatarSrc = user.avatar
    ? `https://cdn.discordapp.com/avatars/${user.discordId}/${user.avatar}.png?size=64`
    : null;
  const avatarInner = avatarSrc
    ? `<img src="${avatarSrc}" style="width:28px;height:28px;border-radius:50%;display:block;" onerror="this.style.display='none'">`
    : `<span style="font-size:13px;"></span>`;
  const displayName = user.username.length > 14 ? user.username.slice(0, 13) + '…' : user.username;
  el.style.position = 'relative';
  el.innerHTML = `
    <button onclick="toggleProfileMenu()"
      style="background:rgba(88,101,242,0.1);border:1px solid rgba(88,101,242,0.35);border-radius:20px;padding:3px 10px 3px 4px;cursor:pointer;display:inline-flex;align-items:center;gap:7px;transition:background 0.15s;"
      onmouseover="this.style.background='rgba(88,101,242,0.2)'" onmouseout="this.style.background='rgba(88,101,242,0.1)'">
      <span style="width:28px;height:28px;border-radius:50%;overflow:hidden;display:flex;align-items:center;justify-content:center;background:var(--gold-dim);flex-shrink:0;">
        ${avatarInner}
      </span>
      <span style="font-size:11px;font-weight:600;color:var(--text);max-width:100px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${displayName}</span>
      <span style="font-size:9px;color:var(--text-muted);margin-left:-2px;">▾</span>
    </button>
    <div id="profile-menu" style="display:none;position:absolute;top:44px;left:0;z-index:500;background:var(--card);border:1px solid var(--border);border-radius:10px;padding:14px;min-width:270px;max-width:320px;box-shadow:0 8px 32px rgba(0,0,0,0.45);">
      <div style="margin-bottom:12px;padding-bottom:12px;border-bottom:1px solid var(--border);">
        <div style="font-size:13px;font-weight:600;margin-bottom:3px;">${user.username}</div>
        <div style="display:inline-flex;align-items:center;gap:5px;">
          <svg width="12" height="12" viewBox="0 0 71 55" fill="#7289da" xmlns="http://www.w3.org/2000/svg"><path d="M60.1 4.9A58.6 58.6 0 0 0 45.5.4a.2.2 0 0 0-.2.1 40.8 40.8 0 0 0-1.8 3.7 54.1 54.1 0 0 0-16.2 0A37.8 37.8 0 0 0 25.4.5a.2.2 0 0 0-.2-.1A58.4 58.4 0 0 0 10.6 4.9a.2.2 0 0 0-.1.1C1.5 18.4-.9 31.5.3 44.5a.2.2 0 0 0 .1.2 58.9 58.9 0 0 0 17.7 9 .2.2 0 0 0 .2-.1 42 42 0 0 0 3.6-5.9.2.2 0 0 0-.1-.3 38.8 38.8 0 0 1-5.5-2.6.2.2 0 0 1 0-.4l1.1-.8a.2.2 0 0 1 .2 0c11.5 5.3 24 5.3 35.4 0a.2.2 0 0 1 .2 0l1.1.8a.2.2 0 0 1 0 .4 36 36 0 0 1-5.5 2.6.2.2 0 0 0-.1.3 47.1 47.1 0 0 0 3.6 5.9.2.2 0 0 0 .2.1 58.7 58.7 0 0 0 17.8-9 .2.2 0 0 0 .1-.2c1.4-15-2.4-28-10.1-39.6a.2.2 0 0 0-.1-.1ZM23.7 36.8c-3.5 0-6.4-3.2-6.4-7.2s2.8-7.2 6.4-7.2c3.6 0 6.5 3.3 6.4 7.2 0 4-2.8 7.2-6.4 7.2Zm23.6 0c-3.5 0-6.4-3.2-6.4-7.2s2.8-7.2 6.4-7.2c3.6 0 6.5 3.3 6.4 7.2 0 4-2.8 7.2-6.4 7.2Z"/></svg>
          <span style="font-size:10px;color:var(--text-muted);">Discord account linked</span>
        </div>
      </div>
      <div id="profile-char-list"></div>
      <button class="btn btn-outline" onclick="handleLogout()"
        style="width:100%;justify-content:center;font-size:11px;padding:6px;margin-top:10px;">
        Logout
      </button>
    </div>`;
  addConnectionShortcut(user,document.getElementById('profile-menu'));
  renderCharSwitcher();
}

function renderCharSwitcher() {
  renderPluginOptions();
  const el = document.getElementById('profile-char-list');
  if (!el) return;
  if (_cloudChars.length === 0) {
    el.innerHTML = `<div style="font-size:11px;color:var(--text-muted);text-align:center;padding:8px 0;">No characters saved yet.<br>Update your progress to save one.</div>`;
    return;
  }
  el.innerHTML = `
    <div style="font-size:10px;font-weight:600;letter-spacing:0.1em;text-transform:uppercase;color:var(--text-muted);margin-bottom:8px;">Characters</div>
    <div style="display:flex;flex-direction:column;gap:6px;">
      ${_cloudChars.map(c => {
        const isActive = c.lodestoneId === S.charLodestoneId;
        const label    = c.label || c.characterName;
        const world    = c.characterWorld || 'Unknown World';
        const avatarTag = c.avatarUrl
          ? `<img src="${c.avatarUrl}" style="width:36px;height:36px;border-radius:6px;flex-shrink:0;object-fit:cover;" onerror="this.style.display='none'">`
          : `<span style="width:36px;height:36px;display:inline-flex;align-items:center;justify-content:center;background:var(--gold-dim);border-radius:6px;font-size:16px;flex-shrink:0;"></span>`;
        return `
        <div onclick="loadCloudCharacter('${c.lodestoneId}');toggleProfileMenu();"
          style="display:flex;align-items:center;gap:10px;padding:8px 10px;border-radius:8px;border:1px solid ${isActive ? 'var(--border-gold)' : 'var(--border)'};background:${isActive ? 'var(--gold-dim)' : 'transparent'};cursor:pointer;">
          ${avatarTag}
          <div style="flex:1;min-width:0;">
            <div style="font-size:12px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(label)}</div>
            <div style="font-size:10px;color:var(--text-muted);">
              ${esc(world)}${isActive ? ' &nbsp;<span style="color:var(--gold);">● active</span>' : ''}
            </div>
          </div>
          <div style="display:flex;gap:3px;flex-shrink:0;">
            <button class="btn btn-ghost" style="padding:3px 6px;font-size:11px;" title="Rename"
              onclick="event.stopPropagation();renameCloudCharacter('${c.lodestoneId}','${(c.label||c.characterName).replace(/'/g,"\\'")}')">✎</button>
            <button class="btn btn-ghost" style="padding:3px 6px;font-size:11px;" title="Remove"
              onclick="event.stopPropagation();deleteCloudCharacter('${c.lodestoneId}')">✕</button>
          </div>
        </div>`;
      }).join('')}
    </div>`;
}

// Close profile menu on outside click
document.addEventListener('click', e => {
  const widget = document.getElementById('discord-auth-widget');
  const menu   = document.getElementById('profile-menu');
  if (menu && menu.style.display !== 'none' && widget && !widget.contains(e.target)) {
    menu.style.display = 'none';
  }
});
