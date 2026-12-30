// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  RENDER FUNCTIONS
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

function renderAll() {
  renderEventBanner();
  renderCategoryFilters();
  renderFarmCategoryFilters();
  renderShopGrid();
  renderSummary();
  renderActiveChallengesWidget();

  renderAnnouncements();
  renderChallenges();
  renderTomeHistory();
}

function renderEventBanner() {
  if (!EVENT) return;
  const banner = document.getElementById('event-banner');
  if (banner) banner.style.display = 'block';
  setText('banner-event-name', EVENT.name);
  setText('banner-tome-type',  EVENT.tomeType);

  if (EVENT.start && EVENT.end) {
    const start = new Date(EVENT.start), end = new Date(EVENT.end), now = new Date();
    const total = end - start, elapsed = now - start;
    const pct   = Math.min(100, Math.max(0, (elapsed / total) * 100));
    const daysLeft = Math.max(0, Math.ceil((end - now) / 86400000));
    setText('banner-days-left',         daysLeft);
    setText('banner-event-start-label', fmtDate(EVENT.start));
    setText('banner-event-pct-label',   Math.round(pct) + '% elapsed');
    setText('banner-event-end-label',   fmtDate(EVENT.end));
    // Defer width so display:none→block transition fires before the fill animates
    requestAnimationFrame(() => setW('event-timeline-bar', pct));
  }
}

function renderUpcomingBanner(ev) {
  const el = document.getElementById('upcoming-event-banner');
  if (!el || !ev) return;
  const startDate = new Date(ev.start);
  const daysUntil = Math.ceil((startDate.getTime() - Date.now()) / 86400000);
  const dateStr = startDate.toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' });
  el.innerHTML = `
    <div style="display:flex; align-items:center; gap:14px; flex-wrap:wrap;">
      <span style="font-size:1.6rem;"></span>
      <div>
        <div class="font-cinzel" style="color:var(--gold); font-size:0.95rem; font-weight:600; margin-bottom:3px;">${ev.name}</div>
        <div style="font-size:0.82rem; color:var(--text-muted);">
          Starts <strong style="color:var(--text);">${dateStr}</strong>
          ${daysUntil > 0 ? ` — <strong style="color:var(--gold);">${daysUntil}</strong> day${daysUntil !== 1 ? 's' : ''} away` : ' — starting soon!'}
          ${ev.tomeType ? ` &nbsp;·&nbsp; ${ev.tomeType}` : ''}
        </div>
      </div>
    </div>`;
  el.style.display = 'block';
}

function renderTomeHistory() {
  const section = document.getElementById('tome-history-section');
  if (!section || !_cloudUser || TOME_HISTORY.length < 2) {
    if (section && _cloudUser && TOME_HISTORY.length < 2) section.style.display = 'block';
    else if (section) section.style.display = _cloudUser ? 'block' : 'none';
    const cur = document.getElementById('th-current');
    if (cur) cur.textContent = TOMES + ' tomes';
    return;
  }
  section.style.display = 'block';
  document.getElementById('th-current').textContent = TOMES + ' tomes';

  // Group by date, take last balance per day
  const byDate = {};
  TOME_HISTORY.forEach(h => { byDate[h.date] = h.balance; });
  const dates   = Object.keys(byDate).sort();
  const values  = dates.map(d => byDate[d]);

  if (dates.length < 2) return;
  document.getElementById('th-start-date').textContent = dates[0];
  document.getElementById('th-end-date').textContent   = dates[dates.length - 1];

  drawSparkline('tome-sparkline', values, '#c8a96e');
}

