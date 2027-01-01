(() => {
  const el = id => document.getElementById(id);
  const day = todayPT();
  const date = iso => new Date(iso.slice(0,10) + 'T00:00:00Z')
    .toLocaleDateString(undefined, { month:'short', day:'numeric', timeZone:'UTC' });
  el('today').textContent = date(day) + ' · ' + day.slice(0,4);
  const relativeTime = new Intl.RelativeTimeFormat(undefined, {numeric:'auto'});
  let selectedCharacter, currentSeries;

  function updateStatus() {
    const now = Date.now();
    const resetDay = frontlineResetDay(now);
    const next = new Date((resetDay + 1) * DAY_MS + FRONTLINE_RESET_MS);
    const reset = el('frontline-reset');
    reset.dateTime = next.toISOString();
    reset.textContent = next.toLocaleString(undefined, {
      month:'short', day:'numeric', hour:'numeric', minute:'2-digit', timeZoneName:'short'
    });

    const pvp = selectedCharacter?.plugin?.pvp;
    const activity = el('frontline-activity');
    activity.hidden = !pvp || pvp.series !== currentSeries || !pvp.matches?.some(([seconds, mode]) =>
      mode === 2 && seconds * 1000 <= now && frontlineResetDay(seconds * 1000) === resetDay);
    activity.textContent = activity.hidden ? '' : 'Frontline played this reset';

    const character = selectedCharacter;
    el('sync').hidden = !character?.plugin;
    el('sync-label').textContent = character?.plugin ? 'Plugin snapshot' : '';
    const time = el('sync-time');
    time.hidden = !character?.plugin || !character.syncedAt;
    if (time.hidden) {
      time.removeAttribute('datetime');
      time.removeAttribute('title');
      time.textContent = '';
      return;
    }
    const synced = new Date(character.syncedAt * 1000);
    const minutes = Math.floor(Math.max(0, now - synced.getTime()) / 60000);
    time.dateTime = synced.toISOString();
    time.title = synced.toLocaleString();
    time.textContent = minutes < 1 ? 'just now'
      : minutes < 60 ? relativeTime.format(-minutes, 'minute')
      : minutes < 1440 ? relativeTime.format(-Math.floor(minutes / 60), 'hour')
      : relativeTime.format(-Math.floor(minutes / 1440), 'day');
  }

  updateStatus();
  window.setInterval(updateStatus, 60000);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) updateStatus();
  });

  async function load(path) {
    const r = await fetch(path);
    if (r.status === 404 || r.status === 401) return null;
    if (!r.ok) throw new Error('Could not load ' + path);
    return r.json();
  }

  const series = load('/data/series.json').then(data => {
    const current = data.series.find(s => s.current);
    if (!current) return;
    currentSeries = current.num;
    updateStatus();
    el('series-end').textContent = 'Series ' + current.num +
      (current.patchEnd ? ' · Ends ' + date(current.patchEnd) : '');
    return { ...data, current };
  }).catch(() => null);

  const hunt = load('/data/moogle_events.json').then(data => {
    const active = data.events.find(e => e.active && e.start <= day && day <= e.end);
    const next = data.events.find(e => (e.active || e.upcoming) && e.start > day);
    el('moogle-card-badge').textContent = active ? 'ACTIVE · Ends ' + date(active.end)
      : next ? 'Starts ' + date(next.start) : 'Between hunts';
    return active;
  }).catch(() => null);

  function metric(title, note, value, max) {
    const heading = document.createElement('strong');
    heading.textContent = title;
    const nodes = [heading];
    if (max > 0) {
      const bar = document.createElement('progress');
      bar.max = max;
      bar.value = Math.min(max, value);
      bar.setAttribute('aria-label', title);
      nodes.push(bar);
    }
    nodes.push(note);
    return nodes;
  }

  async function pvp(c) {
    const data = await series;
    if (!data) return ['Series data unavailable.'];
    const params = new URLSearchParams(c.data);
    const live = c.plugin?.pvp;
    const linked = live?.series === data.current.num;
    if (!linked && !params.has('l')) return ['Set your PvP level and goal in Series Tracker.'];
    const level = linked ? live.level : Math.max(1, Number(params.get('l')) || 1);
    const goal = Math.max(1, Number(params.get('g')) || 25);
    const thresholds = data.levelThresholds;
    const start = n => thresholds[n-1] ?? thresholds.at(-1) + (n-thresholds.length)*(data.extraLevelCost || 20000);
    const xp = start(level) + (linked ? live.xp : Math.max(0, Number(params.get('x')) || 0));
    const left = start(goal) - xp;
    return metric('Level ' + level + ' / ' + goal,
      (left > 0 ? left.toLocaleString() + ' XP to goal' : 'Goal reached') + (linked ? '' : ' · Saved level'), xp, start(goal));
  }

  // Unscoped legacy saves can be returned as fallbacks. Never attribute those to a specific character.
  async function saved(path, c) {
    const data = await load(path + '?character=' + encodeURIComponent(c.lodestoneId));
    return data?.lodestoneId === c.lodestoneId ? data : null;
  }

  async function moogle(c) {
    const event = await hunt;
    if (!event) return ['Browse rewards and past hunts.'];
    const live = c.plugin?.moogle?.event === event.key ? c.plugin.moogle : null;
    const save = await saved('/api/moogle/' + encodeURIComponent(event.key), c);
    if (!live && !save) return ['Start a wishlist for ' + event.name + '.'];
    const tomes = live?.tomes ?? save.tomesCurrent;
    const wishes = JSON.parse(save?.wishlist || '{}');
    let cost = 0;
    for (const item of event.shop) {
      const wish = wishes[item.id];
      if (wish?.state !== 'wished') continue;
      const qty = item.unique ? 1 : Math.max(1, Number(wish.qty) || 1);
      const bought = item.unique ? 0 : Number(wish.qtyPurchased) || 0;
      cost += item.cost * Math.max(0, qty - bought);
    }
    const week = event.weeks?.find(w => w.start <= day && day <= w.end);
    const objective = event.challenges?.weekly?.find(o => o.week === week?.week);
    const state = live?.book?.[objective?.id];
    const done = state === 'claimed' || state === 'complete' || JSON.parse(save?.weeklyObjectives || '{}')[objective?.id];
    const summary = !save ? 'No saved wishlist' : !cost ? 'No outstanding wishes'
      : tomes >= cost ? 'Tome cost covered' : (cost-tomes) + ' tomes short';
    return metric(tomes + (cost ? ' / ' + cost : '') + ' tomes',
      summary + (done ? ' · Weekly complete' : ''), tomes, cost);
  }

  let relics;
  async function relic(c) {
    const key = 'shadowbringers-resistance';
    const save = await saved('/api/artifacts/' + key, c);
    const jobs = JSON.parse(save?.trackedJobs || '[]');
    if (!jobs.length) return ['Choose a job to start tracking Resistance weapons.'];
    relics ??= load('/data/artifacts.json');
    const exp = (await relics).expansions.find(e => e.key === key);
    const states = JSON.parse(save.steps || '{}');
    const done = (job, step) => ['done','collect-owned'].includes(
      states[(step.kind === 'onetime' ? '*' : job) + ':' + step.n]) ||
      resistanceStageProves(exp, c.plugin?.resistance, job, step.n);
    const active = jobs.map(job => ({job, step:exp.steps.find(s => !done(job,s))})).filter(j => j.step);
    const first = active[0];
    return metric(active.length + ' active · ' + (jobs.length-active.length) + ' complete',
      first ? first.job + ' · ' + first.step.quest : 'All tracked weapons complete',
      jobs.length-active.length, jobs.length);
  }

  let selection = 0, account;
  function show(c) {
    const generation = ++selection;
    selectedCharacter = c;
    updateStatus();
    document.querySelector('.horizon').classList.add('personal');
    el('intro').textContent = c.lodestoneTitle || 'Character overview';
    el('welcome').textContent = c.characterName || c.label || 'Adventurer';
    el('prompt').hidden = true;
    el('profile').hidden = false;
    el('world').textContent = c.characterWorld || '';
    el('job').textContent = [c.lodestoneClass, c.lodestoneClassLevel && 'Lv. ' + c.lodestoneClassLevel].filter(Boolean).join(' · ');
    el('company').textContent = c.lodestoneFC || '';
    characterPortrait(account,c);
    for (const [id, read] of [['pvp',pvp],['moogle',moogle],['relic',relic]]) {
      const row = el(id+'-card').querySelector('.reading');
      row.textContent = 'Loading…';
      read(c).catch(() => ['Progress unavailable. Open tracker to retry.']).then(nodes => {
        if (generation === selection) row.replaceChildren(...nodes);
      });
    }
  }

  async function init() {
    const user = await load('/api/me');
    if (!user) return;
    account = user.discordId || user.id || user.username;
    const auth = el('discord-auth-widget');
    auth.querySelector('a').hidden = true;
    const menu = auth.querySelector('details');
    menu.hidden = false;
    menu.querySelector('summary').textContent = user.username;
    document.addEventListener('click', e => { if (!auth.contains(e.target)) menu.open = false; });
    addConnectionShortcut(user,el('landing-profile-menu'));
    el('logout').onclick = async () => {
      await fetch('/auth/logout', {method:'POST'});
      location.reload();
    };
    const chars = await load('/api/characters');
    if (!chars?.length) {
      el('prompt').textContent = 'Save a character in Series Tracker to start your overview.';
      return;
    }

    const select = el('character');
    for (const c of chars) select.add(new Option([c.characterName || c.label, c.characterWorld].filter(Boolean).join(' @ '), c.lodestoneId));
    select.onchange = () => {
      const c = chars[select.selectedIndex];
      show(c);
    };
    select.hidden = chars.length === 1;
    el('world').hidden = !select.hidden;
    const preferred = chars.find(c => c.plugin) || chars[0];
    select.value = preferred.lodestoneId;
    select.onchange();
    if (showConnection(user)) {
      const { mountConnection } = await import('./connection.js');
      const panel = el('pairing');
      panel.innerHTML = '<summary>Sync settings</summary>';
      mountConnection(panel,chars,select);
      panel.insertAdjacentHTML('beforeend','<p><a class="aetherlog-home" href="/connect/">Manage visibility</a></p>');
    }
  }
  init().catch(() => { el('prompt').textContent = 'Character overview unavailable. You can still open any tracker.'; });
})();
