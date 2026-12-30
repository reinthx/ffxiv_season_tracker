// Session entries retain the actual payout so undo reverses exactly one run.
// Keep manual and plugin logs separate, even if a character reconnects mid-session.
const farmSessions = new Map();
const farmField = id => document.getElementById(id);
const farmCategory = farmField('farm-category');
const farmPriority = farmField('farm-priority');
const farmBonuses = farmField('farm-bonuses');
const farmSearch = farmField('farm-search');
const farmPlayed = farmField('farm-played');
const farmRows = farmField('run-counters');

function farmSession() {
  const key = JSON.stringify([EVENT.key,CHAR.lodestoneId || CHAR.name,CHAR.world,!!moogleSnapshot()]);
  if (!farmSessions.has(key)) farmSessions.set(key,new Map());
  return farmSessions.get(key);
}

function payoutRange(duty) {
  const [low,high=low] = String(duty.tomes).split('-').map(Number);
  return {low,high};
}

function addRunTomes(id, payout) {
  const duty = EVENT?.duties.find(d => d.id === id);
  if (!duty || EVENT_IS_UPCOMING) return;
  const {low, high} = payoutRange(duty);
  if (low === high) payout = low;
  if (!Number.isInteger(payout) || payout < low || payout > high) return;
  const log = farmSession();
  if (!log.has(id)) log.set(id,[]);
  log.get(id).push(payout);
  applyFarmRun(duty,payout);
}

function removeRunTomes(id) {
  const duty = EVENT?.duties.find(d => d.id === id);
  if (!duty || EVENT_IS_UPCOMING) return;
  const entries = farmSession().get(id);
  if (entries?.length) applyFarmRun(duty,-entries.pop());
}

function applyFarmRun(duty, delta) {
  if (moogleSnapshot()) {
    renderFarm();
    return;
  }
  const before = TOMES;
  TOMES = Math.max(0,TOMES+delta);
  farmField('inp-tomes').value = TOMES;
  recordTomeHistory(TOMES-before,(delta > 0 ? 'Run: ' : 'Undid run: ')+duty.name);
  persist();
  queueQuantitySave();
  renderSummary();
  renderTomeHistory();
}

function resetSessionRuns() {
  farmSession().clear();
  farmPlayed.checked = false;
  renderFarm();
  showToast('Session cleared. Tome balance unchanged.');
}

function renderFarmCategoryFilters() {
  if (!EVENT) return;
  const previous = farmCategory.value;
  const categories = [...new Set(EVENT.duties.map(d => d.category))];
  const names = {pvp:'PvP',msq:'MSQ',gold_saucer:'Gold Saucer',alliance:'Alliance raids'};
  farmCategory.replaceChildren(new Option('All categories','all'),
    ...categories.map(key => new Option(names[key] || cap(key),key)));
  if (categories.includes(previous)) farmCategory.value = previous;
}

function farmDuration(minutes) {
  const h = Math.floor(minutes/60), m = minutes%60;
  return [h && h+'h',m && m+'m'].filter(Boolean).join(' ') || '0m';
}

// Compare repeating each duty until the target is reached. Rank by the
// lower payout to avoid assuming every match is a win.
function dutyPlan(duty, target) {
  const {low,high} = payoutRange(duty);
  const minRuns = Math.ceil(target/high), runs = Math.ceil(target/low);
  const minutes = runs*duty.avgMinutes, minMinutes = minRuns*duty.avgMinutes;
  const count = minRuns === runs ? runs : minRuns+'–'+runs;
  const duration = (minMinutes === minutes ? '' : farmDuration(minMinutes)+'–') + farmDuration(minutes);
  return {duty,low,high,runs,minutes,duration,count};
}

function renderRouteOutput(target,shortfall,bonus,plan) {
  const output = farmField('route-output');
  const remaining = wishlistRemainingCost();
  const explanation = remaining+' outstanding − '+TOMES+' on hand'+(bonus ? ' − '+bonus+' projected' : '');
  let heading, detail, metrics = '';
  if (!wishlistTotalCost()) {
    heading = 'Set a wishlist goal';
    detail = 'Choose items in the shop to compare runs and time. You can already log duties below.';
  } else if (!remaining) {
    heading = 'Wishlist purchased';
    detail = 'All planned purchases are complete.';
  } else if (!shortfall) {
    heading = 'Tome cost covered';
    detail = 'You have '+TOMES+' of the '+remaining+' tomes needed for remaining purchases.';
  } else if (!target) {
    heading = 'Projected challenges cover the gap';
    detail = shortfall+' more tomes needed · '+bonus+' projected from challenges. No duty runs needed if you earn those rewards.';
  } else {
    heading = plan ? plan.duty.name : 'No matching duties';
    detail = explanation+' = '+target+' tomes to farm';
    if (plan) metrics = `<div class="farm-metrics">
      <div><strong>${target}</strong>Tomes needed</div>
      <div><strong>${plan.count}</strong>${plan.runs === 1 ? 'Run' : 'Runs'}</div>
      <div><strong>${plan.duration}</strong>Estimated time</div>
    </div>`;
  }
  const note = target && plan ? 'Repeating one duty · '+(farmPriority.value === 'time' ? 'Shortest time' : 'Fewest runs')+
    ' at minimum payout · Queue time excluded' : '';
  output.innerHTML = `<h3>${esc(heading)}</h3><p>${esc(detail)}</p>${metrics}${note ? '<small>'+note+'</small>' : ''}`;
  const tokens = tokenNeeded();
  setText('f-token-status',tokens ? 'Uolon Horn Tokens · '+tokenEarned()+' / '+tokens+' required separately' : '');
}

