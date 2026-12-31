// A draft belongs to an account, character and hunt. Keep the exact request
// until it is acknowledged, even when the player makes more edits meanwhile.
const moogleSaves = new Map();
const moogleRetryDelays = [1000, 3000, 10000];
const moogleCloudField = id => document.getElementById('moogle-cloud' + id);

function moogleScope() {
  if (!_cloudUser || !EVENT) return null;
  const account = _cloudUser.discordId || _cloudUser.id || _cloudUser.username;
  return JSON.stringify([account, CHAR.lodestoneId || '', EVENT.key]);
}

function moogleCloudState() {
  const key = moogleScope();
  if (!key) return null;
  if (!moogleSaves.has(key)) {
    const [account, character, event] = JSON.parse(key);
    const prefix = 'aetherlog:moogle-draft:' + key + ':';
    const state = {
      key, account, character, prefix, url:'/api/moogle/' + encodeURIComponent(event),
      revision:null, draft:null, phase:'loading', failures:0, busy:false, timer:null
    };
    try {
      const drafts = Object.keys(localStorage).filter(name => name.startsWith(prefix))
        .map(name => JSON.parse(localStorage.getItem(name)));
      state.draft = drafts.sort((a,b) => b.updatedAt - a.updatedAt)[0] || null;
      if (state.draft) {
        state.revision = state.draft.base;
        state.draftJson = JSON.stringify(state.draft);
        state.phase = state.draft.blocked ? 'conflict' : 'pending';
      }
    } catch {}
    moogleSaves.set(key, state);
  }
  return moogleSaves.get(key);
}

function showMoogleSave(state = moogleCloudState()) {
  if (state && state.key !== moogleScope()) return;
  const host = moogleCloudField('');
  const status = moogleCloudField('-status');
  const phase = state?.character ? state.phase : 'local';
  const messages = {
    local:'Progress is stored in this browser.', loading:'Checking cloud save…',
    ready:'Cloud save is up to date.', empty:'Changes will save to the cloud.',
    pending:'Cloud save pending…', saving:'Saving to the cloud…',
    retrying:'Cloud save unavailable. Retrying…',
    failed:'Cloud sync failed. Try again to sync this browser’s progress.',
    signin:'Sign in again to sync this browser’s progress.',
    conflict:'The cloud save changed elsewhere. Choose which progress to keep.'
  };
  host.hidden = false;
  host.dataset.state = phase;
  const message = messages[phase] + (state?.draft && state.storageFailed
    ? ' This tab is holding unsaved edits. Keep it open until sync succeeds.' : '');
  if (status.textContent !== message) status.textContent = message;
  moogleCloudField('-retry').hidden = !['failed','retrying'].includes(phase);
  moogleCloudField('-signin').hidden = phase !== 'signin';
  moogleCloudField('-load').hidden = phase !== 'conflict';
  moogleCloudField('-keep').hidden = phase !== 'conflict';
  for (const suffix of ['-retry','-load','-keep']) moogleCloudField(suffix).disabled = !!state?.busy;
}

function stashMoogleDraft(state) {
  state.draft.updatedAt = Date.now();
  try {
    const existing = localStorage.getItem(state.prefix + state.draft.id);
    if (existing && existing !== state.draftJson) state.draft.id = crypto.randomUUID();
    state.draftJson = JSON.stringify(state.draft);
    localStorage.setItem(state.prefix + state.draft.id, state.draftJson);
    state.storageFailed = false;
  } catch { state.storageFailed = true; }
}

function clearMoogleDraft(state) {
  const draft = state.draft;
  if (!draft) return;
  try {
    const key = state.prefix + draft.id;
    if (localStorage.getItem(key) === state.draftJson) localStorage.removeItem(key);
  } catch {}
  state.draft = null;
  state.draftJson = null;
}

function currentMoogleBody() {
  const challengeJson = type => JSON.stringify(filterChallenges(type));
  return {
    lodestone_id: CHAR.lodestoneId,
    wishlist: JSON.stringify(WISHLIST),
    tomes_current: TOMES,
    weekly_objectives: challengeJson('weekly'),
    standard_objectives: challengeJson('standard'),
    minimog_challenges: challengeJson('minimog'),
    ultimog_challenges: challengeJson('ultimog')
  };
}