function drawSparkline(containerId, values, color = '#c8a96e') {
  const container = document.getElementById(containerId);
  if (!container || values.length < 2) return;
  container.innerHTML = '';
  const canvas  = document.createElement('canvas');
  const W = container.clientWidth || 400, H = 80;
  canvas.width  = W; canvas.height = H;
  container.appendChild(canvas);
  const ctx = canvas.getContext('2d');
  const min = Math.min(...values), max = Math.max(...values);
  const range = max - min || 1;
  const pad = 6;
  const toX = i  => pad + (i / (values.length - 1)) * (W - pad * 2);
  const toY = v  => H - pad - ((v - min) / range) * (H - pad * 2);

  // Fill
  ctx.beginPath();
  ctx.moveTo(toX(0), H);
  values.forEach((v, i) => ctx.lineTo(toX(i), toY(v)));
  ctx.lineTo(toX(values.length - 1), H);
  ctx.closePath();
  ctx.fillStyle = color + '22';
  ctx.fill();

  // Line
  ctx.beginPath();
  values.forEach((v, i) => i === 0 ? ctx.moveTo(toX(i), toY(v)) : ctx.lineTo(toX(i), toY(v)));
  ctx.strokeStyle = color;
  ctx.lineWidth   = 2;
  ctx.lineJoin    = 'round';
  ctx.stroke();
}

// ── Category filters ───────────────────────────────────

function renderCategoryFilters() {
  if (!EVENT) return;
  const category = document.getElementById('shop-category');
  const previous = category.value;
  const categories = [...new Set(EVENT.shop.map(item => item.category))].sort();
  category.replaceChildren(new Option('All categories','all'),
    ...categories.map(key => new Option(CATEGORY_META[key]?.label || cap(key),key)));
  if (categories.includes(previous)) category.value = previous;
}

const shopViews = document.getElementById('shop-views');
const shopSearch = document.getElementById('shop-search');
const shopCategory = document.getElementById('shop-category');
const shopSort = document.getElementById('shop-sort');
const shopGrid = document.getElementById('shop-grid');

function selectShopView(view) {
  for (const button of shopViews.children) {
    button.setAttribute('aria-pressed',String(button.dataset.view === view));
  }
  renderShopGrid();
}
shopViews.onclick = event => {
  const button = event.target.closest('button');
  if (button) selectShopView(button.dataset.view);
};
shopSearch.oninput = shopCategory.onchange = shopSort.onchange = renderShopGrid;

shopGrid.onclick = event => {
  const row = event.target.closest('.shop-row');
  const button = event.target.closest('button');
  if (!row) {
    if (button?.id === 'shop-reset') {
      shopSearch.value = '';
      shopCategory.value = 'all';
      selectShopView('all');
      shopSearch.focus();
    }
    return;
  }
  if (!button && event.target.closest('.shop-controls')) return;
  const id = row.dataset.id;
  switch (button?.dataset.action) {
    case 'wish': toggleWishlist(id); break;
    case 'purchase': markPurchased(id); break;
    case 'own': markCollected(id); break;
    case 'ignore': toggleIgnored(id); break;
    case 'target': adjustItemQty(id, Number(button.dataset.delta)); break;
    case 'bought': adjustQtyPurchased(id, Number(button.dataset.delta)); break;
    default: openItemModal(id);
  }
};

