/* Liaison Bluetooth de la page de l'écran quand elle est ouverte hors de l'écran (Bluefy, Chrome Android).
   La page (e87-emblem/data/index.html) utilise window.E87Ble à la place de ses requêtes HTTP.
   Protocole : e87-emblem/src/ble_link.h (état, commandes), ble_link.cpp (INFO), ble_ota.h (fichiers). */
(function () {
  'use strict';
  const SERVICE = '87e00001-4b4d-4e57-8a10-0b1e87000001';
  const COMMAND = '87e00002-4b4d-4e57-8a10-0b1e87000001';
  const STATE = '87e00003-4b4d-4e57-8a10-0b1e87000001';
  const OTA = '87e00004-4b4d-4e57-8a10-0b1e87000001';   // fichiers + état complet en JSON (0.4.6 et plus)
  const MODES = ['bmw', 'm', 'radar', 'eyes', 'off', 'image'];
  const OTA_ERRORS = {
    4: 'Envoi annulé.', 10: 'L’écran est déjà en train de se mettre à jour.', 11: 'Fichier trop gros pour l’écran.',
    12: 'L’écran n’a pas pu préparer sa mémoire.', 13: 'Paquets reçus dans le désordre : réessayez.',
    14: 'Envoi trop rapide pour l’écran : réessayez.', 15: 'Écriture en mémoire impossible.',
    16: 'Fichier abîmé pendant l’envoi : réessayez.', 17: 'Installation refusée par l’écran.',
    18: 'Envoi interrompu trop longtemps.', 19: 'Ce fichier n’est pas du bon type.'
  };

  let device = null, cmd = null, stateChar = null, ota = null;
  let packet = null, info = null, sequence = 0, pending = null, listeners = [];
  const pause = ms => new Promise(r => setTimeout(r, ms));
  const changed = () => listeners.forEach(fn => { try { fn(); } catch (_) { /* page */ } });

  function parseState(v) {
    if (!v || v.byteLength !== 20 || v.getUint8(0) !== 0xA2) throw new Error('Protocole Bluetooth incompatible.');
    return {
      brightness: v.getUint8(3), revision: v.getUint32(4, true), requestId: v.getUint16(12, true),
      result: v.getUint8(14), legacyMode: MODES[v.getUint8(2)] || 'bmw', speed10: v.getUint8(15) >> 1, sd: !!(v.getUint8(15) & 1)
    };
  }
  /* [0xB9, 2, JSON] (lecture) ou [0xBA, JSON] (notification) ; [0xB9, 1, version] avant la 0.4.6. */
  function parseInfo(v) {
    if (!v || v.byteLength < 3) return null;
    const bytes = new Uint8Array(v.buffer, v.byteOffset, v.byteLength), text = s => new TextDecoder().decode(bytes.subarray(s));
    try {
      if (bytes[0] === 0xBA) return JSON.parse(text(1));
      if (bytes[0] === 0xB9 && bytes[1] === 2) return JSON.parse(text(2));
      if (bytes[0] === 0xB9 && bytes[1] === 1) return { fw: text(2), legacy: true };
    } catch (_) { /* paquet tronqué */ }
    return null;
  }
  function onState(e) {
    let p;
    try { p = parseState(e.target.value); } catch (_) { return; }
    packet = p;
    if (pending && p.requestId === pending.id) {
      const w = pending; pending = null; clearTimeout(w.timer);
      if (p.result === 0) w.resolve(); else w.reject(new Error(p.result === 2 ? 'Réglage modifié ailleurs : réessayez.' : 'Réglage refusé par l’écran.'));
    }
    changed();
  }
  function onLost() { close(); changed(); }

  function close() {
    const d = device;
    device = cmd = stateChar = ota = null;
    packet = info = null;
    if (pending) { const w = pending; pending = null; clearTimeout(w.timer); w.reject(new Error('Liaison Bluetooth coupée.')); }
    if (otaWaiter) { const w = otaWaiter; otaWaiter = null; w(18, 0); }
    if (d) { d.removeEventListener('gattserverdisconnected', onLost); try { if (d.gatt.connected) d.gatt.disconnect(); } catch (_) { /* déjà coupé */ } }
  }

  async function connect() {
    if (!navigator.bluetooth) throw new Error('Ce navigateur ne gère pas le Bluetooth. Sur iPhone : ouvrez cette page dans Bluefy, ou utilisez le Wi-Fi BMW_Shadow.');
    close();
    let target;
    try { target = await navigator.bluetooth.requestDevice({ filters: [{ services: [SERVICE] }] }); }
    catch (e) { throw new Error(e && e.name === 'NotFoundError' ? 'Aucun écran choisi.' : 'Recherche Bluetooth impossible.'); }
    try {
      device = target;
      target.addEventListener('gattserverdisconnected', onLost);
      const gatt = await target.gatt.connect();
      const svc = await gatt.getPrimaryService(SERVICE);
      const c = await svc.getCharacteristic(COMMAND), st = await svc.getCharacteristic(STATE);
      let first = null;   // lecture chiffrée : l'iPhone demande le code d'appairage la première fois
      for (let i = 0; !first; i++) {
        try { first = await st.readValue(); }
        catch (e) { if (i >= 20 || !gatt.connected) throw new Error('Appairage refusé ou annulé.'); await pause(1500); }   // le temps de taper le code
      }
      packet = parseState(first);
      st.addEventListener('characteristicvaluechanged', onState);
      await st.startNotifications();
      try {
        const o = await svc.getCharacteristic(OTA);
        info = parseInfo(await o.readValue());
        o.addEventListener('characteristicvaluechanged', onOta);
        await o.startNotifications();
        ota = o;
      } catch (_) { ota = null; info = null; /* firmware antérieur à 0.4.0 */ }
      cmd = c; stateChar = st;
      changed();
    } catch (e) { close(); throw e; }
  }

  function status() {
    if (!cmd || !packet) throw new Error('Écran non connecté en Bluetooth.');
    const i = info || {};
    const mode = i.mode || packet.legacyMode;
    const speed = typeof i.speed === 'number' ? i.speed : (packet.speed10 ? packet.speed10 / 10 : 1);
    return {
      protocol: 1, firmware: i.fw || 'ancienne', transport: 'ble',
      display: { width: 480, height: 480, ready: packet.result !== 4 && i.ready !== 0 },
      state: { mode, brightness: packet.brightness, speed, revision: packet.revision },
      media: { sd: i.sd !== undefined ? !!i.sd : packet.sd, customImage: !!i.img },
      update: { server: false, state: 'idle', message: '', progress: 0, available: '', wifi: '' }
    };
  }

  function setState(p) {
    return new Promise((resolve, reject) => {
      if (!cmd || !packet) return reject(new Error('Écran non connecté en Bluetooth.'));
      if (pending) return reject(new Error('Un réglage est déjà en cours.'));
      const cur = status().state;
      const mode = MODES.indexOf(p.mode !== undefined ? p.mode : cur.mode);
      const b = p.brightness !== undefined ? p.brightness : cur.brightness;
      const sp = p.speed !== undefined ? p.speed : cur.speed;
      if (mode < 0) return reject(new Error('Mode inconnu.'));
      if (mode > 3 && (!info || info.legacy)) return reject(new Error('Mettez d’abord l’écran à jour (Mises à jour) pour utiliser ce mode en Bluetooth.'));
      sequence = sequence % 65535 + 1;
      const v = new DataView(new ArrayBuffer(12));
      [0xA1, 1, 7, mode, b, Math.max(1, Math.min(100, Math.round(sp * 10)))].forEach((x, i) => v.setUint8(i, x));
      v.setUint16(6, sequence, true);
      v.setUint32(8, packet.revision, true);
      const timer = setTimeout(() => { if (pending) { pending = null; reject(new Error('L’écran n’a pas confirmé.')); } }, 8000);
      pending = { id: sequence, timer, resolve: () => resolve(status()), reject };
      const w = cmd.writeValueWithResponse ? cmd.writeValueWithResponse(v.buffer) : cmd.writeValue(v.buffer);
      w.catch(() => { if (pending && pending.id === sequence) { clearTimeout(timer); pending = null; reject(new Error('Envoi Bluetooth refusé.')); } });
    });
  }

  // ---------- Fichiers (mise à jour) ----------
  let otaWaiter = null, acked = 0, mtu = 23, failed = 0;
  function onOta(e) {
    const v = e.target.value;
    if (v.byteLength && v.getUint8(0) === 0xBA) { const i = parseInfo(v); if (i) { info = i; changed(); } return; }
    if (v.byteLength < 8 || v.getUint8(0) !== 0xB1) return;
    const code = v.getUint8(1), written = v.getUint32(2, true);
    mtu = v.getUint16(6, true) || mtu;
    if (code === 0) acked = written;
    if (code >= 4) failed = code;
    if (otaWaiter && (code !== 0 || otaWaiter.progress)) { const w = otaWaiter; otaWaiter = null; w(code, written); }
  }
  function otaWait(ms, progress) {
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => { otaWaiter = null; reject(new Error('L’écran ne répond plus.')); }, ms);
      otaWaiter = code => { clearTimeout(t); resolve(code); };
      otaWaiter.progress = progress;
    });
  }
  const otaErr = c => new Error(OTA_ERRORS[c] || 'Refus de l’écran (' + c + ').');
  const fast = buf => ota.writeValueWithoutResponse ? ota.writeValueWithoutResponse(buf) : ota.writeValue(buf);
  const safe = buf => ota.writeValueWithResponse ? ota.writeValueWithResponse(buf) : ota.writeValue(buf);

  /* target : 'firmware' | 'filesystem' | 'image' ; data : Uint8Array ; sha : Uint8Array(32). Résout false si déjà identique. */
  async function sendFile(target, data, sha, onProgress) {
    if (!ota) throw new Error(cmd ? 'Mettez d’abord l’écran à jour par le Wi-Fi BMW_Shadow : sa version ne reçoit pas de fichier en Bluetooth.' : 'Écran non connecté en Bluetooth.');
    const start = new Uint8Array(38);
    start[0] = 0xB0; start[1] = target === 'filesystem' ? 1 : target === 'image' ? 2 : 0;
    new DataView(start.buffer).setUint32(2, data.length, true); start.set(sha, 6);
    failed = 0;
    const ready = otaWait(15000);
    await safe(start);
    const first = await ready;
    if (first === 3) return false;
    if (first !== 1) throw otaErr(first);
    const chunk = Math.max(20, Math.min(mtu - 3, 512) - 5);
    acked = 0;
    let sent = 0, shown = 0;
    try {
      while (sent < data.length) {
        if (failed) throw otaErr(failed);
        while (sent - acked >= 16384) { const c = await otaWait(15000, true); if (c !== 0) throw otaErr(c); }
        const n = Math.min(chunk, data.length - sent);
        const pkt = new Uint8Array(5 + n);
        pkt[0] = 0xB2; new DataView(pkt.buffer).setUint32(1, sent, true);
        pkt.set(data.subarray(sent, sent + n), 5);
        await fast(pkt);
        sent += n;
        if (onProgress && Date.now() - shown > 250) { shown = Date.now(); onProgress(sent / data.length); }
      }
      while (acked < data.length) { const c = await otaWait(15000, true); if (c !== 0) throw otaErr(c); }
      const done = otaWait(20000);
      await safe(new Uint8Array([0xB3]));
      const end = await done;
      if (end !== 2) throw otaErr(end);
      if (target === 'image') info = { ...info, img: 1 };
      return true;
    } catch (e) {
      try { if (ota) await safe(new Uint8Array([0xB4])); } catch (_) { /* liaison coupée */ }
      throw e;
    }
  }

  window.E87Ble = {
    available: !!navigator.bluetooth,
    connect, status, setState, sendFile,
    connected: () => !!(cmd && packet),
    disconnect() { close(); changed(); },
    onChange(fn) { listeners.push(fn); }
  };
})();
