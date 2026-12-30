// One calendar day starts at the Frontline reset. Old date-only readings
// retain their original labels because their exact observation time is unknown.
const xpActivity = (() => {
  const DAY = 86400000;
  const resetDay = ms => Math.floor((ms - 15 * 3600000) / DAY);
  const dayOf = iso => Date.parse(iso) / DAY;
  const iso = day => new Date(day * DAY).toISOString().slice(0,10);
  const label = day => fmtDS(iso(day));
  const el = id => document.getElementById(id);
  const modes = ['CC casual','CC ranked','Frontline','Rival Wings'];
  const results = ['Unknown','Win','Loss','1st','2nd','3rd'];
  let cumulative = false, selected = null, lastKey, lastStats;

  function key() {
    if (seriesSnapshot()) return XP_HIST_KEY + ':' + S.charLodestoneId + ':' + CURRENT_SERIES.num;
    const identity = S.charLodestoneId || (S.charName ? S.charName + '@' + S.charWorld : 'guest');
    return XP_HIST_KEY + ':manual:' + identity + ':' + CURRENT_SERIES.num;
  }

  function readings() {
    try {
      // Only migrate the old unscoped manual history into the anonymous view.
      const legacy = !S.charName && !S.charLodestoneId ? localStorage.getItem(XP_HIST_KEY) : null;
      const data = JSON.parse(localStorage.getItem(key()) || legacy || '[]');
      return data.filter(r => r && /^\d{4}-\d{2}-\d{2}$/.test(r.date) &&
        r.date >= CURRENT_SERIES.patchStart && r.date <= CURRENT_SERIES.patchEnd &&
        Number.isFinite(dayOf(r.date)) && Number.isSafeInteger(r.totalXP) && r.totalXP >= 0);
    } catch { return []; }
  }

  function record() {
    if (_viewingShare) return;
    const linked = seriesSnapshot();
    const source = linked?.plugin.pvp || S;
    const day = resetDay(linked?.syncedAt ? linked.syncedAt * 1000 : Date.now());
    const date = iso(day);
    const totalXP = xpToStartLevel(source.level) + source.xp;
    const history = readings();
    const last = history.at(-1);
    if (last?.date > date || (last?.totalXP === totalXP && (linked || last.date === date))) return;
    if (last?.date === date) {
      last.firstXP ??= last.totalXP;
      last.totalXP = totalXP;
    } else history.push({date,totalXP});
    try { localStorage.setItem(key(),JSON.stringify(history)); } catch {}
  }

  function calendarData() {
    const today = Math.min(resetDay(Date.now()),dayOf(CURRENT_SERIES.patchEnd));
    const range = Number(el('xp-range').value);
    const start = Math.max(dayOf(CURRENT_SERIES.patchStart),range ? today-range+1 : -Infinity);
    const history = readings();
    const points = new Map(history.map(r => [dayOf(r.date),r]));
    const matches = seriesSnapshot()?.plugin.pvp.matches || [];
    const firstMatch = Math.min(...matches.map(m => resetDay(m[0]*1000)));
    const days = [];
    for (let day=start;day<=today;day++) {
      const point = points.get(day);
      const rows = matches.filter(m => resetDay(m[0]*1000) === day);
      const before = points.get(day-1)?.totalXP ?? point?.firstXP;
      const change = point && Number.isSafeInteger(before) ? point.totalXP - before : null;
      // Never add an observed match to a change that may already include it.
      const observed = rows.reduce((sum,m) => sum+m[3],0);
      // A late sync can reflect yesterday's match after today's reset.
      // Use deltas only before the window covered by the match log.
      const gain = day >= firstMatch ? observed || null : change !== null && change >= 0 ? change : null;
      days.push({day,rows,total:point?.totalXP,gain,change});
    }
    return days;
  }

  function describe(d) {
    const details = [label(d.day)];
    if (d.gain != null) details.push('+' + fmt(d.gain) + ' XP' + (d.rows.length ? ' in matches' : ' between readings'));
    else details.push(d.change < 0 ? 'Adjusted reading' : 'Gain unknown');
    if (d.total != null) details.push(fmt(d.total) + ' XP total');
    if (d.rows.length) details.push(d.rows.length + ' match' + (d.rows.length === 1 ? '' : 'es'));
    return details.join(' · ');
  }

  function renderLog(days) {
    const log = el('xp-log');
    log.replaceChildren();
    el('xp-all').hidden = selected == null;
    el('xp-log-title').textContent = selected == null ? 'Recent history' : label(selected);
    function line(date,text,xp) {
      const row = document.createElement('div');
      for (const value of [date,text,xp]) {
        const span = document.createElement('span');
        span.textContent = value;
        row.append(span);
      }
      log.append(row);
    }
    for (const d of days.slice().reverse()) {
      if (selected != null && selected !== d.day) continue;
      for (const [seconds,mode,result,xp] of d.rows) {
        const time = new Date(seconds*1000).toISOString().slice(11,16);
        line(label(Math.floor(seconds*1000/DAY)),modes[mode] + ' · ' + results[result] + ' · ' + time + ' UTC',xp ? '+' + fmt(xp) : 'XP unknown');
      }
      if (d.total != null) {
        const delta = !d.rows.length && d.gain != null ? ' · +'+fmt(d.gain) : '';
        line(label(d.day),d.change < 0 ? 'Adjusted total' : 'Recorded total'+delta,fmt(d.total) + ' XP');
      }
    }
    if (!log.children.length) log.textContent = selected == null ? 'No readings yet. Save progress to start tracking.' : 'No data recorded for this reset.';
  }

  function plot(days,stats) {
    const max = cumulative ? Math.max(1,stats.goalXP,...days.map(d=>d.total || 0))
      : Math.max(1,...days.map(d=>d.gain || 0));
    const y = xp => 96 - xp / max * 88;
    const x = i => (i+.5)*100/days.length;
    const chart = el('xp-plot');
    const cells = el('xp-calendar');
    chart.replaceChildren();
    cells.replaceChildren();
    for (const name of ['Mon','Tue','Wed','Thu','Fri','Sat','Sun']) {
      const heading = document.createElement('span');
      heading.textContent = name;
      cells.append(heading);
    }
    const segments = [];
    const select = day => {
      selected = selected === day ? null : day;
      for (const button of cells.querySelectorAll('button')) button.setAttribute('aria-pressed',String(+button.dataset.day === selected));
      renderLog(days);
    };
    days.forEach((d,i) => {
      const tip = describe(d);
      const cell = document.createElement('button');
      cell.type = 'button';
      if (i === 0) cell.style.gridColumnStart = String((d.day + 3) % 7 + 1);
      cell.dataset.day = d.day;
      cell.title = tip;
      cell.setAttribute('aria-label',tip);
      cell.setAttribute('aria-pressed',String(selected === d.day));
      if (d.gain != null) {
        cell.className = d.gain ? 'gain' : 'zero';
        cell.style.setProperty('--strength',Math.min(100,25+d.gain/60)+'%');
      }
      cell.onclick = () => select(d.day);
      cells.append(cell);
      const bar = document.createElement('div');
      bar.title = tip;
      bar.onclick = cell.onclick;
      const value = cumulative ? d.total : d.gain;
      if (value != null) {
        const mark = document.createElement('i');
        if (cumulative) {
          mark.className = 'point';
          mark.style.top = y(value)+'%';
          const previous = days[i-1]?.total;
          if (previous != null) segments.push('<line x1="'+x(i-1)+'" y1="'+y(previous)+'" x2="'+x(i)+'" y2="'+y(value)+'"/>');
        } else mark.style.height = Math.max(1,96-y(value))+'%';
        bar.append(mark);
      }
      chart.append(bar);
    });
    if (cumulative) {
      const goal = y(stats.goalXP);
      chart.insertAdjacentHTML('afterbegin','<svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><line class="target" x1="0" y1="'+goal+'" x2="100" y2="'+goal+'"/>'+segments.join('')+'</svg>');
    }
    if (!days.some(d => cumulative ? d.total != null : d.gain != null)) {
      const empty = document.createElement('span');
      empty.textContent = cumulative ? 'No recorded totals in this range' : 'Waiting for a match or another XP reading';
      chart.append(empty);
    }
    el('xp-start').textContent = days.length ? label(days[0].day) : '';
    el('xp-end').textContent = days.length > 1 ? label(days.at(-1).day) : '';
    renderLog(days);
  }

  function render(stats) {
    lastStats = stats;
    el('xp-activity').hidden = _viewingShare;
    if (_viewingShare) {
      for (const id of ['xp-log','xp-plot','xp-calendar']) el(id).replaceChildren();
      return;
    }
    if (lastKey !== key()) selected = null;
    lastKey = key();
    const days = calendarData();
    if (!days.some(d=>d.day === selected)) selected = null;
    const active = days.filter(d=>d.gain > 0);
    const sum = active.reduce((n,d)=>n+d.gain,0);
    let run = 0, longest = 0;
    for (const d of days) {
      run = d.gain > 0 ? run + 1 : 0;
      longest = Math.max(longest,run);
    }
    el('xp-daily').setAttribute('aria-pressed',String(!cumulative));
    el('xp-total').setAttribute('aria-pressed',String(cumulative));
    el('xp-summary').textContent = cumulative ? 'Goal · '+fmt(stats.goalXP)+' XP' : active.length ? '+'+fmt(sum)+' XP' : '—';
    el('xp-active').textContent = active.length + ' active ' + (active.length === 1 ? 'day' : 'days');
    el('xp-stats').replaceChildren();
    for (const [name,value] of [
      ['XP / active day',active.length ? fmt(Math.round(sum/active.length)) : '—'],
      ['Best day',active.length ? fmt(Math.max(...active.map(d=>d.gain))) : '—'],
      ['Best streak',longest ? longest+(longest===1?' day':' days') : '—']
    ]) {
      const item = document.createElement('div');
      item.textContent = name;
      const number = document.createElement('strong');
      number.textContent = value;
      item.append(number);
      el('xp-stats').append(item);
    }
    const totals = days.filter(d=>d.total != null);
    const first = totals[0], last = totals.at(-1);
    const pace = totals.length > 1 ? (last.total-first.total)/(last.day-first.day) : 0;
    const estimate = pace > 0 && stats.xpRemain > 0 ? ' · Est. '+label(last.day+Math.ceil(stats.xpRemain/pace)) : '';
    el('xp-pace').textContent = (cumulative
      ? (pace > 0 ? fmt(Math.round(pace))+' XP/day between readings'+estimate+'. ' : 'Two increasing totals on different days give a forecast. ') +
        (stats.minXpPerDay ? fmt(stats.minXpPerDay)+' XP/day needed.' : stats.xpRemain ? 'Series ended.' : 'Goal reached.')
      : 'Recorded match XP or changes between nearby readings. Missing days are unknown.');
    plot(days,stats);
  }

  el('xp-range').onchange = () => { selected = null; render(lastStats); };
  el('xp-all').onclick = () => { selected = null; render(lastStats); };
  el('xp-daily').onclick = () => { cumulative = false; render(lastStats); };
  el('xp-total').onclick = () => { cumulative = true; render(lastStats); };
  return {record,render};
})();
