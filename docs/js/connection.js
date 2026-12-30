const el = id => document.getElementById(id);

export function mountConnection(host, chars, dashboard = null) {
  const eligible = chars.filter(c => /^\d+$/.test(c.lodestoneId) && c.characterWorld);
  host.hidden = false;
  if (!eligible.length) {
    host.insertAdjacentHTML('beforeend','<p>Save a Lodestone character and home world in <a href="/series/">Series Tracker</a> first.</p>');
    return;
  }
  host.insertAdjacentHTML('beforeend',`
    <label for="pair-character">Saved character</label>
    <select id="pair-character"></select>
    <p id="pair-server"></p>
    <p>Paste the one-time code into <strong>/aetherlog → Sync</strong> within 10 minutes. Keep it private.</p>
    <p>Generating a code immediately replaces the existing connection for this character. Revoking removes the connection and its snapshot. Manual saves are kept.</p>
    <button id="pair-link">Generate code</button>
    <button id="pair-revoke">Revoke link</button>
    <p id="pair-status" role="status"></p>
    <button id="copy-code" hidden>Copy code</button>
    <span id="copy-status" role="status"></span>`);
  const select = el('pair-character');
  const output = el('pair-status');
  const copy = el('copy-code');
  const link = el('pair-link');
  const revoke = el('pair-revoke');
  const controls = [select,link,revoke];
  if (dashboard) controls.push(dashboard);
  el('pair-server').textContent = 'Check that the server in Sync is ' + location.origin + '.';
  for (const c of eligible) select.add(new Option(c.characterName + ' @ ' + c.characterWorld,c.lodestoneId));
  let timer;
  function clearCode() {
    clearTimeout(timer);
    output.textContent = el('copy-status').textContent = '';
    copy.hidden = true;
  }
  select.onchange = clearCode;
  window.addEventListener('pagehide',clearCode);
  copy.onclick = async () => {
    try {
      await navigator.clipboard.writeText(output.textContent);
      el('copy-status').textContent = 'Copied';
    } catch { el('copy-status').textContent = 'Select the code and copy it manually.'; }
  };
  for (const action of ['link','revoke']) {
    el('pair-' + action).onclick = async () => {
      const id = select.value;
      const character = eligible.find(c => c.lodestoneId === id);
      const name = select.selectedOptions[0].text;
      if (action === 'revoke' && !confirm('Revoke the link and delete the snapshot for ' + name + '?')) return;
      if (action === 'link' && (character.plugin || !copy.hidden) &&
          !confirm('Replace the current link or code for ' + name + '?')) return;
      clearCode();
      controls.forEach(control => control.disabled = true);
      output.textContent = 'Working…';
      try {
        const response = await fetch('/api/plugin/' + action, {
          method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({id})
        });
        if (!response.ok) throw new Error();
        const result = await response.json();
        if (action === 'link' && result.code) {
          output.textContent = result.code;
          copy.hidden = false;
          timer = setTimeout(() => { clearCode(); output.textContent = 'Code expired.'; },600000);
        } else if (result.revoked) {
          output.textContent = 'Link revoked.';
          delete character.plugin;
          delete character.syncedAt;
          if (dashboard?.value === id) dashboard.onchange();
        } else throw new Error();
      } catch { output.textContent = 'Could not update the connection. Check your sign-in and try again.'; }
      finally { controls.forEach(control => control.disabled = false); }
    };
  }
  if (dashboard) {
    const follow = () => {
      if (eligible.some(c => c.lodestoneId === dashboard.value)) select.value = dashboard.value;
      clearCode();
    };
    dashboard.addEventListener('change',follow);
    follow();
  }
}

export async function initConnection() {
  const status = el('account');
  try {
    const response = await fetch('/api/me');
    if (response.status === 401) {
      status.textContent = 'Sign in to manage a saved character.';
      const sign = el('sign-in');
      if (['127.0.0.1','localhost'].includes(location.hostname)) {
        sign.href = '/test-character?returnTo=/connect/';
        sign.textContent = 'Sign in locally';
      }
      sign.hidden = false;
      return;
    }
    if (!response.ok) throw new Error();
    const user = await response.json();
    status.textContent = 'Signed in as ' + user.username;
    const toggle = el('show-sync');
    toggle.checked = showConnection(user);
    el('preference').hidden = false;
    toggle.onchange = () => {
      try {
        if (toggle.checked) localStorage.setItem(connectionKey(user),'1');
        else localStorage.removeItem(connectionKey(user));
        el('preference-status').textContent = 'Saved. Refresh any open tracker tabs to see the change.';
      } catch {
        toggle.checked = !toggle.checked;
        el('preference-status').textContent = 'Browser storage unavailable. Preference unchanged.';
      }
    };
    const chars = await fetch('/api/characters');
    if (!chars.ok) throw new Error();
    mountConnection(el('pairing'),await chars.json());
  } catch { status.textContent = 'Could not load your account. Refresh and try again.'; }
}