function shopRow(item, unlocked) {
  const state = getItemState(item.id);
  const wished = state === 'wished', purchased = state === 'purchased';
  const qty = item.unique ? 1 : getItemQty(item.id);
  const bought = getItemQtyPurchased(item.id);
  const category = CATEGORY_META[item.category]?.label || cap(item.category);
  const action = (key, text, hint, primary=false) =>
    `<button data-action="${key}" class="${primary ? 'primary' : ''}" title="${hint}">${text}</button>`;
  function counter(key,label,value,min,max) {
    return `<div class="shop-stepper">
      <span>${label}</span>
      <button data-action="${key}" data-delta="-1" aria-label="Decrease ${label}" ${value<=min?'disabled':''}>−</button>
      <strong>${value}</strong>
      <button data-action="${key}" data-delta="1" aria-label="Increase ${label}" ${value>=max?'disabled':''}>+</button>
    </div>`;
  }
  let actions;
  if (purchased) actions = action('purchase','✓ Bought','Return to wishlist');
  else if (state === 'collected') actions = action('own','✓ Owned','Remove owned mark');
  else if (state === 'ignored') actions = action('ignore','Restore','Show in shop again',true);
  else if (wished) {
    actions = action('wish','★ Wished','Remove from wishlist',true);
    if (!EVENT_IS_UPCOMING) actions += action('purchase',qty>1?'Mark all bought':'Mark bought','Mark as bought');
  } else {
    actions = action('wish','☆ Wish','Add to wishlist',true);
    if (item.unique) actions += action('own','Own','Mark as already owned');
    actions += action('ignore','Ignore','Mark as not interested');
  }
  let counters = '';
  if (!item.unique && state !== 'ignored' && state !== 'collected') {
    counters = counter('target','Target',qty,Math.max(1,bought),9999);
    if (!EVENT_IS_UPCOMING && (wished || purchased) && qty > 1) counters += counter('bought','Bought',bought,0,qty);
  }
  const cost = item.cost * (wished ? qty-bought : 1);
  const unit = wished && qty > 1 ? 'remaining' : !item.unique ? 'each' : '';
  return `<article class="shop-row is-${state}" data-id="${esc(item.id)}">
    <button class="shop-item" data-action="preview" title="Preview item">
      ${item.img ? `<img alt="" src="${esc(item.img)}" loading="lazy">` : '<span class="shop-icon">✦</span>'}
      <span><strong>${esc(item.name)}</strong><small>${esc(category)}${unlocked ? ' · <span>Unlocked in game</span>' : ''}</small></span>
    </button>
    <div class="shop-price"><strong>${cost}</strong> tome${cost===1?'':'s'} ${unit}
      ${item.tokenCost ? `<span>+ ${item.tokenCost}🎟</span>` : ''}
    </div>
    <div class="shop-controls">
      ${counters ? `<div class="shop-quantities">${counters}</div>` : ''}
      <div class="shop-actions">${actions}</div>
    </div>
  </article>`;
}

function renderShopGrid() {
  if (!EVENT) return;
  const category = shopCategory.value || 'all';
  const query = shopSearch.value.trim().toLowerCase();
  const view = shopViews.querySelector('[aria-pressed="true"]').dataset.view;
  const items = EVENT.shop.filter(item => (category === 'all' || item.category === category)
    && item.name.toLowerCase().includes(query));
  const matches = (item,key) => key === 'all' ? getItemState(item.id) !== 'ignored' : getItemState(item.id) === key;
  for (const button of shopViews.children) {
    button.querySelector('span').textContent = items.filter(item => matches(item,button.dataset.view)).length;
  }
  const visible = items.filter(item => matches(item,view));
  if (shopSort.value === 'name') visible.sort((a,b)=>a.name.localeCompare(b.name));
  if (shopSort.value === 'asc') visible.sort((a,b)=>a.cost-b.cost);
  if (shopSort.value === 'desc') visible.sort((a,b)=>b.cost-a.cost);
  setText('shop-count',visible.length + (visible.length===1?' item':' items'));
  const focus = document.activeElement;
  const previous = focus.closest('.shop-row');
  const owned = moogleSnapshot()?.plugin.moogle.owned || [];
  shopGrid.innerHTML = visible.length
    ? visible.map(item => shopRow(item,owned.includes(item.id))).join('')
    : `<div class="shop-empty">${view==='wished' && !query && category==='all' ?
      'Choose ☆ Wish on a shop item to start your list.' : 'No items in this view.'}
      <button id="shop-reset">Show shop</button></div>`;
  if (previous) {
    const row = [...shopGrid.children].find(el=>el.dataset.id === previous.dataset.id);
    const sameAction = row && [...row.querySelectorAll('button:enabled')].find(el =>
      el.dataset.action === focus.dataset.action && el.dataset.delta === focus.dataset.delta);
    (sameAction || row?.querySelector('button') || shopViews.querySelector('[aria-pressed="true"]')).focus({preventScroll:true});
  }
}

const showMooglePortrait = trackerPortrait(document.getElementById('moogle-portrait'));
function renderMooglePlayer() {
  showMooglePortrait(_cloudUser, CHAR.lodestoneId, CHAR.name, CHAR.portrait, CHAR.avatarUrl);
  setText('moogle-player', CHAR.name || 'Your progress');
  setText('moogle-world', [CHAR.world,CHAR.activeClass].filter(Boolean).join(' · '));
}

