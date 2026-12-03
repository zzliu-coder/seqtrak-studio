/* Wi-Fi credentials stay in this Studio installation. Only successful connections change recency. */
(function () {
  'use strict';

  function profiles(change) {
    return new Promise(function (resolve, reject) {
      const open = indexedDB.open('seqtrak-wifi-profiles', 1);
      open.onupgradeneeded = () => open.result.createObjectStore('networks');
      open.onerror = () => reject(open.error);
      open.onsuccess = function () {
        const db = open.result;
        const tx = db.transaction('networks', change ? 'readwrite' : 'readonly');
        const store = tx.objectStore('networks');
        let entries;
        const read = store.get('recent');
        read.onsuccess = function () {
          entries = read.result || [];
          if (change) {
            entries = change(entries);
            store.put(entries, 'recent');
          }
        };
        tx.oncomplete = () => { db.close(); resolve(entries); };
        tx.onabort = () => { db.close(); reject(tx.error); };
      };
    });
  }

  function remember(network, replacement) {
    return profiles(function (entries) {
      const entry = replacement || entries.find(item => item.network === network);
      if (!entry) return entries;
      return [entry, ...entries.filter(item => item.network !== network)].slice(0, 10);
    });
  }

  window.SeqtrakWifiProfiles = {
    names: async () => (await profiles()).map(item => item.network),
    password: async function (network) {
      const entry = (await profiles()).find(item => item.network === network);
      if (!entry) throw new Error('请输入这个网络的密码');
      const bytes = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: entry.iv }, entry.key, entry.encrypted);
      return new TextDecoder().decode(bytes);
    },
    remember: async function (network, newPassword) {
      if (!newPassword) { await remember(network); return; }
      const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(newPassword));
      await remember(network, { network, key, iv, encrypted });
    }
  };
})();
