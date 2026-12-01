/* Pont AB Studio -> Web Bluetooth (iPhone : navigateur Bluefy ; Android et PC : Chrome).
   Remplace AndroidBridge. Protocole : e87-emblem/src/ble_link.h */
(function () {
  'use strict';
  const SERVICE = '87e00001-4b4d-4e57-8a10-0b1e87000001';
  const COMMAND = '87e00002-4b4d-4e57-8a10-0b1e87000001';
  const STATE = '87e00003-4b4d-4e57-8a10-0b1e87000001';
  const OTA = '87e00004-4b4d-4e57-8a10-0b1e87000001';
  const otaHook = (name, arg) => later(() => window.E87Ota && window.E87Ota[name](arg));
  const MODES = ['bmw', 'm', 'radar', 'eyes'];

  let device = null, command = null, stateChar = null, latest = null;
  let ready = false, connecting = false, sequence = 0, pending = null;

  const later = fn => setTimeout(fn, 0);
  function reply(id, promise) {
    promise.then(value => window.nativeReply(id, { ok: true, value }),
      e => window.nativeReply(id, { ok: false, error: (e && e.message) || String(e) }));
  }
  const event = (type, value) => later(() => window.nativeEvent && window.nativeEvent(type, value));

  function parse(view) {
    if (!view || view.byteLength !== 20) throw new Error('Protocole BLE incompatible.');
    const u8 = i => view.getUint8(i), u32 = i => view.getUint32(i, true);
    if (u8(0) !== 0xA2 || u8(1) !== 1 || u8(2) > 3 || u8(3) > 100 || u8(14) > 4) throw new Error('Protocole BLE incompatible.');
    const state = { mode: MODES[u8(2)], brightness: u8(3), revision: u32(4), phaseMs: u32(8) };
    const speed10 = u8(15) >> 1;
    if (speed10) state.speed = speed10 / 10;
    return {
      protocol: 1, device: 'E87-Emblem', display: { width: 480, height: 480, ready: u8(14) !== 4 },
      state, bootId: u32(16), requestId: view.getUint16(12, true), result: u8(14), sdPresent: !!(u8(15) & 1)
    };
  }

  function settle(error, value) {
    if (!pending) return;
    const p = pending;
    pending = null;
    clearTimeout(p.timer);
    if (error) p.reject(new Error(error)); else p.resolve(value);
  }

  function accept(view) {
    let value;
    try {
      value = parse(view);
      if (!value.display.ready) throw new Error('Écran non initialisé dans le firmware.');
    } catch (e) { close(e.message, true); return; }
    latest = value;
    if (pending && value.requestId === pending.sequence) {
      if (value.result === 0) settle(null, value);
      else if (value.result === 2) settle('Révision modifiée par un autre appareil. Relisez puis appliquez à nouveau.');
      else settle('Commande refusée par le firmware (' + value.result + ').');
    }
    if (ready && value.result === 0) event('bleState', value);
  }

  const onValue = e => accept(e.target.value);
  const onLost = () => close('Liaison Bluetooth coupée.', ready);

  function close(message, notify) {
    const old = device, oldState = stateChar;
    device = command = stateChar = latest = null;
    ready = false;
    settle(message);
    if (oldState) oldState.removeEventListener('characteristicvaluechanged', onValue);
    if (old) {
      otaHook('lost');
      old.removeEventListener('gattserverdisconnected', onLost);
      try { if (old.gatt.connected) old.gatt.disconnect(); } catch (_) { /* déjà coupé */ }
    }
    if (notify) event('disconnected', { message });
  }

  const pause = ms => new Promise(r => setTimeout(r, ms));
  function limit(promise, ms, message) {
    let timer;
    return Promise.race([promise, new Promise((_, no) => { timer = setTimeout(() => no(new Error(message)), ms); })])
      .finally(() => clearTimeout(timer));
  }

  async function open(target) {
    device = target;
    target.addEventListener('gattserverdisconnected', onLost);
    const gatt = await target.gatt.connect();
    const service = await gatt.getPrimaryService(SERVICE);
    const cmd = await service.getCharacteristic(COMMAND), st = await service.getCharacteristic(STATE);
    /* Lecture chiffrée : le téléphone demande le code d'appairage ici la première fois. */
    let first = null;
    for (let i = 0; !first; i++) {
      try { first = await st.readValue(); }
      catch (e) { if (i >= 2 || !gatt.connected) throw new Error('Appairage refusé ou annulé.'); await pause(1000); }
    }
    const value = parse(first);
    if (!value.display.ready) throw new Error('Écran non initialisé dans le firmware.');
    st.addEventListener('characteristicvaluechanged', onValue);
    stateChar = st;
    await st.startNotifications();
    if (device !== target) throw new Error('Connexion annulée.');
    command = cmd;
    latest = value;
    ready = true;
    /* Mise à jour par Bluetooth (firmware 0.4.0 et plus ; absente avant). */
    service.getCharacteristic(OTA).then(c => otaHook('connected', c), () => otaHook('connected', null));
    return value;
  }

  async function connect() {
    if (connecting || pending) throw new Error('Une opération Bluetooth est déjà en cours.');
    if (!navigator.bluetooth) {
      throw new Error('Ce navigateur ne gère pas le Bluetooth. iPhone : ouvrez cette page dans Bluefy. Android : dans Chrome.');
    }
    connecting = true;
    try {
      close('Nouvelle connexion.', false);
      let target;
      try { target = await navigator.bluetooth.requestDevice({ filters: [{ services: [SERVICE] }] }); }
      catch (e) { throw new Error(e && e.name === 'NotFoundError' ? 'Aucun écran choisi.' : 'Recherche Bluetooth impossible : ' + ((e && e.message) || e)); }
      return await limit(open(target), 60000, 'Connexion ou appairage non terminé.');
    } catch (e) { close(e.message, false); throw e; }
    finally { connecting = false; }
  }

  function write(body) {
    return new Promise((resolve, reject) => {
      if (!ready || !command) return reject(new Error('Aucun écran Bluetooth connecté.'));
      if (pending) return reject(new Error('Une commande est déjà en cours.'));
      const mode = MODES.indexOf(body.mode), b = body.brightness, rev = body.expectedRevision;
      if (mode < 0 || !Number.isInteger(b) || b < 0 || b > 100 || !Number.isInteger(rev) || rev < 0 || rev > 0xFFFFFFFF) {
        return reject(new Error('Réglage invalide.'));
      }
      sequence = sequence % 65535 + 1;
      const packet = new DataView(new ArrayBuffer(12));
      [0xA1, 1, 7, mode, b, Math.max(0, Math.min(100, Math.round((Number(body.speed) || 0) * 10)))]
        .forEach((v, i) => packet.setUint8(i, v));
      packet.setUint16(6, sequence, true);
      packet.setUint32(8, rev, true);
      const timer = setTimeout(() => {
        settle('Confirmation BLE absente. Aucune commande ne sera renvoyée automatiquement.');
        close('Confirmation absente : reconnectez l’écran.', true);
      }, 8000);
      pending = { resolve, reject, timer, sequence };
      const mine = sequence;
      const sent = command.writeValueWithResponse ? command.writeValueWithResponse(packet.buffer) : command.writeValue(packet.buffer);
      sent.catch(() => { if (pending && pending.sequence === mine) settle('Écriture refusée ; état non confirmé.'); });
    });
  }

  const wifiError = () => Promise.reject(new Error('Cette version fonctionne en Bluetooth.'));
  window.AndroidBridge = {
    request(json) {
      const { id, method, body } = JSON.parse(json);
      if (method === 'bleConnect') reply(id, connect());
      else if (method === 'bleWrite') reply(id, write(body || {}));
      else if (method === 'bleState') reply(id, ready && latest ? Promise.resolve(latest) : Promise.reject(new Error('Aucun écran BLE connecté.')));
      else if (method === 'disconnect') { close('Déconnecté.', false); reply(id, Promise.resolve({})); }
      else reply(id, wifiError());
    },
    exportFile(base64, name, mime) {
      const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
      const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
      const a = document.createElement('a');
      a.href = url;
      a.download = String(name).replace(/[^A-Za-z0-9._-]/g, '_');
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    }
  };
})();