function renderSummary() {
  const linked = moogleSnapshot();
  const note = document.getElementById('plugin-balance');
  const updated = linked?.syncedAt ? new Date(linked.syncedAt * 1000).toLocaleString() : '';
  note.hidden = !linked;
  document.getElementById('manual-balance').style.display = linked ? 'none' : 'flex';
  const tokens = linked?.plugin.moogle.tokens;
  const held = Number.isInteger(tokens) ? ` · ${tokens} Uolon Horn Tokens held` : '';
  note.textContent = `Plugin balance${updated ? ' · ' + updated : ''}${held}. Runs and checklist edits won't change your balance.`;
  setText('w-tome-action', linked ? 'Plugin balance →' : 'Update tomes →');
  const total     = wishlistTotalCost();
  const remaining = wishlistRemainingCost();
  const purchased = EVENT?.shop.filter(i => {
    const e = WISHLIST[i.id];
    return e?.state === 'purchased' || (e && e.qtyPurchased >= e.qty && e.qty > 0);
  }).length || 0;
  const projected  = projectedChallengeEarnings();
  const afterChall = Math.max(0, remaining - TOMES - projected);
  const weeksLeft  = weeksRemainingInEvent();

  _renderSummaryPanel('w', total, remaining, purchased, projected, afterChall, weeksLeft);

  renderMooglePlayer();
  const deficit = Math.max(0,remaining - TOMES);
  const funded = total - deficit;
  const percent = total ? Math.floor(100 * funded / total) : 0;
  setText('moogle-wallet', TOMES+' tomes'+(Number.isInteger(tokens) ? ' · '+tokens+' tokens' : ''));
  setText('moogle-funded', total ? percent+'%' : '—');
  document.getElementById('moogle-funding-bar').style.width = percent+'%';
  setText('moogle-funding-detail', !total ? 'Add shop items to set a goal' :
    funded+' / '+total+' including purchases · '+(deficit ? deficit+' more needed' : 'Tomes covered'));
  renderActiveChallengesWidget();
  if (document.getElementById('tab-farm-content').style.display !== 'none') renderFarm();
}

function _renderSummaryPanel(pfx, total, remaining, purchased, projected, afterChall, weeksLeft) {
  setText(`${pfx}-tomes-current`,   TOMES);
  setText(`${pfx}-tomes-needed`,    total || '—');
  const deficit = Math.max(0,remaining - TOMES);
  setText(`${pfx}-tomes-remaining`, deficit || (remaining > 0 ? 'Covered' : total > 0 ? '✓ Done!' : '—'));
  setText(`${pfx}-items-purchased`, purchased);

  const projEl = document.getElementById(`${pfx}-projections`);
  if (!projEl) return;

  if (total > 0 && remaining > 0) {
    projEl.style.display = 'flex';
    setText(`${pfx}-projected-challenges`, projected > 0 ? `+${projected}` : '0');
    const afterEl = document.getElementById(`${pfx}-after-challenges`);
    if (afterEl) {
      if (projected > 0 && afterChall > 0) afterEl.textContent = `→ still need ${afterChall} from duties`;
      else if (projected > 0 && afterChall <= 0) afterEl.textContent = '→ covers your wishlist!';
      else afterEl.textContent = '';
    }
    const paceEl = document.getElementById(`${pfx}-pace-card`);
    if (weeksLeft && weeksLeft > 0 && afterChall > 0) {
      const perWeek = Math.ceil(afterChall / weeksLeft);
      setText(`${pfx}-pace`, perWeek);
      setText(`${pfx}-weeks-left`, `tomes/wk · ${weeksLeft} wk${weeksLeft !== 1 ? 's' : ''} left`);
      if (paceEl) paceEl.style.display = '';
    } else if (afterChall <= 0) {
      setText(`${pfx}-pace`, '✓');
      setText(`${pfx}-weeks-left`, 'covered by challenges');
      if (paceEl) paceEl.style.display = '';
    } else {
      if (paceEl) paceEl.style.display = 'none';
    }
  } else {
    projEl.style.display = 'none';
  }

  // ── Token status (e.g. Uolon Horn's horn tokens) ──
  const tokEl = document.getElementById(`${pfx}-token-status`);
  if (tokEl) {
    const need = tokenNeeded(), have = tokenEarned(), avail = tokenAvailable();
    if (Number.isInteger(moogleSnapshot()?.plugin.moogle.tokens)) {
      tokEl.style.display = 'block';
      tokEl.textContent = `Uolon Horn Tokens held · ${have}` + (need ? ` / ${need} required` : '');
      tokEl.style.color = need > have ? 'var(--purple)' : 'var(--green)';
    } else if (need > 0) {
      tokEl.style.display = 'block';
      const short = Math.max(0, need - have);
      const attainable = have + avail >= need;
      tokEl.innerHTML = short <= 0 ? `🎟 Tokens: <strong>${have}/${need}</strong> ✓ covered`
        : attainable ? `🎟 Tokens: <strong>${have}/${need}</strong> — need ${short} more (still earnable)`
        : `🎟 Tokens: <strong>${have}/${need}</strong> — ⚠ need ${short} more (not earnable this event)`;
      tokEl.style.color = short <= 0 ? 'var(--green)' : (attainable ? 'var(--purple)' : 'var(--red)');
    } else if (have > 0) {
      tokEl.style.display = 'block';
      tokEl.textContent = `🎟 Tokens earned: ${have}`;
      tokEl.style.color = 'var(--text-muted)';
    } else {
      tokEl.style.display = 'none';
    }
  }
}