function applyMoogleBody(body) {
  WISHLIST = JSON.parse(body.wishlist || '{}');
  TOMES = body.tomes_current;
  CHALLENGES = Object.assign({}, ...[
    'weekly_objectives','standard_objectives','minimog_challenges','ultimog_challenges'
  ].map(key => JSON.parse(body[key] || '{}')));
  if (moogleSnapshot()) applyPluginBalance();
  else {
    persist();
    document.getElementById('inp-tomes').value = TOMES;
    renderAll();
  }
}

function applyMoogleCloud(save) {
  applyMoogleBody({
    wishlist:save.wishlist, tomes_current:save.tomesCurrent,
    weekly_objectives:save.weeklyObjectives, standard_objectives:save.standardObjectives,
    minimog_challenges:save.minimogChallenges, ultimog_challenges:save.ultimogChallenges
  });
}

function scheduleMoogleSave(state, delay) {
  clearTimeout(state.timer);
  state.timer = setTimeout(() => flushMoogleSave(state), delay);
}

function saveToCloud(delay = 0) {
  const state = moogleCloudState();
  if (!state?.character) return;
  state.draft ??= {id:crypto.randomUUID(), base:state.revision, sent:null, blocked:false};
  state.draft.body = currentMoogleBody();
  stashMoogleDraft(state);
  if (state.draft.blocked) { showMoogleSave(state); return; }
  if (!state.busy && state.phase !== 'retrying') {
    state.phase = 'pending';
    state.failures = 0;
    scheduleMoogleSave(state, delay);
  }
  showMoogleSave(state);
}

function queueQuantitySave() { saveToCloud(750); }

async function readMoogleCloud(state) {
  const url = state.url + '?character=' + encodeURIComponent(state.character);
  const response = await fetch(url, {
    cache:'no-store', headers:{'X-Moogle-Account':state.account}, signal:AbortSignal.timeout(12000)
  });
  if (response.status === 404) return null;
  if (!response.ok) throw response;
  const save = await response.json();
  if (!Number.isSafeInteger(save.revision) || save.revision < 1) throw new Error('Missing cloud revision');
  return save;
}

function exactMoogleRevision(state, save) {
  return save?.lodestoneId === state.character ? save.revision : 0;
}

function blockMoogleDraft(state) {
  state.draft.blocked = true;
  state.phase = 'conflict';
  stashMoogleDraft(state);
}

function moogleSyncFailure(state, error) {
  const status = error instanceof Response ? error.status : null;
  if (status === 401 || status === 403) { state.phase = 'signin'; return; }
  const delay = moogleRetryDelays[state.failures++];
  if (state.draft && delay && (!status || status === 408 || status === 429 || status >= 500)) {
    const retryAfter = error.headers?.get('Retry-After');
    const wait = retryAfter ? (/^\d+$/.test(retryAfter)
      ? Number(retryAfter) * 1000 : Date.parse(retryAfter) - Date.now()) : 0;
    state.phase = 'retrying';
    scheduleMoogleSave(state, Math.min(2147483647, Math.max(delay, wait || 0)));
  } else state.phase = 'failed';
}

function moogleAccountActive(state) {
  const key = moogleScope();
  return key && JSON.parse(key)[0] === state.account;
}