function dutyRow(plan, count) {
  const {duty,low,high,runs,duration} = plan;
  const variable = low !== high;
  const payout = variable ? `<select aria-label="Tomes earned"><option value="">Payout</option>
    ${Array.from({length:high-low+1},(_,i)=>`<option value="${low+i}">${low+i} tomes</option>`).join('')}</select>` : '';
  return `<article class="farm-row" data-duty="${esc(duty.id)}" aria-label="${esc(duty.name)}">
    <div><strong>${esc(duty.name)}</strong><small>${esc(duty.tomes)} tomes · ~${duty.avgMinutes} min per run</small></div>
    <div class="farm-estimate">${runs ? plan.count+(runs===1?' run':' runs')+'<small>~'+duration+'</small>' : ''}</div>
    <div class="farm-controls">${EVENT_IS_UPCOMING ? 'Planning only' : `${payout}
      <button data-action="undo" aria-label="Undo last run" ${count?'':'disabled'}>−</button>
      <strong>${count}</strong>
      <button data-action="add" aria-label="Log run" ${variable?'disabled':''}>+</button>`}</div>
  </article>`;
}

function renderFarm() {
  if (!EVENT) return;
  const log = farmSession();
  const shortfall = Math.max(0,wishlistRemainingCost()-TOMES);
  const bonus = farmBonuses.value === 'none' ? 0 : projectedChallengeEarnings(farmBonuses.value === 'live');
  const target = Math.max(0,shortfall-bonus);
  const duties = [...new Map(EVENT.duties.map(d => [d.id,d])).values()];
  const plans = duties.filter(d => farmCategory.value === 'all' || farmCategory.value === d.category)
    .map(d => dutyPlan(d,target));
  plans.sort((a,b) => farmPriority.value === 'time'
    ? a.minutes-b.minutes || a.runs-b.runs : a.runs-b.runs || a.minutes-b.minutes);
  renderRouteOutput(target,shortfall,bonus,plans[0]);

  let runs=0, earned=0, minutes=0;
  for (const duty of duties) {
    const entries = log.get(duty.id) || [];
    runs += entries.length;
    earned += entries.reduce((sum,n)=>sum+n,0);
    minutes += entries.length*duty.avgMinutes;
  }
  setText('session-runs',runs);
  setText('session-tomes',earned);
  setText('session-time',farmDuration(minutes));
  farmField('farm-reset').disabled = !runs;
  setText('farm-log-help',EVENT_IS_UPCOMING ? 'Logging opens when the event starts.' :
    (moogleSnapshot() ? 'Runs only count toward this session. Your synced balance updates the plan.' :
    'Logging a run updates your balance. Reset keeps your tomes.')+' For variable rewards, choose the actual payout first.');

  const query = farmSearch.value.trim().toLowerCase();
  const visible = plans.filter(({duty}) => duty.name.toLowerCase().includes(query)
    && (!farmPlayed.checked || log.get(duty.id)?.length));
  const active = document.activeElement;
  const previous = active.closest('.farm-row');
  farmRows.innerHTML = visible.map(plan => dutyRow(plan,log.get(plan.duty.id)?.length || 0)).join('') ||
    '<p>No duties match these filters.</p>';
  if (previous) {
    const next = [...farmRows.children].find(row => row.dataset.duty === previous.dataset.duty);
    const button = next?.querySelector('button:enabled[data-action="'+active.dataset.action+'"]');
    (button || next?.querySelector('select,button:enabled') || farmSearch).focus({preventScroll:true});
  }
}

farmCategory.onchange = farmPriority.onchange = farmBonuses.onchange = farmPlayed.onchange = farmSearch.oninput = renderFarm;
farmRows.onchange = event => {
  event.target.closest('.farm-row').querySelector('[data-action="add"]').disabled = !event.target.value;
};
farmRows.onclick = event => {
  const button = event.target.closest('button');
  if (!button) return;
  const row = button.closest('.farm-row');
  if (button.dataset.action === 'undo') removeRunTomes(row.dataset.duty);
  else addRunTomes(row.dataset.duty,Number(row.querySelector('select')?.value));
};