function renderActiveChallengesWidget() {
  if (!EVENT) return;
  const today = todayPT();
  const rows  = [];

  // Current-week weeklies only
  const weekDefs    = EVENT.weeks || [];
  const weeklies    = EVENT.challenges?.weekly || [];
  const currentWeek = weekDefs.find(wd => today >= wd.start && today <= wd.end);
  if (currentWeek) {
    weeklies
      .filter(ch => ch.week === currentWeek.week && !challengeDone(ch.id))
      .forEach(ch => rows.push({ ch, label: `Wk${currentWeek.week}` }));
  }

  // Minimog / Ultimog — only the live week's minimog is actionable;
  // expired weeks are lost, future weeks haven't unlocked (ultimog is flat)
  for (const type of ['minimog', 'ultimog']) {
    (EVENT.challenges[type] || [])
      .filter(ch => {
        if (challengeDone(ch.id)) return false;
        if (ch.week) {
          const wd = weekDefs.find(w => w.week === ch.week);
          if (!wd || today < wd.start || today > wd.end) return false;
        }
        return true;
      })
      .forEach(ch => rows.push({ ch, label: type === 'minimog' ? 'Mini' : 'Ulti' }));
  }

  const doneHtml = `<div style="font-size:11px;color:var(--green);padding:4px 0;">✓ All available challenges complete!</div>`;

  const rowHtml = (pfx) => rows.map(({ ch, label }) => `
    <div id="${pfx}ac-${ch.id}" onclick="confirmChallengeInline('${pfx}','${ch.id}')"
      style="display:flex;align-items:center;gap:8px;padding:5px 10px;
      border-radius:7px;border:1px solid var(--border);cursor:pointer;transition:all 0.2s;">
      <span style="font-size:13px;flex-shrink:0;">○</span>
      <div style="flex:1;min-width:0;">
        <span style="font-size:12px;font-weight:600;overflow-wrap:anywhere;display:block;">${esc(challengeName(ch))}</span>
      </div>
      <span style="font-size:9px;padding:1px 5px;border-radius:4px;background:rgba(107,122,150,0.15);color:var(--text-muted);flex-shrink:0;">${label}</span>
      <span style="font-size:11px;font-weight:700;color:var(--gold);flex-shrink:0;">+${ch.bonus}${ch.tokens ? `<span style="color:var(--purple);"> +${ch.tokens}🎟</span>` : ''}</span>
    </div>`).join('');

  for (const pfx of ['w', 'f']) {
    const el = document.getElementById(`${pfx}-active-weeklies`);
    if (!el) continue;
    el.innerHTML = rows.length ? rowHtml(pfx) : doneHtml;
  }
}