async function flushMoogleSave(state) {
  if (!moogleAccountActive(state) || state.busy || !state.draft || state.draft.blocked) return;
  state.busy = true;
  state.phase = 'saving';
  showMoogleSave(state);
  try {
    const draft = state.draft;
    if (draft.base === null) {
      const revision = exactMoogleRevision(state, await readMoogleCloud(state));
      if (!moogleAccountActive(state)) return;
      if (revision) { blockMoogleDraft(state); return; }
      draft.base = 0;
    }
    draft.sent ??= JSON.stringify({...draft.body, baseRevision:draft.base});
    stashMoogleDraft(state);
    const response = await fetch(state.url, {
      method:'PUT', headers:{'Content-Type':'application/json', 'X-Moogle-Account':state.account}, body:draft.sent,
      signal:AbortSignal.timeout(12000)
    });
    if (response.status === 409) { blockMoogleDraft(state); return; }
    if (!response.ok) throw response;
    const revision = Number(response.headers.get('X-Moogle-Revision'));
    if (!Number.isSafeInteger(revision) || revision < 1) throw new Error('Missing save acknowledgement');
    state.revision = revision;
    state.failures = 0;
    if (draft.sent === JSON.stringify({...draft.body, baseRevision:draft.base})) {
      clearMoogleDraft(state);
      state.phase = 'ready';
    } else {
      draft.base = revision;
      draft.sent = null;
      stashMoogleDraft(state);
      state.phase = 'pending';
      scheduleMoogleSave(state, 0);
    }
  } catch (error) { moogleSyncFailure(state, error); }
  finally {
    state.busy = false;
    showMoogleSave(state);
  }
}

async function loadFromCloud() {
  const state = moogleCloudState();
  showMoogleSave(state);
  if (!state) return;
  if (state.draft) {
    applyMoogleBody(state.draft.body);
    if (!state.busy && !state.draft.blocked) await flushMoogleSave(state);
    return;
  }
  if (state.busy) return;
  if (moogleSnapshot()) applyPluginBalance();
  state.busy = true;
  state.phase = 'loading';
  showMoogleSave(state);
  try {
    const save = await readMoogleCloud(state);
    if (!moogleAccountActive(state)) return;
    const revision = exactMoogleRevision(state, save);
    if (state.draft) {
      if (revision !== (state.draft.base ?? 0)) blockMoogleDraft(state);
      else scheduleMoogleSave(state, 0);
      return;
    }
    state.revision = revision;
    state.phase = save ? 'ready' : 'empty';
    if (state.key !== moogleScope()) return;
    if (save) applyMoogleCloud(save);
  } catch (error) { moogleSyncFailure(state, error); }
  finally {
    state.busy = false;
    showMoogleSave(state);
  }
}

async function resolveMoogleConflict(replace) {
  const state = moogleCloudState();
  if (!state?.draft?.blocked || state.busy) return;
  const question = replace ? 'Replace the cloud wishlist, tome balance and checklist with this browser’s copy?'
    : 'Discard the unsynced edits and use the cloud save?';
  if (!confirm(question)) return;
  const body = state.draft.body;
  state.busy = true;
  showMoogleSave(state);
  try {
    const cloud = await readMoogleCloud(state);
    if (state.key !== moogleScope()) return;
    if (state.draft.body !== body) {
      showToast('More edits were made. Choose again to resolve the conflict.');
      return;
    }
    state.revision = exactMoogleRevision(state, cloud);
    if (replace) {
      state.draft.base = state.revision;
      state.draft.sent = null;
      state.draft.blocked = false;
      state.failures = 0;
      stashMoogleDraft(state);
      scheduleMoogleSave(state, 0);
    } else {
      if (cloud) applyMoogleCloud(cloud);
      else applyMoogleBody({tomes_current:0});
      clearMoogleDraft(state);
    }
    state.phase = replace ? 'pending' : cloud ? 'ready' : 'empty';
  } catch {
    document.getElementById('moogle-cloud-status').textContent = 'Could not check the cloud save. Your edits are still pending.';
    return;
  } finally {
    state.busy = false;
    if (state.key === moogleScope()) {
      for (const suffix of ['-load','-keep']) moogleCloudField(suffix).disabled = false;
    }
  }
  showMoogleSave(state);
}

moogleCloudField('-retry').onclick = () => {
  const state = moogleCloudState();
  if (!state) return;
  clearTimeout(state.timer);
  state.failures = 0;
  if (state.draft) flushMoogleSave(state);
  else loadFromCloud();
};
moogleCloudField('-load').onclick = () => resolveMoogleConflict(false);
moogleCloudField('-keep').onclick = () => resolveMoogleConflict(true);
window.addEventListener('online', () => {
  for (const state of moogleSaves.values()) {
    if (state.draft && ['pending','failed','retrying'].includes(state.phase)) {
      state.failures = 0;
      scheduleMoogleSave(state, 0);
    }
  }
});
