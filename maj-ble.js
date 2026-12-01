/* Mise à jour de l'écran depuis AB Studio : bouton « Mises à jour » (carte « Votre écran ») + bandeau.
   - Appli Android : le module natif window.E87Maj télécharge sur GitHub Pages et envoie en Bluetooth.
   - Page web (Chrome Android, Bluefy) : Web Bluetooth, même protocole (e87-emblem/src/ble_ota.h). */
(function () {
  'use strict';
  const native = window.E87Maj || null;
  const MANIFEST = 'https://sanjai02111-sketch.github.io/ab-studio/maj/manifest.json';
  const OP = { START: 0xB0, DATA: 0xB2, END: 0xB3, ABORT: 0xB4 };
  const WINDOW = 16 * 1024;
  const ERRORS = {
    4: 'Envoi annulé.', 10: 'L’écran est déjà en train de se mettre à jour.', 11: 'Fichier trop gros pour l’écran.',
    12: 'L’écran n’a pas pu préparer sa mémoire.', 13: 'Paquets reçus dans le désordre : réessayez.', 14: 'Envoi trop rapide pour l’écran : réessayez.',
    15: 'Écriture en mémoire impossible.', 16: 'Fichier abîmé pendant l’envoi : réessayez.',
    17: 'Installation refusée par l’écran.', 18: 'Envoi interrompu trop longtemps.', 19: 'Fichier invalide.'
  };

  let ota = null, version = '', manifest = null, busy = false, waiter = null, acked = 0, mtu = 23, failed = 0;

  // ---------- Affichage ----------
  const box = document.createElement('div');
  box.id = 'bleUpdate';
  box.hidden = true;
  box.setAttribute('role', 'status');
  box.style.cssText = 'position:fixed;left:50%;bottom:22px;transform:translateX(-50%);z-index:19;width:min(420px,calc(100vw - 32px));' +
    'box-sizing:border-box;background:#1a2028;border:1px solid #76b5ff;border-radius:14px;padding:14px 16px;' +
    'font-size:13px;line-height:1.5;color:#edf2f9;box-shadow:0 14px 40px #0008;display:flex;gap:12px;align-items:center';
  box.innerHTML = '<div style="flex:1;min-width:0"><strong id="bleUpdTitle"></strong><div id="bleUpdText" style="color:#9ba8ba"></div>' +
    '<div style="height:4px;background:#303947;border-radius:2px;margin-top:8px;overflow:hidden" id="bleUpdBar" hidden>' +
    '<div id="bleUpdFill" style="height:100%;width:0;background:#76b5ff;transition:width .2s"></div></div></div>' +
    '<button id="bleUpdGo" style="flex:none;background:#76b5ff;color:#101318;border:0;border-radius:10px;padding:10px 14px;font:inherit;font-weight:600">Installer</button>' +
    '<button id="bleUpdLater" aria-label="Fermer" style="flex:none;background:none;color:#9ba8ba;border:0;font-size:20px;padding:4px 6px">×</button>';
  const $ = id => box.querySelector('#' + id);

  function show(title, text, opts = {}) {
    $('bleUpdTitle').textContent = title;
    $('bleUpdText').textContent = text || '';
    $('bleUpdGo').hidden = !opts.button;
    if (opts.button) $('bleUpdGo').textContent = opts.button;
    $('bleUpdLater').hidden = !opts.close;
    $('bleUpdBar').hidden = opts.progress == null;
    if (opts.progress != null) $('bleUpdFill').style.width = Math.round(opts.progress * 100) + '%';
    box.hidden = false;
  }
  const working = (text, progress) => show('Mise à jour en cours…', text + ' — gardez l’application ouverte et le téléphone près de l’écran.', { progress });
  const offer = (v, cur) => show('Mise à jour disponible', 'Version ' + v + ' (l’écran a la ' + cur + '). Environ 2 minutes.', { button: 'Installer', close: true });
  const upToDate = cur => show('L’écran est à jour', 'Version ' + cur + '.', { close: true });
  const failure = msg => show('Mise à jour non installée', msg + ' L’écran garde sa version actuelle.', { close: true });
  const installed = v => show('Mise à jour installée', 'L’écran redémarre en ' + v + '. Reconnectez-le dans quelques secondes.', { close: true });

  document.addEventListener('DOMContentLoaded', () => {
    document.body.appendChild(box);
    const ble = document.getElementById('bleConnect');
    if (!ble) return;
    const btn = document.createElement('button');
    btn.className = ble.className;
    btn.id = 'majButton';
    btn.textContent = 'Mises à jour';
    const off = document.getElementById('disconnect');
    if (off && off.parentNode === ble.parentNode) ble.parentNode.insertBefore(btn, off);
    else ble.parentNode.appendChild(btn);
    btn.addEventListener('click', search);
  });

  // ---------- Appli Android (module natif) ----------
  window.e87MajEvent = e => {
    if (e.state === 'checking') show('Mises à jour', e.message);
    else if (e.state === 'available') { busy = false; offer(e.version, e.current); }
    else if (e.state === 'uptodate') { busy = false; upToDate(e.current); }
    else if (e.state === 'progress') working(e.message, e.progress == null ? 0 : e.progress);
    else if (e.state === 'done') { busy = false; installed(e.version); }
    else if (e.state === 'error') { busy = false; failure(e.message); }
    else if (e.state === 'busy') show('Mises à jour', e.message, { close: true });
  };

  // ---------- Web Bluetooth ----------
  function newer(a, b) {
    const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number);
    for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
    return false;
  }

  function onNote(e) {
    const v = e.target.value;
    if (v.byteLength < 8 || v.getUint8(0) !== 0xB1) return;
    const code = v.getUint8(1), written = v.getUint32(2, true);
    mtu = v.getUint16(6, true) || mtu;
    if (code === 0) acked = written;
    if (code >= 4) failed = code;
    if (waiter && (code !== 0 || waiter.progress)) { const w = waiter; waiter = null; w(code, written); }
  }
  function wait(ms, progress) {
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => { waiter = null; reject(new Error('L’écran ne répond plus.')); }, ms);
      waiter = (code, written) => { clearTimeout(t); resolve({ code, written }); };
      waiter.progress = progress;
    });
  }
  const send = buf => ota.writeValueWithoutResponse ? ota.writeValueWithoutResponse(buf) : ota.writeValue(buf);
  const sendSafe = buf => ota.writeValueWithResponse ? ota.writeValueWithResponse(buf) : ota.writeValue(buf);

  async function fetchPart(entry) {
    const r = await fetch(entry.url, { cache: 'no-store' });
    if (!r.ok) throw new Error('Téléchargement impossible (' + r.status + ').');
    const data = new Uint8Array(await r.arrayBuffer());
    const sha = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
    const hex = Array.from(sha, b => b.toString(16).padStart(2, '0')).join('');
    if (data.length !== entry.size || hex !== String(entry.sha256).toLowerCase()) throw new Error('Fichier téléchargé abîmé.');
    return { data, sha };
  }

  async function sendPart(target, part, label, base, total) {
    const start = new Uint8Array(38);
    start[0] = OP.START; start[1] = target; new DataView(start.buffer).setUint32(2, part.data.length, true); start.set(part.sha, 6);
    failed = 0;
    const ready = wait(15000);
    await sendSafe(start);
    const first = await ready;
    if (first.code === 3) return false;
    if (first.code !== 1) throw new Error(ERRORS[first.code] || 'Refus de l’écran (' + first.code + ').');

    const chunk = Math.max(20, Math.min(mtu - 3, 512) - 5);
    acked = 0;
    let sent = 0, lastShown = 0;
    while (sent < part.data.length) {
      if (failed) throw new Error(ERRORS[failed] || 'Erreur ' + failed);
      while (sent - acked >= WINDOW) {
        const r = await wait(15000, true);
        if (r.code !== 0) throw new Error(ERRORS[r.code] || 'Erreur ' + r.code);
      }
      const n = Math.min(chunk, part.data.length - sent);
      const pkt = new Uint8Array(5 + n);
      pkt[0] = OP.DATA; new DataView(pkt.buffer).setUint32(1, sent, true);
      pkt.set(part.data.subarray(sent, sent + n), 5);
      await send(pkt);
      sent += n;
      if (Date.now() - lastShown > 250) { lastShown = Date.now(); working(label, (base + sent) / total); }
    }
    while (acked < part.data.length) {
      const r = await wait(15000, true);
      if (r.code !== 0) throw new Error(ERRORS[r.code] || 'Erreur ' + r.code);
    }
    const done = wait(20000);
    await sendSafe(new Uint8Array([OP.END]));
    const end = await done;
    if (end.code !== 2) throw new Error(ERRORS[end.code] || 'Installation refusée (' + end.code + ').');
    return true;
  }

  async function installWeb() {
    if (busy || !ota) return;
    busy = true;
    try {
      working('Téléchargement', 0);
      const fw = await fetchPart(manifest.firmware);
      const fs = manifest.filesystem ? await fetchPart(manifest.filesystem) : null;
      const total = fw.data.length + (fs ? fs.data.length : 0);
      if (fs) await sendPart(1, fs, 'Interface', 0, total);
      await sendPart(0, fw, 'Programme', fs ? fs.data.length : 0, total);
      installed(manifest.version);
    } catch (e) {
      try { if (ota) await sendSafe(new Uint8Array([OP.ABORT])); } catch (_) { /* liaison coupée */ }
      failure((e && e.message) || String(e));
    } finally { busy = false; }
  }

  async function checkWeb(loud) {
    try {
      const r = await fetch(MANIFEST, { cache: 'no-store' });
      if (!r.ok) throw new Error();
      manifest = await r.json();
    } catch (_) { if (loud) failure('Pas d’accès à Internet.'); return; }
    if (manifest.firmware && newer(manifest.version, version)) offer(manifest.version, version);
    else if (loud) upToDate(version);
  }

  // ---------- Page servie par l'écran (Safari, Wi-Fi BMW_Shadow + 4G/5G du téléphone) ----------
  const board = !!window.E87WifiBoard;
  const NO_NET = 'Le téléphone n’a pas accès à Internet : activez les données mobiles (4G/5G) en restant sur le Wi-Fi de l’écran.';
  function xhr(method, url, opts = {}) {
    return new Promise((resolve, reject) => {
      const x = new XMLHttpRequest();
      x.open(method, url);
      x.timeout = opts.timeout || 180000;
      if (opts.responseType) x.responseType = opts.responseType;
      if (opts.onProgress) (opts.body ? x.upload : x).onprogress = e => { if (e.lengthComputable) opts.onProgress(e.loaded / e.total); };
      x.onload = () => {
        if (x.status >= 200 && x.status < 300) return resolve(x.response);
        let msg = 'Erreur ' + x.status + '.';
        try { msg = JSON.parse(x.responseText).error || msg; } catch (_) { /* binaire */ }
        reject(new Error(msg));
      };
      x.onerror = x.ontimeout = () => reject(new Error(opts.offline || 'Écran injoignable.'));
      x.send(opts.body || null);
    });
  }
  async function checkBoard(loud) {
    try {
      const st = await (await fetch('/api/status', { cache: 'no-store' })).json();
      version = st.firmware;
    } catch (_) { if (loud) failure('Écran injoignable. Rejoignez le Wi-Fi BMW_Shadow.'); return; }
    try {
      const r = await fetch(MANIFEST, { cache: 'no-store' });
      if (!r.ok) throw new Error();
      manifest = await r.json();
    } catch (_) { if (loud) failure(NO_NET); return; }
    if (manifest.firmware && newer(manifest.version, version)) offer(manifest.version, version);
    else if (loud) upToDate(version);
  }
  async function installBoard() {
    if (busy || !manifest) return;
    busy = true;
    try {
      const parts = (manifest.filesystem ? [['filesystem', manifest.filesystem, 'interface']] : [])
        .concat([['firmware', manifest.firmware, 'programme']]);
      const step = 1 / (parts.length * 2);
      let base = 0;
      for (const [target, e, label] of parts) {
        working('Téléchargement (' + label + ')', base);
        const buf = await xhr('GET', e.url + '?t=' + Date.now(), { responseType: 'arraybuffer', offline: NO_NET, onProgress: p => working('Téléchargement (' + label + ')', base + p * step) });
        if (!buf || buf.byteLength !== e.size) throw new Error('Fichier téléchargé incomplet : réessayez.');
        base += step;
        const form = new FormData();
        form.append('file', new Blob([buf], { type: 'application/octet-stream' }), target + '.bin');
        const url = '/api/ota/' + target + '?sha256=' + encodeURIComponent(e.sha256) + (target === 'filesystem' ? '&restart=0' : '');
        working('Installation (' + label + ')', base);
        await xhr('POST', url, { body: form, timeout: 300000, onProgress: p => working('Installation (' + label + ')', base + p * step) });
        base += step;
      }
      installed(manifest.version);
    } catch (e) { failure((e && e.message) || String(e)); }
    finally { busy = false; }
  }
  if (board) window.addEventListener('load', () => setTimeout(() => checkBoard(false), 2500));

  // ---------- Bouton et bandeau ----------
  function search() {
    if (busy) return;
    if (native) { busy = true; show('Mises à jour', 'Recherche de mise à jour…'); native.check(); return; }
    if (board) { show('Mises à jour', 'Recherche de mise à jour…'); checkBoard(true); return; }
    if (ota) { show('Mises à jour', 'Recherche de mise à jour…'); checkWeb(true); return; }
    show('Mises à jour', 'Connectez d’abord l’écran en Bluetooth, puis appuyez à nouveau sur « Mises à jour ».', { close: true });
  }

  box.addEventListener('click', e => {
    if (e.target.id === 'bleUpdGo') {
      if (native) { if (!busy) { busy = true; working('Préparation', 0); native.install(); } }
      else if (board) installBoard();
      else installWeb();
    }
    if (e.target.id === 'bleUpdLater' && !busy) box.hidden = true;
  });

  window.E87Ota = {
    async connected(characteristic) {
      ota = characteristic;
      if (!ota) return;
      try {
        const info = await ota.readValue();
        version = new TextDecoder().decode(new Uint8Array(info.buffer, info.byteOffset + 2, info.byteLength - 2));
        if (info.getUint8(1) === 2) version = JSON.parse(version).fw;   // 0.4.6 et plus : état complet en JSON
        ota.addEventListener('characteristicvaluechanged', onNote);
        await ota.startNotifications();
      } catch (_) { ota = null; return; }
      checkWeb(false);
    },
    lost() {
      if (ota) ota.removeEventListener('characteristicvaluechanged', onNote);
      ota = null;
      if (waiter) { const w = waiter; waiter = null; w(18, 0); }
      if (!busy && $('bleUpdTitle').textContent !== 'Mise à jour installée') box.hidden = true;
    }
  };
})();