function confirmChallengeInline(pfx, id) {
  const el = document.getElementById(`${pfx}ac-${id}`);
  if (!el || el.dataset.confirming) return;
  el.dataset.confirming = '1';
  // Click anywhere on the row (except Yes) cancels
  el.onclick = () => renderActiveChallengesWidget();
  const ch = findChallenge(id);
  el.innerHTML = `
    <div style="flex:1;min-width:0;">
      <span style="font-size:11px;color:var(--text-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;display:block;">${ch?.name ?? id}</span>
    </div>
    <div style="display:flex;align-items:center;gap:6px;flex-shrink:0;" onclick="event.stopPropagation()">
      <span style="font-size:11px;font-weight:600;color:var(--text);">Mark completed?</span>
      <button class="btn btn-gold" style="padding:3px 10px;font-size:11px;"
        onclick="toggleChallenge('${id}')">Yes</button>
    </div>`;
}

function _challengeRow(ch, done, disabled) {
  const state = bookState(ch.id);
  if (state) done = disabled = true;
  const click = disabled ? '' : `onclick="toggleChallenge('${ch.id}')"`;
  return `
  <div ${click} style="display:flex;align-items:center;gap:10px;padding:8px 12px;border-radius:8px;
    border:1px solid ${done ? 'var(--green)' : 'var(--border)'};
    background:${done ? 'rgba(74,222,128,0.07)' : 'transparent'};
    ${disabled ? '' : 'cursor:pointer;'}transition:all 0.2s;">
    <span style="font-size:16px;flex-shrink:0;">${done ? '✓' : '○'}</span>
    <div style="flex:1;">
      <div style="font-size:12px;font-weight:600;${done ? 'text-decoration:line-through;color:var(--text-muted);' : ''}">${esc(challengeName(ch))}</div>
      ${state ? `<div style="font-size:11px;color:var(--${state === 'claimed' ? 'green' : 'gold'})">Mogpendium · ${state === 'claimed' ? 'Claimed' : 'Complete, unclaimed'}</div>` : ''}
      ${!done && moogleSnapshot()?.plugin.moogle.signals?.includes(ch.id) ? '<div style="font-size:11px;color:var(--gold)">Matching payout detected. Verify in the Mogpendium.</div>' : ''}
      ${ch.requirement != null ? `<div style="font-size:10px;color:var(--text-muted);">Requires: ${ch.requirement}</div>` : ''}
    </div>
    <div style="font-size:12px;font-weight:700;color:${done ? 'var(--green)' : 'var(--gold)'};">+${ch.bonus}${ch.tokens ? `<span style="font-size:10px;font-weight:600;color:var(--purple);margin-left:6px;white-space:nowrap;">+${ch.tokens} 🎟</span>` : ''}</div>
  </div>`;
}

// Shared helper: renders week-grouped challenges into el.
// Falls back to flat rendering if no week metadata or challenges lack week fields.
function _renderWeekGrouped(challenges, weekDefs, el) {
  if (!el) return;
  if (!challenges.length) { el.innerHTML = `<div style="font-size:11px;color:var(--text-muted);">No tasks yet.</div>`; return; }
  if (!weekDefs.length || !challenges.some(ch => ch.week)) {
    el.innerHTML = challenges.map(ch => _challengeRow(ch, !!CHALLENGES[ch.id], false)).join('');
    return;
  }
  const today  = todayPT();
  const byWeek = {};
  challenges.forEach(ch => { const w = ch.week || 1; (byWeek[w] = byWeek[w] || []).push(ch); });
  el.innerHTML = [...weekDefs].sort((a,b) => b.week-a.week).map(wd => {
    const chs = byWeek[wd.week] || [];
    if (!chs.length || today < wd.start) return '';
    const expired = today > wd.end;
    const badge = expired
      ? `<span style="font-size:9px;padding:1px 6px;border-radius:4px;background:rgba(107,122,150,0.15);color:var(--text-muted);">Ended</span>`
      : `<span style="font-size:9px;padding:1px 6px;border-radius:4px;background:rgba(74,222,128,0.15);color:var(--green);">Active</span>`;
    return `
    <div style="margin-bottom:14px;${expired ? 'opacity:0.4;pointer-events:none;' : ''}">
      <div style="display:flex;align-items:center;gap:8px;margin-bottom:8px;">
        <span style="font-size:10px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:var(--text-muted);">Week ${wd.week}</span>
        <span style="font-size:10px;color:var(--text-muted);">${fmtDate(wd.start)} – ${fmtDate(wd.end)}</span>
        ${badge}
      </div>
      <div style="display:flex;flex-direction:column;gap:8px;">${chs.map(ch => _challengeRow(ch, !!CHALLENGES[ch.id], expired)).join('')}</div>
    </div>`;
  }).join('');
}

