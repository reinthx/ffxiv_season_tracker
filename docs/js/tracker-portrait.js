function portraitStorage(key, value) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('aetherlog-portraits', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('portraits');
    request.onerror = request.onblocked = () => reject();
    request.onsuccess = () => {
      const db = request.result;
      try {
        const tx = db.transaction('portraits', value === undefined ? 'readonly' : 'readwrite');
        const store = tx.objectStore('portraits');
        const op = value === undefined ? store.get(key) : value === null ? store.delete(key) : store.put(value,key);
        tx.oncomplete = () => resolve(op.result);
        tx.onabort = () => reject();
      } catch (error) { reject(error); }
      finally { db.close(); }
    };
  });
}

// Read-only tracker view. Never substitute browser artwork on someone else's share.
function trackerPortrait(frame) {
  const image = frame.querySelector('img');
  const initials = frame.querySelector('span');
  let key, objectUrl;
  return async function update(user, id, name, portrait, avatar) {
    const account = user?.discordId || user?.id || user?.username;
    const next = JSON.stringify([account,id,name,portrait,avatar]);
    if (key === next) return;
    key = next;
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    objectUrl = null;
    initials.textContent = name ? name.split(/\s+/).map(word => word[0]).join('').slice(0,2) : '✦';
    const urls = [portrait,avatar].filter(Boolean);
    function fallback() {
      const url = urls.shift();
      image.hidden = !url;
      initials.hidden = !!url;
      image.classList.toggle('standing-crop',!!url && url !== avatar);
      image.style.objectPosition = '50% 15%';
      if (url) image.src = url;
      else image.removeAttribute('src');
    }
    image.onerror = fallback;
    fallback();
    if (!account || !id) return;
    try {
      const custom = await portraitStorage([account,id]);
      if (!custom || key !== next) return;
      objectUrl = URL.createObjectURL(custom.file);
      image.hidden = false;
      initials.hidden = true;
      image.classList.remove('standing-crop');
      image.style.objectPosition = custom.position;
      image.src = objectUrl;
    } catch { /* Keep the public portrait if local storage is unavailable. */ }
  };
}
