// Local artwork is never included in tracker saves, share links or plugin sync.
const characterPortrait = (() => {
  const el = id => document.getElementById(id);
  const dialog = el('portrait-editor');
  const frame = el('frame');
  const picture = el('portrait');
  const preview = el('pose');
  const file = el('portrait-file');
  const save = el('save-pose');
  const restore = el('restore');
  const message = el('portrait-message');
  const x = el('pose-x'), y = el('pose-y');
  let current, draft, previewUrl, displayUrl;

  function render() {
    if (displayUrl) URL.revokeObjectURL(displayUrl);
    const {custom, character} = current;
    displayUrl = custom ? URL.createObjectURL(custom.file) : null;
    const sources = [displayUrl, character.portraitUrl, character.avatarUrl].filter(Boolean);
    function next() {
      const url = sources.shift();
      picture.hidden = !url;
      el('initials').hidden = !!url;
      if (!url) return picture.removeAttribute('src');
      picture.classList.toggle('standing-crop',url !== displayUrl && url !== character.avatarUrl);
      picture.style.objectPosition = url === displayUrl ? custom.position : '50% 15%';
      picture.src = url;
    }
    picture.onerror = next;
    next();
  }

  function position() {
    preview.style.objectPosition = x.value + '% ' + y.value + '%';
  }
  x.oninput = y.oninput = position;

  async function stage(blob, offset = '50% 50%') {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    draft = null;
    previewUrl = null;
    preview.hidden = save.disabled = true;
    message.textContent = '';
    if (!blob) return;
    if (!['image/jpeg','image/png','image/webp'].includes(blob.type)) {
      message.textContent = 'Choose a PNG, JPEG or WebP image.';
      return;
    }
    const url = previewUrl = URL.createObjectURL(blob);
    preview.src = url;
    try {
      await preview.decode();
      if (previewUrl !== url) return;
      draft = blob;
      [x.value,y.value] = offset.split(' ').map(parseFloat);
      position();
      preview.hidden = save.disabled = false;
    } catch {
      if (previewUrl === url) message.textContent = 'Could not open this image.';
    }
  }

  frame.onclick = () => {
    restore.hidden = !current.custom;
    stage(current.custom?.file,current.custom?.position);
    dialog.showModal();
  };
  file.onchange = () => stage(file.files[0]);
  dialog.onclose = () => {
    file.value = '';
    stage(null);
    preview.removeAttribute('src');
  };

  async function commit(value) {
    const target = current;
    save.disabled = restore.disabled = file.disabled = true;
    try {
      await portraitStorage(target.key,value);
      if (current !== target) return;
      current.custom = value;
      render();
      dialog.close();
    } catch {
      message.textContent = 'Unable to save. Check browser storage permissions and free space.';
    } finally {
      restore.disabled = file.disabled = false;
      save.disabled = !draft;
    }
  }
  save.onclick = () => commit({ file:draft, position:preview.style.objectPosition });
  restore.onclick = () => commit(null);

  return async (account, character) => {
    const target = current = { character, key:[account,character.lodestoneId] };
    el('initials').textContent = (character.characterName || '✦').split(/\s+/).map(s => s[0]).join('').slice(0,2);
    frame.hidden = false;
    frame.disabled = true;
    render();
    try {
      target.custom = await portraitStorage(target.key);
      if (target === current && target.custom) render();
    } catch { /* The Lodestone fallback still works without persistent storage. */ }
    finally { if (target === current) frame.disabled = false; }
  };
})();