function renderChallenges() {
  if (!EVENT) return;
  const weekDefs = EVENT.weeks || [];

  // Minimog — week-grouped if any have a week field, otherwise flat
  const minimog = EVENT.challenges['minimog'] || [];
  _renderWeekGrouped(minimog, minimog.some(ch => ch.week) ? weekDefs : [], document.getElementById('challenges-minimog'));

  // Ultimog — always flat
  const ultimogEl = document.getElementById('challenges-ultimog');
  const ultimog = EVENT.challenges['ultimog'] || [];
  if (ultimogEl) {
    if (!ultimog.length) ultimogEl.innerHTML = `<div style="font-size:11px;color:var(--text-muted);">No ultimog tasks for this event.</div>`;
    else ultimogEl.innerHTML = ultimog.map(ch => _challengeRow(ch, !!CHALLENGES[ch.id], false)).join('');
  }

  // Weekly — week-grouped
  _renderWeekGrouped(EVENT.challenges['weekly'] || [], weekDefs, document.getElementById('challenges-weekly'));
  document.getElementById('book-history').innerHTML = bookHistory();
}

function renderAnnouncements() {
  const card    = document.getElementById('farm-announcements');
  const content = document.getElementById('announcements-content');
  if (!card || !content || !EVENT) return;
  const list = EVENT.announcements || [];
  if (!list.length) { card.style.display = 'none'; return; }
  card.style.display = 'block';
  content.innerHTML = list.map(a => `
    <div style="padding:10px 14px;border-radius:8px;border:1px solid var(--border);margin-bottom:8px;${a.type === 'tip' ? 'border-left:3px solid var(--gold);' : a.type === 'warning' ? 'border-left:3px solid var(--red);' : ''}">
      ${a.title ? `<div style="font-size:13px;font-weight:600;margin-bottom:4px;color:var(--text);">${a.title}</div>` : ''}
      <div style="font-size:12px;color:var(--text-muted);line-height:1.6;">${a.body}</div>
    </div>`).join('');
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  TABS + PAST EVENTS
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

function switchTab(name) {
  ['wishlist', 'farm', 'challenges', 'history'].forEach(t => {
    const content = document.getElementById(`tab-${t}-content`);
    const btn     = document.getElementById(`tab-btn-${t}`);
    if (content) content.style.display = t === name ? 'block' : 'none';
    if (btn)     btn.classList.toggle('active', t === name);
  });
  if (name === 'farm') { renderFarm(); renderTomeHistory(); }
  if (name === 'history') renderPastEvents();
}

const _pastExpanded = {};  // { [eventKey]: boolean }

function togglePastEvent(key) {
  _pastExpanded[key] = !_pastExpanded[key];
  const body = document.getElementById(`past-body-${key}`);
  const icon = document.getElementById(`past-icon-${key}`);
  if (body) body.style.display = _pastExpanded[key] ? 'block' : 'none';
  if (icon) icon.textContent   = _pastExpanded[key] ? '▼' : '▶';
}

function bookHistory() {
  const ev = ALL_EVENTS.find(e => e.key === 'moogle-2026-astronomy-1');
  if (!ev || !moogleSnapshot()?.plugin.moogle.book) return '';
  const lines = [];
  for (const [group,entries] of Object.entries(ev.challenges)) {
    for (const ch of entries) {
      const status = bookState('first_' + ch.id);
      if (status) lines.push(`<div>${cap(group)}${ch.week ? ' · Week ' + ch.week : ''} — ${status === 'claimed' ? 'Claimed' : 'Complete, unclaimed'}</div>`);
    }
  }
  return lines.length ? `<details class="card" style="margin-top:14px;font-size:12px;line-height:1.8"><summary style="cursor:pointer;color:var(--gold)">${ev.name} · ${lines.length} completed</summary>${lines.join('')}</details>` : '';
}

function renderPastEvents() {
  const el = document.getElementById('tab-history-content');
  if (!el) return;
  const past = ALL_EVENTS.filter(e => !e.active);
  if (!past.length) {
    el.innerHTML = `<div class="card" style="text-align:center;padding:32px;color:var(--text-muted);">No past events recorded yet.</div>`;
    return;
  }
  el.innerHTML = past.map(ev => {
    const itemCount  = (ev.shop || []).length;
    const isExpanded = !!_pastExpanded[ev.key];

    const shopRows = (ev.shop || []).map(item => {
      const imgTag = item.img
        ? `<img src="${item.img}" style="width:36px;height:36px;object-fit:contain;image-rendering:pixelated;flex-shrink:0;" onerror="this.style.display='none'">`
        : `<span style="width:36px;height:36px;display:inline-flex;align-items:center;justify-content:center;background:var(--gold-dim);border-radius:6px;font-size:18px;flex-shrink:0;">🎁</span>`;
      const collectResource = COLLECT_CATEGORY_MAP[item.category];
      const collectHref = item.collectId != null
        ? `https://ffxivcollect.com/${collectResource}/${item.collectId}`
        : `https://ffxivcollect.com/${collectResource}?search=${encodeURIComponent(item.collectName || item.name)}`;
      const collectLink = (item.unique && collectResource)
        ? `<a href="${collectHref}" target="_blank" rel="noopener" style="font-size:10px;color:var(--text-muted);margin-left:6px;" onclick="event.stopPropagation()" title="View on FFXIV Collect">🔗</a>`
        : '';
      return `
        <div style="display:flex;align-items:center;gap:10px;padding:6px 0;border-bottom:1px solid var(--border);">
          ${imgTag}
          <div style="flex:1;min-width:0;">
            <div style="font-size:12px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${item.name}${collectLink}</div>
            <div style="font-size:10px;color:var(--text-muted);">${cap(item.category)}</div>
          </div>
          <div style="font-size:12px;font-weight:700;color:var(--gold);flex-shrink:0;">${item.cost}</div>
        </div>`;
    }).join('');

    return `
    <div class="card" style="margin-bottom:14px;">
      <div onclick="togglePastEvent('${ev.key}')" style="display:flex;justify-content:space-between;align-items:center;cursor:pointer;gap:8px;flex-wrap:wrap;">
        <div style="display:flex;align-items:center;gap:10px;flex:1;min-width:0;">
          <span id="past-icon-${ev.key}" style="font-size:10px;color:var(--text-muted);flex-shrink:0;">${isExpanded ? '▼' : '▶'}</span>
          <div style="min-width:0;">
            <div class="font-cinzel" style="font-size:0.9rem;font-weight:600;color:var(--gold);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${ev.name}</div>
            <div style="font-size:10px;color:var(--text-muted);">${ev.tomeType || ''} &nbsp;·&nbsp; ${itemCount} items</div>
          </div>
        </div>
        <div style="text-align:right;font-size:11px;color:var(--text-muted);flex-shrink:0;">
          ${ev.start ? fmtDate(ev.start) + ' → ' + fmtDate(ev.end) : ''}
          ${ev.patch ? `<div>Patch ${ev.patch}</div>` : ''}
        </div>
      </div>
      <div id="past-body-${ev.key}" style="display:${isExpanded ? 'block' : 'none'};margin-top:12px;border-top:1px solid var(--border);padding-top:12px;">
        ${shopRows}
      </div>
    </div>`;
  }).join('');
}
