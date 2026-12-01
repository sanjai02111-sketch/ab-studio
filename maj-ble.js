/* Mise à jour de l'écran par Bluetooth : la page lit maj/manifest.json (même site),
   télécharge les fichiers, vérifie leur SHA-256 puis les envoie à l'écran.
   Protocole : e87-emblem/src/ble_ota.h */
(function () {
  'use strict';
  const OP = { START: 0xB0, DATA: 0xB2, END: 0xB3, ABORT: 0xB4, REBOOT: 0xB5 };
  const WINDOW = 16 * 1024;
  const ERRORS = {
    4: 'Envoi annulé.', 10: 'L’écran est déjà en train de se mettre à jour.', 11: 'Fichier trop gros pour l’écran.',
    12: 'L’écran n’a pas pu préparer sa mémoire.', 13: 'Paquets reçus dans le désordre.', 14: 'Envoi trop rapide pour l’écran.',
    15: 'Écriture en mémoire impossible.', 16: 'Fichier abîmé pendant l’envoi (empreinte différente).',
    17: 'Installation refusée par l’écran.', 18: 'Envoi interrompu trop longtemps.', 19: 'Fichier invalide.'
  };

  let ota = null, version = '', manifest = null, busy = false, waiter = null, acked = 0, mtu = 23, failed = 0;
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
    '<button id="bleUpdLater" aria-label="Plus tard" style="flex:none;background:none;color:#9ba8ba;border:0;font-size:20px;padding:4px 6px">×</button>';
  document.addEventListener('DOMContentLoaded', () => document.body.appendChild(box));
  const $ = id => box.querySelector('#' + id);

  function show(title, text, opts = {}) {
    $('bleUpdTitle').textContent = title;
    $('bleUpdText').textContent = text || '';
    $('bleUpdGo').hidden = !opts.button;
    $('bleUpdLater').hidden = !opts.close;
    $('bleUpdBar').hidden = opts.progress == null;
    if (opts.progress != null) $('bleUpdFill').style.width = Math.round(opts.progress * 100) + '%';
    box.hidden = false;
  }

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
    const r = await fetch(new URL(entry.url, location.href).pathname, { cache: 'no-store' });
    if (!r.ok) throw new Error('Téléchargement impossible (' + r.status + ').');
    const data = new Uint8Array(await r.arrayBuffer());
    const sha = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
    const hex = Array.from(sha, b => b.toString(16).padStart(2, '0')).join('');
    if (data.length !== entry.size || hex !== String(entry.sha256).toLowerCase()) throw new Error('Fichier téléchargé abîmé.');
    return { data, sha };
  }

  async function sendPart(target, part, label, base, total) {
    const start = new Uint8Array(38);
    const dv = new DataView(start.buffer);
    start[0] = OP.START; start[1] = target; dv.setUint32(2, part.data.length, true); start.set(part.sha, 6);
    failed = 0;
    const ready = wait(15000);
    await sendSafe(start);
    const first = await ready;
    if (first.code === 3) return false;               // déjà identique sur l'écran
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
      const now = Date.now();
      if (now - lastShown > 250) {
        lastShown = now;
        show('Mise à jour en cours…', label + ' — ne fermez pas la page, gardez le téléphone près de l’écran.', { progress: (base + sent) / total });
      }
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

  async function install() {
    if (busy || !ota) return;
    busy = true;
    try {
      show('Mise à jour ' + manifest.version, 'Téléchargement…', { progress: 0 });
      const fw = await fetchPart(manifest.firmware);
      const fs = manifest.filesystem ? await fetchPart(manifest.filesystem) : null;
      const total = fw.data.length + (fs ? fs.data.length : 0);
      if (fs) await sendPart(1, fs, 'Interface', 0, total);
      await sendPart(0, fw, 'Programme', fs ? fs.data.length : 0, total);
      show('Mise à jour installée', 'L’écran redémarre en ' + manifest.version + '. Reconnectez-le dans quelques secondes.', { close: true });
    } catch (e) {
      try { if (ota) await sendSafe(new Uint8Array([OP.ABORT])); } catch (_) { /* liaison coupée */ }
      show('Mise à jour non installée', ((e && e.message) || e) + ' L’écran garde sa version actuelle.', { button: true, close: true });
      $('bleUpdGo').textContent = 'Réessayer';
    } finally { busy = false; }
  }

  async function check() {
    try {
      const r = await fetch('maj/manifest.json', { cache: 'no-store' });
      if (!r.ok) return;
      manifest = await r.json();
      if (!manifest.firmware || !newer(manifest.version, version)) return;
      $('bleUpdGo').textContent = 'Installer';
      show('Mise à jour disponible', 'Version ' + manifest.version + ' (l’écran a la ' + version + '). Environ 2 minutes.', { button: true, close: true });
    } catch (_) { /* pas d'Internet : on réessaiera à la prochaine connexion */ }
  }

  box.addEventListener('click', e => {
    if (e.target.id === 'bleUpdGo') install();
    if (e.target.id === 'bleUpdLater' && !busy) box.hidden = true;
  });

  window.E87Ota = {
    async connected(characteristic) {
      ota = characteristic;
      if (!ota) return;   // firmware antérieur à 0.4.0 : pas de mise à jour Bluetooth
      try {
        const info = await ota.readValue();
        version = new TextDecoder().decode(new Uint8Array(info.buffer, info.byteOffset + 2, info.byteLength - 2));
        ota.addEventListener('characteristicvaluechanged', onNote);
        await ota.startNotifications();
      } catch (_) { ota = null; return; }
      check();
    },
    lost() {
      if (ota) ota.removeEventListener('characteristicvaluechanged', onNote);
      ota = null;
      if (waiter) { const w = waiter; waiter = null; w(18, 0); }
      if (!busy && $('bleUpdTitle').textContent !== 'Mise à jour installée') box.hidden = true;
    }
  };
})();
