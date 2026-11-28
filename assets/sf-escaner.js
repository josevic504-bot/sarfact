/**
 * ============================================================================
 * SarFact-VM — Lector de códigos de barras
 * Molina Soluciones Digitales
 * ----------------------------------------------------------------------------
 * · Cámara del celular o de la computadora: SFEscaner.leer('Título') → Promise<código|null>
 *   (usa la librería html5-qrcode, guardada en assets/vendor; se carga solo al primer uso).
 * · Pistola lectora USB/Bluetooth: escribe el código muy rápido y termina con Enter.
 *   SFEscaner.pistola(fn) avisa cuando eso pasa aunque el cursor no esté en un campo.
 * ============================================================================
 */
(function () {
  'use strict';
  var LIB = 'assets/vendor/html5-qrcode.min.js';
  var cargando = null;

  function cargarLib() {
    if (window.__Html5QrcodeLibrary__) return Promise.resolve();
    if (cargando) return cargando;
    cargando = new Promise(function (ok, mal) {
      var s = document.createElement('script');
      s.src = LIB; s.onload = function () { ok(); }; s.onerror = function () { cargando = null; mal(new Error('No se pudo cargar el lector.')); };
      document.head.appendChild(s);
    });
    return cargando;
  }

  function pitido() {
    try {
      var C = window.AudioContext || window.webkitAudioContext; if (!C) return;
      var ctx = new C(), o = ctx.createOscillator(), g = ctx.createGain();
      o.type = 'square'; o.frequency.value = 1760; g.gain.value = 0.06;
      o.connect(g); g.connect(ctx.destination); o.start(); o.stop(ctx.currentTime + 0.09);
      setTimeout(function () { try { ctx.close(); } catch (e) {} }, 300);
    } catch (e) {}
    try { if (navigator.vibrate && (!navigator.userActivation || navigator.userActivation.hasBeenActive)) navigator.vibrate(60); } catch (e) {}
  }

  var CSS = '#sfe-capa{position:fixed;inset:0;z-index:10050;background:rgba(3,7,16,.88);display:flex;align-items:center;justify-content:center;padding:16px;}' +
    '.sfe-caja{width:100%;max-width:440px;background:var(--surface,#0c1424);border:1px solid var(--border,#1e2f52);border-radius:16px;padding:16px;box-shadow:0 30px 80px rgba(0,0,0,.6);font-family:Nunito,system-ui,sans-serif;}' +
    '.sfe-tit{font-weight:800;font-size:15px;color:var(--text,#dce8ff);margin-bottom:4px;}' +
    '.sfe-sub{font-size:12px;color:var(--text3,#7f92b8);margin-bottom:12px;}' +
    '#sfe-lector{width:100%;min-height:220px;border-radius:12px;overflow:hidden;background:#000;}' +
    '#sfe-lector video{width:100%!important;border-radius:12px;}' +
    '.sfe-msg{font-size:13px;color:#fda4af;margin-top:10px;display:none;line-height:1.5;}' +
    '.sfe-pie{display:flex;gap:8px;margin-top:12px;}' +
    '.sfe-pie input{flex:1;min-width:0;background:var(--bg,#060c1a);border:1px solid var(--border,#1e2f52);border-radius:9px;padding:10px 12px;color:var(--text,#dce8ff);font-family:JetBrains Mono,monospace;font-size:13px;outline:none;}' +
    '.sfe-pie button{border:0;border-radius:9px;padding:10px 14px;font-weight:700;font-family:Nunito,sans-serif;cursor:pointer;}' +
    '.sfe-ok{background:#3b82f6;color:#fff;}.sfe-no{background:var(--surface2,#111d35);color:var(--text2,#8ea6cc);border:1px solid var(--border,#1e2f52)!important;}';

  /** Abre la cámara y devuelve el código leído (o null si se cancela). También se puede escribir a mano. */
  function leer(titulo) {
    return new Promise(function (resolver) {
      if (!document.getElementById('sfe-css')) { var st = document.createElement('style'); st.id = 'sfe-css'; st.textContent = CSS; document.head.appendChild(st); }
      var capa = document.createElement('div');
      capa.id = 'sfe-capa';
      capa.innerHTML = '<div class="sfe-caja" role="dialog" aria-modal="true">' +
        '<div class="sfe-tit">📷 ' + (titulo || 'Escanear código de barras') + '</div>' +
        '<div class="sfe-sub">Apunta la cámara al código. Se lee solo.</div>' +
        '<div id="sfe-lector"></div><div class="sfe-msg" id="sfe-msg"></div>' +
        '<div class="sfe-pie"><input id="sfe-manual" inputmode="numeric" placeholder="o escríbelo aquí" autocomplete="off">' +
        '<button type="button" class="sfe-ok" id="sfe-usar">Usar</button><button type="button" class="sfe-no" id="sfe-cerrar">Cancelar</button></div></div>';
      document.body.appendChild(capa);

      var lector = null, listo = false;
      function terminar(codigo) {
        if (listo) return; listo = true;
        var fin = function () { capa.remove(); resolver(codigo ? String(codigo).trim() : null); };
        if (lector) { lector.stop().catch(function () {}).then(function () { try { lector.clear(); } catch (e) {} fin(); }); } else fin();
      }
      function error(t) { var m = document.getElementById('sfe-msg'); if (m) { m.textContent = t; m.style.display = 'block'; } }

      document.getElementById('sfe-cerrar').onclick = function () { terminar(null); };
      document.getElementById('sfe-usar').onclick = function () { var v = document.getElementById('sfe-manual').value.trim(); if (v) terminar(v); };
      document.getElementById('sfe-manual').addEventListener('keydown', function (e) { if (e.key === 'Enter') { var v = e.target.value.trim(); if (v) terminar(v); } });
      capa.addEventListener('click', function (e) { if (e.target === capa) terminar(null); });

      if (!window.isSecureContext || !navigator.mediaDevices) { error('La cámara solo funciona con el enlace seguro (https). Puedes escribir el código.'); return; }
      cargarLib().then(function () {
        if (listo) return;
        var L = window.__Html5QrcodeLibrary__, F = L.Html5QrcodeSupportedFormats;
        var formatos = ['EAN_13', 'EAN_8', 'UPC_A', 'UPC_E', 'CODE_128', 'CODE_39', 'CODE_93', 'ITF', 'QR_CODE'].map(function (k) { return F[k]; }).filter(function (x) { return x !== undefined; });
        lector = new L.Html5Qrcode('sfe-lector', { formatsToSupport: formatos, verbose: false, experimentalFeatures: { useBarCodeDetectorIfSupported: true } });
        return lector.start({ facingMode: 'environment' }, { fps: 12, qrbox: function (w, h) { return { width: Math.floor(w * 0.85), height: Math.floor(Math.min(h, w) * 0.45) }; } },
          function (texto) { pitido(); terminar(texto); }, function () {});
      }).catch(function (e) {
        var t = String(e && (e.name || e.message) || e);
        error(/NotAllowed|Permission/i.test(t) ? 'No se dio permiso para usar la cámara. Actívalo en el candado de la barra de dirección, o escribe el código.'
          : /NotFound|Overconstrained|no camera/i.test(t) ? 'No se encontró una cámara en este equipo. Escribe el código o usa una pistola lectora.'
          : 'No se pudo abrir la cámara. Escribe el código o usa una pistola lectora.');
      });
    });
  }

  /** Pistola lectora: teclas muy seguidas (<45 ms) que terminan en Enter, con 4 o más caracteres. */
  function pistola(fn) {
    var buf = '', ultimo = 0;
    document.addEventListener('keydown', function (e) {
      if (document.getElementById('sfe-capa')) return;
      var ahora = Date.now();
      if (ahora - ultimo > 45) buf = '';
      ultimo = ahora;
      if (e.key === 'Enter') {
        if (buf.length >= 4) {
          var t = e.target, enCampo = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT');
          if (fn(buf, enCampo, t) === true) { e.preventDefault(); e.stopPropagation(); }
        }
        buf = '';
        return;
      }
      if (e.key && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) buf += e.key;
    }, true);
  }

  window.SFEscaner = { leer: leer, pistola: pistola, pitido: pitido };
})();
