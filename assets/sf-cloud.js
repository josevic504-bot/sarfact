/**
 * ============================================================================
 * SarFact-VM — Capa de nube (v7.0.0 · Supabase multiempresa)
 * ----------------------------------------------------------------------------
 * Sustituye localStorage por Google Sheets vía Apps Script y agrega:
 *   · Acceso con usuario y contraseña
 *   · 4 roles: administrador, auditor, facturador 2, facturador
 *   · Sincronización incremental multiusuario
 *   · Correlativos fiscales asignados por el servidor
 *   · Bitácora de auditoría
 *
 * Molina Soluciones Digitales
 * ============================================================================
 */
(function () {
  'use strict';

  var CFG = window.SF_CONFIG || {};
  var SF = window.SF = {
    version: '7.40.0',
    token: null,
    sesion: null,
    permisos: [],
    rev: 0,
    fiscal: {},
    listo: false,
    correlativo: null
  };

  /* ======================================================================
     1. UTILIDADES
     ====================================================================== */

  function $(sel, raiz) { return (raiz || document).querySelector(sel); }
  function $$(sel, raiz) { return Array.prototype.slice.call((raiz || document).querySelectorAll(sel)); }

  function esc(s) {
    return String(s === undefined || s === null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function log() {
    if (CFG.DEBUG) console.log.apply(console, ['[SF]'].concat([].slice.call(arguments)));
  }

  /* ======================================================================
     DIÁLOGOS PROPIOS (reemplazan alert / confirm / prompt del navegador)
     SFD.confirmar(msg, {titulo, si, no, peligro})  → Promise<boolean>
     SFD.pedir(msg, {titulo, tipo:'password'|'text', placeholder, si}) → Promise<string|null>
     SFD.aviso(msg, {titulo, tipo})                 → Promise<void>
     SFD.elegir(msg, [{v, t, d}], {titulo})          → Promise<valor|null>
     SFD.formulario({titulo, mensaje, campos:[{id,label,tipo}], si}) → Promise<{id:valor}|null>
     ====================================================================== */
  var SFD = (function () {
    var ICO = {
      pregunta: '<path d="M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Z"/><path d="M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3"/><path d="M12 17h.01"/>',
      peligro:  '<path d="m10.3 3.9-8.5 14.7A2 2 0 0 0 3.5 21.5h17a2 2 0 0 0 1.7-2.9L13.7 3.9a2 2 0 0 0-3.4 0Z"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
      info:     '<path d="M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Z"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
      clave:    '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
      ok:       '<path d="M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Z"/><path d="m9 12 2 2 4-4"/>'
    };
    function txt(m) { return esc(String(m == null ? '' : m)).replace(/\n/g, '<br>'); }
    function abrir(o) {
      return new Promise(function (resolver) {
        var capa = document.createElement('div');
        capa.className = 'sfd-capa';
        var campos = o.campos || [];
        var ico = ICO[o.icono] || ICO.pregunta;
        capa.innerHTML =
          '<div class="sfd-caja ' + (o.icono === 'peligro' ? 'peligro' : '') + '" role="dialog" aria-modal="true">' +
            '<div class="sfd-cab"><span class="sfd-ico"><svg viewBox="0 0 24 24">' + ico + '</svg></span>' +
              '<h3>' + txt(o.titulo || '') + '</h3></div>' +
            (o.mensaje ? '<p class="sfd-msg">' + txt(o.mensaje) + '</p>' : '') +
            campos.map(function (c, i) {
              return '<label class="sfd-campo"><span>' + txt(c.label || '') + '</span>' +
                '<input data-i="' + i + '" type="' + (c.tipo || 'text') + '" placeholder="' + esc(c.placeholder || '') + '"' + (c.valor != null ? ' value="' + esc(String(c.valor)) + '"' : '') +
                (c.tipo === 'password' ? ' autocomplete="new-password"' : ' autocomplete="off"') + '></label>';
            }).join('') +
            (o.opciones ? '<div class="sfd-ops">' + o.opciones.map(function (op, i) {
              return '<button type="button" class="sfd-op" data-op="' + i + '"><b>' + txt(op.t) + '</b>' +
                (op.d ? '<small>' + txt(op.d) + '</small>' : '') + '</button>';
            }).join('') + '</div>' : '') +
            '<div class="sfd-err"></div>' +
            '<div class="sfd-pie">' +
              (o.no === false ? '' : '<button type="button" class="sfd-btn sec" data-r="no">' + txt(o.no || 'Cancelar') + '</button>') +
              (o.opciones ? '' : '<button type="button" class="sfd-btn ' + (o.icono === 'peligro' ? 'rojo' : 'pri') + '" data-r="si">' + txt(o.si || 'Aceptar') + '</button>') +
            '</div>' +
          '</div>';
        document.body.appendChild(capa);
        var cerrado = false;
        function fin(v) {
          if (cerrado) return; cerrado = true;
          document.removeEventListener('keydown', teclas, true);
          capa.classList.add('fuera');
          setTimeout(function () { capa.remove(); }, 160);
          resolver(v);
        }
        function aceptar() {
          if (!campos.length) { fin(true); return; }
          var r = {}, falta = false;
          campos.forEach(function (c, i) {
            var v = capa.querySelector('input[data-i="' + i + '"]').value;
            if (c.requerido !== false && !v) falta = true;
            r[c.id || i] = v;
          });
          if (falta) { capa.querySelector('.sfd-err').textContent = o.errorVacio || 'Completa los datos.'; return; }
          if (o.validar) { var e = o.validar(r); if (e) { capa.querySelector('.sfd-err').textContent = e; return; } }
          fin(r);
        }
        function teclas(e) {
          if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); fin(null); }
          else if (e.key === 'Enter' && !o.opciones && e.target.tagName !== 'BUTTON') { e.preventDefault(); e.stopPropagation(); aceptar(); }
        }
        document.addEventListener('keydown', teclas, true);
        capa.addEventListener('click', function (e) {
          var op = e.target.closest('[data-op]');
          if (op) { fin(o.opciones[Number(op.dataset.op)].v); return; }
          var b = e.target.closest('[data-r]');
          if (b) { if (b.dataset.r === 'si') aceptar(); else fin(null); return; }
          if (e.target === capa && o.no !== false) fin(null);
        });
        setTimeout(function () {
          var p = capa.querySelector('input') || capa.querySelector('.sfd-op') || capa.querySelector('[data-r="si"]') || capa.querySelector('[data-r="no"]');
          if (p) p.focus();
        }, 60);
      });
    }
    return {
      confirmar: function (msg, o) {
        o = o || {};
        return abrir({ titulo: o.titulo || '¿Continuar?', mensaje: msg, si: o.si, no: o.no, icono: o.peligro ? 'peligro' : (o.icono || 'pregunta') })
          .then(function (v) { return v === true; });
      },
      pedir: function (msg, o) {
        o = o || {};
        return abrir({ titulo: o.titulo || 'Escribe el dato', mensaje: msg, si: o.si || 'Aceptar', icono: o.icono || (o.tipo === 'password' ? 'clave' : 'info'),
                       campos: [{ id: 'v', label: o.label || '', tipo: o.tipo || 'text', placeholder: o.placeholder || '', requerido: o.requerido, valor: o.valor }] })
          .then(function (r) { return r ? r.v : null; });
      },
      aviso: function (msg, o) {
        o = o || {};
        return abrir({ titulo: o.titulo || 'Aviso', mensaje: msg, si: o.si || 'Entendido', no: false, icono: o.icono || 'info' }).then(function () {});
      },
      elegir: function (msg, opciones, o) {
        o = o || {};
        return abrir({ titulo: o.titulo || 'Elige una opción', mensaje: msg, opciones: opciones, icono: o.icono || 'pregunta' });
      },
      formulario: function (o) { return abrir(o); }
    };
  })();
  window.SFD = SFD;

  /* Íconos de línea del menú (24×24, trazo) */
  var ICONOS_MENU = {
    dashboard:  '<rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/>',
    facturas:   '<path d="M5 2v20l2.5-1.5L10 22l2-1.5 2 1.5 2.5-1.5L19 22V2l-2.5 1.5L14 2l-2 1.5L10 2 7.5 3.5Z"/><path d="M9 8h6"/><path d="M9 12h6"/><path d="M9 16h4"/>',
    inventario: '<path d="M21 8 12 3 3 8v8l9 5 9-5Z"/><path d="m3 8 9 5 9-5"/><path d="M12 13v8"/>',
    clientes:   '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.9"/><path d="M16 3.1a4 4 0 0 1 0 7.8"/>',
    cpc:        '<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20"/><path d="M6 15h4"/>',
    arqueo:     '<path d="M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2"/><path d="M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4"/>',
    reportes:   '<path d="M3 3v18h18"/><path d="m7 15 4-4 3 3 6-6"/>',
    empresa:    '<path d="M6 22V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v18Z"/><path d="M6 12H4a2 2 0 0 0-2 2v8h4"/><path d="M18 9h2a2 2 0 0 1 2 2v11h-4"/><path d="M10 6h4"/><path d="M10 10h4"/><path d="M10 14h4"/><path d="M10 18h4"/>',
    backup:     '<path d="M20 13c0 5-3.5 7.5-7.7 9a1 1 0 0 1-.6 0C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.2-2.7a1.2 1.2 0 0 1 1.6 0C14.5 3.8 17 5 19 5a1 1 0 0 1 1 1Z"/><path d="m9 12 2 2 4-4"/>',
    usuarios:   '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="11" r="2.5"/><path d="M5.5 17a3.5 3.5 0 0 1 7 0"/><path d="M15 9h3"/><path d="M15 13h3"/>',
    bitacora:   '<path d="M12 8v4l3 2"/><path d="M3.05 11a9 9 0 1 1 .5 4"/><path d="M3 4v5h5"/>',
    ayuda:      '<circle cx="12" cy="12" r="10"/><path d="M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3"/><path d="M12 17h.01"/>',
    acerca:     '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
    notascredito: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><path d="M9 15h6"/>',
    guias: '<path d="M1 3h15v13H1z"/><path d="M16 8h4l3 3v5h-7z"/><circle cx="5.5" cy="18.5" r="2.5"/><circle cx="18.5" cy="18.5" r="2.5"/>',
    ordenes: '<circle cx="9" cy="20" r="1.5"/><circle cx="18" cy="20" r="1.5"/><path d="M2 3h3l2.7 12.4a2 2 0 0 0 2 1.6h7.7a2 2 0 0 0 2-1.6L21 7H6"/>',
    retenciones: '<rect x="4" y="2" width="16" height="20" rx="2"/><path d="M8 6h8M8 10h2M12 10h2M16 10h0M8 14h2M12 14h2M8 18h2M12 18h4"/>',
    apartados: '<path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z"/><path d="M3 6h18"/><path d="M16 10a4 4 0 0 1-8 0"/>',
    contabilidad: '<path d="M4 4h16v16H4z"/><path d="M4 9h16M9 4v16"/><path d="M12.5 13h5M12.5 16.5h3"/>',
    bancos: '<path d="M3 21h18"/><path d="M5 21V10M9.5 21V10M14.5 21V10M19 21V10"/><path d="m12 3 9 5H3Z"/>',
    cxp: '<path d="M4 4h12a2 2 0 0 1 2 2v14H6a2 2 0 0 1-2-2Z"/><path d="M18 8h2v12h-2"/><path d="M8 9h6M8 13h6M8 17h3"/>',
    gastos: '<path d="M20 7H5a2 2 0 0 1 0-4h13v4"/><path d="M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1V8a1 1 0 0 0-1-1"/><path d="M12 10.5v7M9 14.5l3 3 3-3"/>',
    proveedores: '<path d="M1 4h13v12H1z"/><path d="M14 8h4l3 3v5h-7z"/><circle cx="5.5" cy="18.5" r="2"/><circle cx="17.5" cy="18.5" r="2"/>',
    plazos: '<rect x="3" y="4" width="18" height="17" rx="2"/><path d="M3 9h18"/><path d="M8 2v4M16 2v4"/><path d="M7 13h2M11 13h2M15 13h2M7 17h2M11 17h2"/>',
    cotizaciones: '<rect x="8" y="2" width="8" height="4" rx="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><path d="M9 12h6"/><path d="M9 16h4"/>',
    compras:    '<circle cx="8" cy="21" r="1"/><circle cx="19" cy="21" r="1"/><path d="M2 2h3l2.7 12.4a2 2 0 0 0 2 1.6h9.7a2 2 0 0 0 2-1.6L23 6H6"/>'
  };
  function svgMenu(id) { return '<svg class="sf-ico" viewBox="0 0 24 24" aria-hidden="true">' + (ICONOS_MENU[id] || ICONOS_MENU.dashboard) + '</svg>'; }
  function iconizarMenu() {
    Array.prototype.forEach.call(document.querySelectorAll('.sidebar .nav-item'), function (it) {
      var m = /showSection\('([a-z]+)'/.exec(it.getAttribute('onclick') || '');
      var ic = it.querySelector('.nav-icon');
      if (m && ic && ICONOS_MENU[m[1]]) ic.innerHTML = svgMenu(m[1]);
    });
    var MOD = { ventas: 'facturas', clientes: 'clientes', inventario: 'inventario', compras: 'ordenes', caja: 'arqueo', conta: 'reportes', config: 'empresa' };
    Array.prototype.forEach.call(document.querySelectorAll('.nav-grupo'), function (g) {
      g.querySelector('.nav-mod .nav-icon').innerHTML = svgMenu(MOD[g.getAttribute('data-mod')]);
    });
  }
  SF.iconizarMenu = iconizarMenu;

  function aviso(msg, tipo) {
    if (typeof window.toast === 'function') window.toast(msg, tipo || 'success');
    else console.log(msg);
  }

  function fechaCorta(iso) {
    if (!iso) return '—';
    var d = new Date(iso);
    if (isNaN(d)) return String(iso);
    return d.toLocaleString('es-HN', { day: '2-digit', month: '2-digit', year: '2-digit',
                                       hour: '2-digit', minute: '2-digit' });
  }

  SF.esc = esc;

  /* ======================================================================
     2. TRANSPORTE — Servidor SarFact-VM (Supabase)
     ====================================================================== */

  SF.api = function (accion, payload) {
    var cuerpo = Object.assign({ accion: accion, token: SF.token }, payload || {});
    var ctrl = ('AbortController' in window) ? new AbortController() : null;
    var reloj = setTimeout(function () { if (ctrl) ctrl.abort(); }, CFG.TIMEOUT_MS || 25000);

    log('→', accion, cuerpo);

    return fetch(CFG.API_URL, {
      method: 'POST',
      // text/plain: petición simple, sin consulta previa (preflight)
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(cuerpo),
      redirect: 'follow',
      signal: ctrl ? ctrl.signal : undefined
    })
      .then(function (r) { return r.text(); })
      .then(function (t) {
        clearTimeout(reloj);
        var j;
        try { j = JSON.parse(t); }
        catch (e) {
          throw new Error('El servidor respondió algo inesperado. Intenta de nuevo en un momento.');
        }
        log('←', accion, j);
        if (!j.ok && j.codigo === 'SESION') SF.sesionExpirada();
        if (!j.ok && j.codigo === 'LICENCIA' && SF.listo) SF.licenciaVencida(j.error);
        return j;
      })
      .catch(function (e) {
        clearTimeout(reloj);
        SF.estadoConexion('offline');
        throw e;
      });
  };

  /* ======================================================================
     3. ESTILOS DE LA CAPA DE NUBE
     ====================================================================== */

  var CSS = [
    '#sf-acceso{position:fixed;inset:0;z-index:9999;background:var(--bg,#060c1a);display:flex;',
    '  align-items:center;justify-content:center;padding:24px;overflow:auto;font-family:Inter,system-ui,sans-serif;}',
    '#sf-acceso::before{content:"";position:absolute;inset:0;pointer-events:none;',
    '  background-image:linear-gradient(rgba(59,130,246,.05) 1px,transparent 1px),',
    '  linear-gradient(90deg,rgba(59,130,246,.05) 1px,transparent 1px);background-size:56px 56px;',
    '  mask-image:radial-gradient(circle at 50% 40%,#000 0%,transparent 72%);}',
    '.sf-acceso-caja{position:relative;width:100%;max-width:940px;display:grid;',
    '  grid-template-columns:minmax(0,1.05fr) minmax(0,.95fr);gap:0;border:1px solid #1e2f52;border-radius:18px;',
    '  overflow:hidden;background:#0c1424;box-shadow:0 40px 100px rgba(0,0,0,.6);}',
    '.sf-marca{padding:44px 40px;border-right:1px solid #1e2f52;display:flex;flex-direction:column;',
    '  justify-content:space-between;background:linear-gradient(160deg,#0c1424,#0a1120 60%,#111d35);}',
    '.sf-marca-badge{display:inline-block;font-family:Inter,monospace;font-size:10px;',
    '  letter-spacing:2.5px;color:#60a5fa;border:1px solid rgba(59,130,246,.3);border-radius:5px;',
    '  padding:5px 10px;background:rgba(59,130,246,.08);}',
    '.sf-marca h1{font-family:Inter,sans-serif;font-weight:800;font-size:40px;line-height:1;',
    '  color:#dce8ff;margin:22px 0 8px;letter-spacing:-1px;}',
    '.sf-marca h1 em{font-style:normal;color:#3b82f6;}',
    '.sf-marca p{color:#7f92b8;font-size:13.5px;line-height:1.6;max-width:330px;margin:0;}',
    '.sf-cinta{margin-top:34px;border-top:1px dashed #263d6a;padding-top:16px;}',
    '.sf-cinta-label{font-size:10px;letter-spacing:2px;color:#5a6f96;text-transform:uppercase;margin-bottom:7px;}',
    '.sf-cinta-num{font-family:Inter,monospace;font-size:21px;color:#f59e0b;letter-spacing:1px;}',
    '.sf-roles{display:flex;flex-wrap:wrap;gap:7px;margin-top:26px;}',
    '.sf-rol-chip{font-size:10.5px;font-weight:700;padding:4px 9px;border-radius:20px;',
    '  border:1px solid currentColor;opacity:.75;}',
    '.sf-marca,.sf-form{min-width:0;}.sf-enlace div{min-width:0;}.sf-datos b{overflow-wrap:anywhere;}',
    '.sf-form{padding:44px 40px;display:flex;flex-direction:column;justify-content:center;}',
    '.sf-form h2{font-family:Inter,sans-serif;font-size:21px;font-weight:700;color:#dce8ff;margin:0 0 4px;}',
    '.sf-form .sf-sub{color:#7f92b8;font-size:12.5px;margin:0 0 26px;}',
    '.sf-campo{margin-bottom:16px;}',
    '.sf-campo label{display:block;font-size:11px;font-weight:700;letter-spacing:.6px;',
    '  text-transform:uppercase;color:#8ea6cc;margin-bottom:7px;}',
    '.sf-campo input{width:100%;box-sizing:border-box;background:#060c1a;border:1px solid #1e2f52;',
    '  border-radius:9px;padding:12px 14px;color:#dce8ff;font-family:Inter,sans-serif;font-size:14px;outline:none;',
    '  transition:border-color .18s,box-shadow .18s;}',
    '.sf-campo input:focus{border-color:#3b82f6;box-shadow:0 0 0 3px rgba(59,130,246,.16);}',
    '.sf-btn{width:100%;padding:13px;border:none;border-radius:9px;background:linear-gradient(135deg,#3b82f6,#2563eb);',
    '  color:#fff;font-family:Inter,sans-serif;font-weight:700;font-size:14px;cursor:pointer;',
    '  transition:filter .18s,transform .18s;}',
    '.sf-btn:hover{filter:brightness(1.1);transform:translateY(-1px);}',
    '.sf-btn:disabled{opacity:.55;cursor:progress;transform:none;}',
    '.sf-error{background:rgba(244,63,94,.1);border:1px solid rgba(244,63,94,.28);color:#fda4af;',
    '  border-radius:9px;padding:11px 13px;font-size:12.5px;margin-bottom:16px;display:none;line-height:1.5;}',
    '.sf-pie{margin-top:24px;font-size:11px;color:#5a6f96;text-align:center;line-height:1.7;}',
    '.sfd-capa{position:fixed;inset:0;z-index:100000;background:rgba(3,8,20,.62);backdrop-filter:blur(3px);display:flex;align-items:center;justify-content:center;padding:18px;animation:sfdIn .16s ease;}',
    '.sfd-capa.fuera{opacity:0;transition:opacity .15s;}',
    '@keyframes sfdIn{from{opacity:0}to{opacity:1}}@keyframes sfdUp{from{transform:translateY(10px) scale(.98)}to{transform:none}}',
    '.sfd-caja{width:100%;max-width:420px;background:var(--surface,#0c1424);border:1px solid var(--border2,#24365e);border-radius:16px;padding:22px 22px 18px;box-shadow:0 24px 60px rgba(0,0,0,.45);animation:sfdUp .18s ease;font-family:Inter,system-ui,sans-serif;color:var(--text,#dce8ff);}',
    '.sfd-cab{display:flex;align-items:center;gap:12px;margin-bottom:8px;}',
    '.sfd-cab h3{margin:0;font-size:17px;font-weight:800;line-height:1.25;}',
    '.sfd-ico{flex-shrink:0;width:38px;height:38px;border-radius:11px;display:grid;place-items:center;background:rgba(59,130,246,.14);color:#60a5fa;}',
    '.sfd-caja.peligro .sfd-ico{background:rgba(244,63,94,.14);color:#fb7185;}',
    '.sfd-ico svg,.sf-ico{width:20px;height:20px;fill:none;stroke:currentColor;stroke-width:1.9;stroke-linecap:round;stroke-linejoin:round;}',
    '.sfd-msg{margin:6px 0 14px;font-size:14px;line-height:1.55;color:var(--text2,#8ea6cc);}',
    '.sfd-campo{display:block;margin-bottom:12px;}.sfd-campo span{display:block;font-size:11px;font-weight:700;letter-spacing:.5px;text-transform:uppercase;color:var(--text3,#5a6f96);margin-bottom:6px;}',
    '.sfd-campo input{width:100%;box-sizing:border-box;padding:11px 13px;border-radius:10px;border:1px solid var(--border2,#24365e);background:var(--surface2,#111d35);color:var(--text,#dce8ff);font:600 15px Inter,system-ui,sans-serif;outline:none;}',
    '.sfd-campo input:focus{border-color:#3b82f6;box-shadow:0 0 0 3px rgba(59,130,246,.18);}',
    '.sfd-ops{display:grid;gap:8px;margin:4px 0 6px;}',
    '.sfd-op{text-align:left;padding:12px 14px;border-radius:11px;border:1px solid var(--border2,#24365e);background:var(--surface2,#111d35);color:var(--text,#dce8ff);cursor:pointer;font:inherit;}',
    '.sfd-op:hover,.sfd-op:focus{border-color:#3b82f6;outline:none;}.sfd-op b{display:block;font-size:14px;}.sfd-op small{display:block;font-size:12px;color:var(--text3,#5a6f96);margin-top:2px;}',
    '.sfd-err{min-height:0;font-size:12.5px;color:#fb7185;margin-bottom:6px;}',
    '.sfd-pie{display:flex;gap:10px;justify-content:flex-end;margin-top:8px;}',
    '.sfd-btn{min-width:110px;padding:11px 16px;border-radius:10px;border:1px solid transparent;font:800 14px Inter,system-ui,sans-serif;cursor:pointer;}',
    '.sfd-btn.sec{background:var(--surface2,#111d35);border-color:var(--border2,#24365e);color:var(--text2,#8ea6cc);}',
    '.sfd-btn.pri{background:linear-gradient(135deg,#3b82f6,#2563eb);color:#fff;}.sfd-btn.rojo{background:linear-gradient(135deg,#f43f5e,#e11d48);color:#fff;}',
    '.sfd-btn:focus-visible{outline:2px solid #93c5fd;outline-offset:2px;}',
    '@media(max-width:480px){.sfd-pie{flex-direction:column-reverse}.sfd-btn{width:100%}}',
    '.asis{max-width:520px;}.asis-prog{display:flex;gap:6px;margin:0 0 16px;}.asis-prog i{flex:1;height:5px;border-radius:9px;background:var(--border2,#24365e);}',
    '.asis-prog i.h{background:#3b82f6;opacity:.55;}.asis-prog i.a{background:#3b82f6;}',
    '.asis-t{margin:0 0 4px;font-size:19px;font-weight:800;}',
    '.asis-ops{display:grid;gap:10px;margin:6px 0 8px;}',
    '.asis-op{text-align:left;padding:14px 16px;border-radius:12px;border:1.5px solid var(--border2,#24365e);background:var(--surface2,#111d35);color:var(--text,#dce8ff);cursor:pointer;font:inherit;}',
    '.asis-op.on{border-color:#3b82f6;box-shadow:0 0 0 3px rgba(59,130,246,.18);}.asis-op b{display:block;font-size:15px;}.asis-op small{display:block;color:var(--text2,#8ea6cc);font-size:12.5px;margin-top:3px;}',
    '.asis-2{display:grid;grid-template-columns:1fr 1fr;gap:10px;}@media(max-width:480px){.asis-2{grid-template-columns:1fr;}}',
    '.asis-logo{display:flex;gap:16px;align-items:center;margin:6px 0 10px;}',
    '.asis-prev{width:110px;height:110px;border-radius:14px;border:2px dashed var(--border2,#24365e);display:grid;place-items:center;background:#fff;overflow:hidden;flex-shrink:0;}',
    '.asis-prev img{max-width:100%;max-height:100%;object-fit:contain;}.asis-prev span{color:#8a94a6;font-size:12px;}',
    '.asis-nota{font-size:12.5px;color:#fbbf24;background:rgba(245,158,11,.08);border:1px solid rgba(245,158,11,.25);border-radius:10px;padding:9px 12px;margin:4px 0 6px;}',
    '.asis-pie{justify-content:space-between;}',
    '.sfd-caja.ancha{max-width:560px;max-height:calc(100vh - 36px);overflow:auto;}',
    '.sfd-caja{position:relative;}.sfv-x{position:absolute;top:12px;right:12px;width:32px;height:32px;border-radius:9px;border:0;background:transparent;color:var(--text3,#5a6f96);font-size:22px;cursor:pointer;line-height:1;}',
    '.sfv-x:hover{background:var(--surface2,#111d35);color:var(--text,#dce8ff);}',
    '.sfa-lista{display:grid;gap:8px;margin-bottom:16px;}',
    '.sfa-item{border:1px solid var(--border2,#24365e);border-radius:11px;background:var(--surface2,#111d35);}',
    '.sfa-item summary{cursor:pointer;padding:12px 14px;font-weight:800;font-size:14px;list-style:none;display:flex;justify-content:space-between;align-items:center;}',
    '.sfa-item summary::-webkit-details-marker{display:none;}.sfa-item summary::after{content:"+";font-size:18px;color:var(--text3,#5a6f96);}',
    '.sfa-item[open] summary::after{content:"−";}.sfa-item p{margin:0;padding:0 14px 14px;font-size:13.5px;line-height:1.6;color:var(--text2,#8ea6cc);}',
    '.sfa-item p b{color:var(--text,#dce8ff);}',
    '.sfa-soporte{display:flex;align-items:center;gap:12px;flex-wrap:wrap;padding:14px;border-radius:12px;background:rgba(16,185,129,.08);border:1px solid rgba(16,185,129,.25);}',
    '.sfa-soporte div{flex:1;min-width:180px;}.sfa-soporte b{display:block;font-size:14px;}.sfa-soporte small{display:block;font-size:12.5px;color:var(--text2,#8ea6cc);margin-top:2px;}',
    '.sfd-btn.wa{background:#16a34a;color:#fff;display:inline-flex;align-items:center;gap:8px;justify-content:center;text-decoration:none;}',
    '.sfd-btn.wa svg{width:18px;height:18px;fill:none;stroke:#fff;stroke-width:2;stroke-linecap:round;stroke-linejoin:round;}',
    'a.sfd-btn{display:inline-flex;align-items:center;justify-content:center;text-decoration:none;box-sizing:border-box;}',
    '.sfab-cab{display:flex;align-items:center;gap:14px;margin:2px 30px 16px 0;}.sfab-cab img{width:56px;height:56px;border-radius:14px;}',
    '.sfab-cab h3{margin:0;font-size:20px;font-weight:800;}.sfab-cab small{color:var(--text2,#8ea6cc);font-size:12.5px;}',
    '.sfab-tabla{border:1px solid var(--border2,#24365e);border-radius:12px;overflow:hidden;margin-bottom:16px;}',
    '.sfab-f{display:flex;justify-content:space-between;gap:12px;padding:11px 14px;font-size:13.5px;border-top:1px solid var(--border,#1e2f52);}',
    '.sfab-f:first-child{border-top:0;}.sfab-f span{color:var(--text3,#5a6f96);}.sfab-f b{text-align:right;}',
    '.sfab-cod{font-family:Inter,monospace;}',
    '.sfab-est{padding:2px 10px;border-radius:99px;font-size:12px;background:rgba(16,185,129,.14);color:#34d399;}',
    '.sfab-est.prueba{background:rgba(245,158,11,.14);color:#fbbf24;}.sfab-est.suspendida{background:rgba(244,63,94,.14);color:#fb7185;}',
    '.sfab-pie{text-align:center;padding:4px 0 6px;}.sfab-pie small{display:block;font-size:11px;color:var(--text3,#5a6f96);}',
    '.sfab-pie small:first-child{text-transform:uppercase;letter-spacing:.6px;}.sfab-pie .sf-logo-m{width:180px;margin:8px auto;}',
    '.sf-nueva{position:fixed;left:50%;bottom:18px;transform:translateX(-50%);z-index:99990;display:flex;align-items:center;gap:12px;max-width:calc(100% - 24px);width:520px;box-sizing:border-box;padding:12px 14px;border-radius:14px;background:var(--surface,#0c1424);border:1px solid #3b82f6;box-shadow:0 18px 40px rgba(0,0,0,.4);font-family:Inter,system-ui,sans-serif;color:var(--text,#dce8ff);animation:sfdUp .2s ease;}',
    '.sf-nueva svg{flex-shrink:0;width:22px;height:22px;fill:none;stroke:#60a5fa;stroke-width:2;stroke-linecap:round;stroke-linejoin:round;}',
    '.sf-nueva div{flex:1;min-width:0;}.sf-nueva b{display:block;font-size:13.5px;}.sf-nueva small{display:block;font-size:12px;color:var(--text2,#8ea6cc);}',
    '.sf-nueva .sfd-btn{min-width:0;padding:9px 14px;}',
    '.nav-icon .sf-ico{width:18px;height:18px;vertical-align:-3px;opacity:.9;}',
    '.sf-puntos{list-style:none;margin:0;padding:0;display:grid;gap:9px;}',
    '.sf-puntos li{display:flex;gap:9px;align-items:flex-start;font-size:12.5px;line-height:1.45;color:var(--text2,#8ea6cc);}',
    '.sf-puntos svg{flex-shrink:0;width:16px;height:16px;margin-top:1px;fill:none;stroke:#34d399;stroke-width:2.2;stroke-linecap:round;stroke-linejoin:round;}',
    '.sf-legal{margin:14px 0 0;text-align:center;font-size:11.5px;line-height:1.5;color:var(--text3,#5a6f96);}',
    '.sf-legal a{color:var(--text2,#8ea6cc);text-decoration:underline;}',
    '.sfab-legal{text-align:center;font-size:12px;margin:2px 0 8px;}.sfab-legal a{color:var(--text2,#8ea6cc);}',
    '.sf-link{display:block;width:100%;background:none;border:0;margin-top:12px;font:600 13px inherit;color:#60a5fa;cursor:pointer;text-align:center;padding:4px;}',
    '.sf-prueba{margin-top:18px;padding:12px 14px;border:1px dashed rgba(59,130,246,.45);border-radius:11px;display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;background:rgba(59,130,246,.06);}',
    '.sf-prueba span{font-size:12.5px;color:#8ea6cc;}.sf-prueba button{border:0;background:none;color:#60a5fa;font:700 13.5px Inter,system-ui,sans-serif;cursor:pointer;padding:2px 0;}',
    '.sf-prueba button:hover{text-decoration:underline;}',
    '.sf-2c{display:grid;grid-template-columns:1fr 1fr;gap:12px;}@media(max-width:480px){.sf-2c{grid-template-columns:1fr;gap:0;}}',
    '.sf-ayuda{display:block;font-size:11.5px;color:#7f92b8;margin-top:6px;line-height:1.45;}.sf-ayuda b{color:#dce8ff;font-family:Inter,monospace;}.sf-ayuda.mal{color:#fda4af;}',
    '.sf-trampa{position:absolute;left:-9999px;width:1px;height:1px;overflow:hidden;}',
    '#sf-acceso .sf-acepta{display:flex;gap:9px;align-items:flex-start;font:400 12.5px/1.45 Inter,system-ui,sans-serif;text-transform:none;letter-spacing:0;color:#8ea6cc;margin:2px 0 16px;cursor:pointer;}',
    '#sf-acceso .sf-acepta input{width:16px;height:16px;flex:none;margin:1px 0 0;accent-color:#3b82f6;}#sf-acceso .sf-acepta a{color:#93c5fd;}',
    '#sf-acceso a.sf-link{text-decoration:none;font:600 13px Inter,system-ui,sans-serif;line-height:1.45;}#sf-acceso a.sf-link:hover{text-decoration:underline;}',
    '.sf-nota-prueba{font-size:11.5px;color:#7f92b8;margin:12px 0 0;line-height:1.5;text-align:center;}',
    '.sf-bien-ico{font-size:38px;line-height:1;margin-bottom:10px;}',
    '.sf-datos{display:grid;gap:0;border:1px solid #1e2f52;border-radius:12px;overflow:hidden;margin:4px 0 14px;}',
    '.sf-datos div{display:flex;justify-content:space-between;gap:10px;padding:11px 14px;border-top:1px solid #1e2f52;font-size:13px;}.sf-datos div:first-child{border-top:0;}',
    '.sf-datos span{color:#7f92b8;}.sf-datos b{color:#dce8ff;font-family:Inter,monospace;text-align:right;}',
    '.sf-enlace{margin-bottom:18px;}.sf-enlace span{display:block;font-size:11px;font-weight:700;letter-spacing:.6px;text-transform:uppercase;color:#8ea6cc;margin-bottom:6px;}',
    '.sf-enlace div{display:flex;gap:8px;align-items:center;}.sf-enlace code{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;background:#060c1a;border:1px solid #1e2f52;border-radius:9px;padding:10px 12px;font-size:12px;color:#93c5fd;}',
    '.sf-enlace button{border:1px solid #24365e;background:#111d35;color:#dce8ff;border-radius:9px;padding:10px 12px;font:700 12.5px Inter,system-ui,sans-serif;cursor:pointer;white-space:nowrap;}',
    '.sf-aviso-prueba{display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin:0 0 16px;padding:10px 14px;border-radius:12px;background:rgba(245,158,11,.1);border:1px solid rgba(245,158,11,.32);font-family:Inter,system-ui,sans-serif;}',
    '.sf-aviso-prueba div{flex:1;min-width:200px;font-size:13px;color:var(--text2,#8ea6cc);}.sf-aviso-prueba b{color:#fbbf24;}',
    '.sf-aviso-prueba a{font:700 12.5px Inter,system-ui,sans-serif;color:#fff;background:#16a34a;border-radius:9px;padding:8px 12px;text-decoration:none;white-space:nowrap;}',
    '.sf-aviso-prueba button{border:0;background:none;color:var(--text3,#5a6f96);font-size:18px;cursor:pointer;line-height:1;padding:0 4px;}',
    '.sf-ok{background:rgba(16,185,129,.1);border:1px solid rgba(16,185,129,.3);color:#6ee7b7;border-radius:10px;padding:12px 14px;font-size:13px;line-height:1.5;margin-bottom:14px;}',
    '.sf-sol{border:1px solid rgba(245,158,11,.35);background:rgba(245,158,11,.08);border-radius:12px;padding:12px 14px;margin-bottom:16px;}',
    '.sf-sol h4{margin:0 0 8px;font-size:14px;color:#fbbf24;}',
    '.sf-sol-f{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:8px 0;border-top:1px solid rgba(245,158,11,.18);}',
    '.sf-sol-f:first-of-type{border-top:0;}',
    '.sf-sol-f .tx{flex:1;min-width:160px;font-size:13px;}',
    '.sf-sol-f small{display:block;color:var(--text3,#5a6f96);font-size:11px;}',
    '.sf-nbadge{margin-left:auto;background:#f59e0b;color:#1a1200;border-radius:99px;font-size:10px;font-weight:800;padding:1px 7px;}',
    '.sf-clave-tmp{margin:14px 0;padding:16px;border:1px dashed #3b82f6;border-radius:12px;text-align:center;font:700 24px Inter,monospace;letter-spacing:2px;color:#93c5fd;background:rgba(59,130,246,.08);user-select:all;}',
    '.sf-logo-m{display:block;width:170px;max-width:70%;height:auto;margin:6px auto 4px;}',
    '.sf-logo-m.claro{display:none;}html[data-theme=light] .sf-logo-m.oscuro{display:none;}html[data-theme=light] .sf-logo-m.claro{display:block;}',
    '@media(max-width:820px){.sf-acceso-caja{grid-template-columns:minmax(0,1fr);}.sf-marca{border-right:none;',
    '  border-bottom:1px solid #1e2f52;padding:30px 26px;}.sf-form{padding:30px 26px;}.sf-marca h1{font-size:32px;}}',

    /* — barra de usuario en la barra lateral — */
    '.sf-usuario{border:1px solid var(--border,#1e2f52);background:var(--surface2,#111d35);border-radius:10px;',
    '  padding:10px 11px;margin-bottom:9px;}',
    '.sf-usuario-fila{display:flex;align-items:center;gap:9px;}',
    '.sf-avatar{width:30px;height:30px;border-radius:8px;display:flex;align-items:center;justify-content:center;',
    '  font-family:Inter,sans-serif;font-weight:800;font-size:12px;color:#060c1a;flex-shrink:0;}',
    '.sf-usuario-nom{font-size:12px;font-weight:700;color:var(--text,#dce8ff);line-height:1.2;',
    '  white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}',
    '.sf-usuario-rol{font-size:10px;font-weight:700;letter-spacing:.4px;margin-top:2px;}',
    '.sf-usuario-acc{display:flex;gap:6px;margin-top:9px;}',
    '.sf-usuario-emp{font-size:10px;color:var(--text2,#8ea6cc);margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}',
    '.sf-mini{flex:1;padding:5px 6px;border-radius:6px;border:1px solid var(--border,#1e2f52);',
    '  background:var(--surface,#0c1424);color:var(--text2,#8ea6cc);font-size:10.5px;font-family:Inter,sans-serif;',
    '  font-weight:600;cursor:pointer;transition:background .16s,color .16s;}',
    '.sf-mini:hover{background:var(--surface3,#172344);color:var(--text,#dce8ff);}',
    '.sf-conexion{display:flex;align-items:center;gap:6px;font-size:10.5px;font-weight:700;',
    '  padding:6px 9px;border-radius:7px;margin-bottom:9px;justify-content:center;}',
    '.sf-punto{width:7px;height:7px;border-radius:50%;}',
    '.sf-conexion.ok{background:rgba(16,185,129,.1);color:#10b981;} .sf-conexion.ok .sf-punto{background:#10b981;}',
    '.sf-conexion.sync{background:rgba(59,130,246,.1);color:#60a5fa;} .sf-conexion.sync .sf-punto{background:#60a5fa;',
    '  animation:sfLatido 1s infinite;}',
    '.sf-conexion.offline{background:rgba(244,63,94,.1);color:#f43f5e;} .sf-conexion.offline .sf-punto{background:#f43f5e;}',
    '@keyframes sfLatido{0%,100%{opacity:1}50%{opacity:.25}}',
    '@media(prefers-reduced-motion:reduce){.sf-conexion.sync .sf-punto{animation:none;}}',
    '.sf-solo-lectura{background:rgba(139,92,246,.1);border:1px solid rgba(139,92,246,.3);color:#a78bfa;',
    '  border-radius:7px;padding:6px 9px;font-size:10.5px;font-weight:700;text-align:center;margin-bottom:9px;}',
    '.sf-oculto{display:none !important;}',
    '.bit-res{display:grid;grid-template-columns:repeat(5,1fr);gap:12px;margin:4px 0 16px;}',
    '.bit-card{all:unset;box-sizing:border-box;cursor:pointer;background:var(--surface);border:1px solid var(--border);border-radius:12px;padding:12px 16px;display:flex;flex-direction:column;gap:4px;border-top:3px solid var(--border);}',
    '.bit-card.hay{border-top-color:var(--c);}',
    '.bit-card span{font-size:11.5px;font-weight:600;letter-spacing:.3px;color:var(--text2);}',
    '.bit-card b{font-size:24px;font-weight:800;color:var(--text3);}',
    '.bit-card.hay b{color:var(--c);}',
    '.bit-card:hover{background:var(--surface2);}',
    '.bit-filtros{flex-wrap:wrap;gap:8px;align-items:center;}',
    '.bit-filtros .search-input{flex:1;min-width:220px;}',
    '.bit-filtros label{display:flex;align-items:center;gap:6px;font-size:12px;color:var(--text3);}',
    '.bit-filtros input[type=date],.bit-filtros select{width:auto;padding:8px 10px;border-radius:8px;border:1px solid var(--border);background:var(--surface);color:var(--text);font-family:Inter;font-size:13px;}',
    '.bit-chk input{width:auto;}',
    '.bit-acc{display:inline-block;font-size:12px;font-weight:600;padding:3px 10px;border-radius:20px;background:var(--surface2);color:var(--text);white-space:nowrap;}',
    '.bit-acc.alto{background:rgba(239,68,68,.14);color:var(--red);}',
    'tr.bit-alto td:first-child{box-shadow:inset 3px 0 0 var(--red);}',
    '@media (max-width:900px){.bit-res{grid-template-columns:repeat(2,1fr);}}',
  ].join('\n');

  function inyectarEstilos() {
    var st = document.createElement('style');
    st.id = 'sf-estilos';
    st.textContent = CSS;
    document.head.appendChild(st);
  }

  /* ======================================================================
     4. PANTALLA DE ACCESO
     ====================================================================== */

  var ROLES_CHIP = [
    { k: 'administrador', l: 'Administrador', c: '#f59e0b' },
    { k: 'auditor',       l: 'Auditor',       c: '#8b5cf6' },
    { k: 'facturador2',   l: 'Facturador 2',  c: '#3b82f6' },
    { k: 'facturador',    l: 'Facturador',    c: '#10b981' }
  ];

  function pantallaAcceso() {
    var d = document.createElement('div');
    d.id = 'sf-acceso';
    d.innerHTML =
      '<div class="sf-acceso-caja">' +
        '<div class="sf-marca">' +
          '<div>' +
            '<span class="sf-marca-badge">FACTURACIÓN · HONDURAS</span>' +
            '<h1>' + esc(CFG.MARCA || 'SarFact') + '<em>.</em></h1>' +
            '<p>Facturación, inventario y arqueo de caja con historial en la nube. ' +
               'Cada documento queda registrado con el usuario que lo emitió.</p>' +
            '<div class="sf-roles">' +
              ROLES_CHIP.map(function (r) {
                return '<span class="sf-rol-chip" style="color:' + r.c + '">' + r.l + '</span>';
              }).join('') +
            '</div>' +
          '</div>' +
          '<div class="sf-cinta">' +
            '<ul class="sf-puntos">' +
              ['Numeración fiscal asignada y controlada por el servidor',
               'Cada factura, anulación y cobro queda registrado con su usuario',
               'Funciona en computadora y celular, con tus datos en la nube'].map(function (t) {
                return '<li><svg viewBox="0 0 24 24"><path d="m5 12 5 5 9-10"/></svg><span>' + t + '</span></li>';
              }).join('') +
            '</ul>' +
          '</div>' +
        '</div>' +
        '<div class="sf-form">' +
          '<h2>Entrar al sistema</h2>' +
          '<p class="sf-sub">Usa las credenciales que te entregó el administrador.</p>' +
          '<div class="sf-error" id="sf-error"></div>' +
          '<div class="sf-campo"><label for="sf-empresa">Código de empresa</label>' +
            '<input id="sf-empresa" type="text" autocomplete="organization" spellcheck="false" ' +
              'autocapitalize="characters" placeholder="FERRE-ROBLE" style="text-transform:uppercase"></div>' +
          '<div class="sf-campo"><label for="sf-usuario">Usuario</label>' +
            '<input id="sf-usuario" type="text" autocomplete="username" spellcheck="false" placeholder="facturador"></div>' +
          '<div class="sf-campo"><label for="sf-pass">Contraseña</label>' +
            '<input id="sf-pass" type="password" autocomplete="current-password" placeholder="••••••••"></div>' +
          '<button class="sf-btn" id="sf-entrar">Entrar</button>' +
          '<button type="button" class="sf-link" id="sf-olvide">¿Olvidaste tu contraseña?</button>' +
          '<div class="sf-prueba"><span>¿Todavía no usas SarFact-VM?</span><button type="button" id="sf-prueba">Prueba gratis 15 días →</button></div>' +
          '<p class="sf-legal">Al entrar aceptas los <a href="legal.html#terminos" target="_blank" rel="noopener">Términos de uso</a> ' +
            'y la <a href="legal.html#privacidad" target="_blank" rel="noopener">Política de privacidad</a>.</p>' +
          '<div class="sf-pie">' + esc(CFG.SUBMARCA || '') +
            '<img class="sf-logo-m" src="assets/marca/molina-blanco.png" alt="Molina Soluciones Digitales">' +
            'v' + SF.version + '</div>' +
        '</div>' +
      '</div>';
    document.body.appendChild(d);

    $('#sf-entrar').addEventListener('click', intentarEntrar);
    $('#sf-olvide').addEventListener('click', vistaSolicitarClave);
    $('#sf-prueba').addEventListener('click', vistaRegistro);
    var qs = new URLSearchParams(location.search);
    if (qs.has('prueba') || /prueba/.test(location.hash)) { setTimeout(vistaRegistro, 0); return; }
    ['sf-empresa', 'sf-usuario', 'sf-pass'].forEach(function (id) {
      $('#' + id).addEventListener('keydown', function (e) { if (e.key === 'Enter') intentarEntrar(); });
    });
    // Se recuerda el código de empresa del último acceso en este equipo
    var ultima = '';
    try { ultima = localStorage.getItem('sf.empresa') || ''; } catch (e) {}
    // Enlace personal de la empresa: …/?empresa=CODIGO deja el código listo
    var delEnlace = (new URLSearchParams(location.search).get('empresa') || '').trim().toUpperCase().replace(/[^A-Z0-9-]/g, '');
    if (delEnlace) { ultima = delEnlace; try { localStorage.setItem('sf.empresa', delEnlace); } catch (e) {} }
    $('#sf-empresa').value = ultima;
    setTimeout(function () { $(ultima ? '#sf-usuario' : '#sf-empresa').focus(); }, 120);
    animarCinta();
  }

  var cintaTimer = null;
  function animarCinta(numeroFinal) {
    var el = $('#sf-cinta');
    if (!el) return;
    if (cintaTimer) clearInterval(cintaTimer);
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      if (numeroFinal) el.textContent = numeroFinal;
      return;
    }
    var i = 0;
    cintaTimer = setInterval(function () {
      i++;
      if (numeroFinal && i > 14) { clearInterval(cintaTimer); el.textContent = numeroFinal; return; }
      var n = String(Math.floor(Math.random() * 99999999)).padStart(8, '0');
      el.textContent = '001-001-01-' + n;
    }, 70);
  }

  function errorAcceso(msg) {
    var e = $('#sf-error');
    if (!e) { alert(msg); return; }
    e.textContent = msg;
    e.style.display = 'block';
  }

  function intentarEntrar() {
    var btn = $('#sf-entrar');
    var empresa = $('#sf-empresa').value.trim().toUpperCase();
    var usuario = $('#sf-usuario').value.trim();
    var pass = $('#sf-pass').value;
    if (!empresa) { errorAcceso('Escribe el código de tu empresa.'); return; }
    if (!usuario || !pass) { errorAcceso('Escribe tu usuario y tu contraseña.'); return; }
    if (!CFG.API_URL || CFG.API_URL.indexOf('PEGA_AQUI') >= 0) {
      errorAcceso('Falta configurar la URL del servidor en assets/sf-config.js.');
      return;
    }

    $('#sf-error').style.display = 'none';
    btn.disabled = true;
    btn.textContent = 'Verificando…';

    SF.api('login', { empresa: empresa, usuario: usuario, password: pass, agente: navigator.userAgent })
      .then(function (r) {
        if (!r.ok) {
          btn.disabled = false; btn.textContent = 'Entrar';
          errorAcceso(r.error || 'No se pudo iniciar sesión.');
          return;
        }
        SF.token = r.token;
        try { sessionStorage.setItem('sf.token', r.token); } catch (e) {}
        try { localStorage.setItem('sf.empresa', empresa); } catch (e) {}
        if (r.debeCambiar) { vistaClaveNueva(pass); return; }
        btn.textContent = 'Cargando datos…';
        return cargarYArrancar();
      })
      .catch(function (e) {
        btn.disabled = false; btn.textContent = 'Entrar';
        errorAcceso('No se pudo contactar al servidor. Revisa tu conexión. (' + e.message + ')');
      });
  }

  /* Prueba gratis: la persona crea su empresa y entra como administrador */
  function vistaRegistro() {
    var f = $('#sf-acceso .sf-form'); if (!f) return;
    var abierto = Date.now(), codigoTocado = false, tSug = null;
    f.innerHTML =
      '<h2>Prueba gratis 15 días</h2>' +
      '<p class="sf-sub">Crea la cuenta de tu negocio en un minuto. Sin tarjeta y sin compromiso.</p>' +
      '<div class="sf-error" id="sf-error"></div>' +
      '<div class="sf-campo"><label for="sf-g-negocio">Nombre del negocio *</label><input id="sf-g-negocio" maxlength="120" autocomplete="organization" placeholder="Ej.: Ferretería El Roble"></div>' +
      '<div class="sf-campo"><label for="sf-g-contacto">Tu nombre *</label><input id="sf-g-contacto" maxlength="80" autocomplete="name" placeholder="Nombre y apellido"></div>' +
      '<div class="sf-2c"><div class="sf-campo"><label for="sf-g-wa">WhatsApp *</label><input id="sf-g-wa" inputmode="tel" autocomplete="tel" maxlength="14" placeholder="9999-9999"></div>' +
        '<div class="sf-campo"><label for="sf-g-correo">Correo</label><input id="sf-g-correo" type="email" autocomplete="email" maxlength="120" placeholder="Opcional"></div></div>' +
      '<div class="sf-campo"><label for="sf-g-codigo">Código de tu empresa</label><input id="sf-g-codigo" maxlength="30" spellcheck="false" autocapitalize="characters" style="text-transform:uppercase" placeholder="Se arma con el nombre del negocio">' +
        '<small class="sf-ayuda" id="sf-g-cod-ayuda">Lo usarás para entrar, junto con el usuario <b>admin</b>.</small></div>' +
      '<div class="sf-2c"><div class="sf-campo"><label for="sf-g-pass">Contraseña *</label><input id="sf-g-pass" type="password" autocomplete="new-password" placeholder="Mínimo 8 caracteres"></div>' +
        '<div class="sf-campo"><label for="sf-g-pass2">Repítela *</label><input id="sf-g-pass2" type="password" autocomplete="new-password" placeholder="••••••••"></div></div>' +
      '<div class="sf-trampa" aria-hidden="true"><label>Sitio web<input id="sf-g-web" tabindex="-1" autocomplete="off"></label></div>' +
      '<label class="sf-acepta"><input type="checkbox" id="sf-g-acepta"> <span>Acepto los <a href="legal.html#terminos" target="_blank" rel="noopener">Términos de uso</a> y la <a href="legal.html#privacidad" target="_blank" rel="noopener">Política de privacidad</a>.</span></label>' +
      '<button class="sf-btn" id="sf-g-crear">Crear mi cuenta de prueba</button>' +
      '<p class="sf-nota-prueba">Durante la prueba emites <b>recibos internos</b> (sin valor fiscal). Cuando tengas tu CAI del SAR lo registras en Mi Empresa.</p>' +
      '<button type="button" class="sf-link" id="sf-g-volver">← Ya tengo cuenta: entrar</button>';
    $('#sf-g-volver').addEventListener('click', function () { history.replaceState(null, '', location.pathname); location.reload(); });
    var ayuda = function (txt, mal) { var a = $('#sf-g-cod-ayuda'); a.innerHTML = txt; a.className = 'sf-ayuda' + (mal ? ' mal' : ''); };
    var sugerir = function () {
      clearTimeout(tSug);
      tSug = setTimeout(function () {
        var cod = $('#sf-g-codigo').value.trim().toUpperCase(), neg = $('#sf-g-negocio').value.trim();
        SF.api('sugerirCodigo', codigoTocado && cod ? { codigo: cod } : { nombre: neg }).then(function (r) {
          if (!r || !r.ok) return;
          if (!codigoTocado && r.codigo) $('#sf-g-codigo').value = r.codigo;
          if (!r.codigo) ayuda('Lo usarás para entrar, junto con el usuario <b>admin</b>.');
          else if (r.libre) ayuda('✓ <b>' + esc(r.codigo) + '</b> está disponible. Lo usarás para entrar, con el usuario <b>admin</b>.');
          else ayuda(esc(r.motivo || 'Ese código no está disponible.'), true);
        }).catch(function () {});
      }, 450);
    };
    $('#sf-g-negocio').addEventListener('input', function () { if (!codigoTocado) sugerir(); });
    $('#sf-g-codigo').addEventListener('input', function () { codigoTocado = !!this.value.trim(); this.value = this.value.toUpperCase().replace(/[^A-Z0-9-]/g, ''); sugerir(); });
    $('#sf-g-wa').addEventListener('input', function () { var d = this.value.replace(/\D/g, '').slice(0, 8); this.value = d.length > 4 ? d.slice(0, 4) + '-' + d.slice(4) : d; });
    $('#sf-g-crear').addEventListener('click', function () {
      var b = this, g = function (id) { return $('#sf-g-' + id).value.trim(); };
      var datos = { negocio: g('negocio'), contacto: g('contacto'), whatsapp: g('wa'), correo: g('correo'), codigo: g('codigo').toUpperCase(),
                    password: $('#sf-g-pass').value, web: $('#sf-g-web').value, acepta: $('#sf-g-acepta').checked, t: Date.now() - abierto, agente: navigator.userAgent };
      var e = datos.negocio.length < 3 ? 'Escribe el nombre de tu negocio.' : datos.contacto.length < 3 ? 'Escribe tu nombre.'
        : !/^[2-9]\d{7}$/.test(datos.whatsapp.replace(/\D/g, '')) ? 'Escribe tu número de WhatsApp (8 dígitos).'
        : datos.correo && !/^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(datos.correo) ? 'Revisa el correo.'
        : datos.password.length < 8 ? 'La contraseña debe tener al menos 8 caracteres.'
        : datos.password !== $('#sf-g-pass2').value ? 'Las dos contraseñas no coinciden.'
        : !datos.acepta ? 'Acepta los términos de uso y la política de privacidad para continuar.' : '';
      if (e) { errorAcceso(e); return; }
      $('#sf-error').style.display = 'none'; b.disabled = true; b.textContent = 'Creando tu cuenta…';
      SF.api('registroPrueba', datos).then(function (r) {
        if (!r.ok) { b.disabled = false; b.textContent = 'Crear mi cuenta de prueba'; errorAcceso(r.error || 'No se pudo crear la cuenta.'); return; }
        SF.token = r.token;
        try { sessionStorage.setItem('sf.token', r.token); localStorage.setItem('sf.empresa', r.codigo); } catch (x) {}
        vistaBienvenida(r, datos);
      }).catch(function (x) { b.disabled = false; b.textContent = 'Crear mi cuenta de prueba'; errorAcceso('No se pudo contactar al servidor. Revisa tu conexión. (' + x.message + ')'); });
    });
    setTimeout(function () { if (window.innerWidth < 900) f.scrollIntoView({ block: 'start' }); $('#sf-g-negocio').focus({ preventScroll: window.innerWidth < 900 }); }, 80);
  }
  function vistaBienvenida(r, datos) {
    var f = $('#sf-acceso .sf-form'); if (!f) return;
    var enlace = location.origin + location.pathname + '?empresa=' + encodeURIComponent(r.codigo);
    var vence = new Date(r.vence + 'T12:00:00').toLocaleDateString('es-HN', { day: 'numeric', month: 'long', year: 'numeric' });
    var wa = 'https://wa.me/' + String(CFG.SOPORTE_WA || '').replace(/\D/g, '') + '?text=' + encodeURIComponent('Hola, acabo de crear mi prueba de SarFact-VM.\nNegocio: ' + datos.negocio + '\nCódigo: ' + r.codigo + '\n¿Me ayudan a empezar?');
    setTimeout(function () { if (window.innerWidth < 900) f.scrollIntoView({ block: 'start' }); }, 50);
    f.innerHTML =
      '<div class="sf-bien-ico">🎉</div><h2>¡Tu cuenta está lista!</h2>' +
      '<p class="sf-sub">Tu prueba gratis dura hasta el <b>' + esc(vence) + '</b>. Guarda estos datos para entrar desde cualquier equipo:</p>' +
      '<div class="sf-datos"><div><span>Código de empresa</span><b>' + esc(r.codigo) + '</b></div><div><span>Usuario</span><b>admin</b></div><div><span>Contraseña</span><b>La que acabas de crear</b></div></div>' +
      '<div class="sf-enlace"><span>Tu enlace directo</span><div><code id="sf-g-enlace">' + esc(enlace) + '</code><button type="button" id="sf-g-copiar">Copiar</button></div></div>' +
      '<button class="sf-btn" id="sf-g-entrar">Entrar a mi empresa</button>' +
      '<a class="sf-link" href="' + esc(wa) + '" target="_blank" rel="noopener">¿Quieres que te ayudemos a empezar? Escríbenos por WhatsApp</a>';
    $('#sf-g-copiar').addEventListener('click', function () {
      var b = this; try { navigator.clipboard.writeText(enlace).then(function () { b.textContent = '¡Copiado!'; }); } catch (x) { b.textContent = 'Cópialo a mano'; }
    });
    $('#sf-g-entrar').addEventListener('click', function () { this.disabled = true; this.textContent = 'Cargando…'; history.replaceState(null, '', location.pathname + '?empresa=' + encodeURIComponent(r.codigo)); cargarYArrancar(); });
  }

  /* «¿Olvidaste tu contraseña?»: el aviso le llega al administrador de la empresa */
  function vistaSolicitarClave() {
    var f = $('#sf-acceso .sf-form'); if (!f) return;
    var emp = ($('#sf-empresa') || {}).value || '', usu = ($('#sf-usuario') || {}).value || '';
    f.dataset.original = f.dataset.original || f.innerHTML;
    f.innerHTML =
      '<h2>¿Olvidaste tu contraseña?</h2>' +
      '<p class="sf-sub">Escribe tu empresa y tu usuario. Le avisaremos al administrador de tu empresa para que te dé una clave temporal; al entrar con ella crearás tu contraseña nueva.</p>' +
      '<div class="sf-error" id="sf-error"></div><div id="sf-ok"></div>' +
      '<div class="sf-campo"><label for="sf-r-empresa">Código de empresa</label>' +
        '<input id="sf-r-empresa" type="text" spellcheck="false" autocapitalize="characters" style="text-transform:uppercase" value="' + esc(emp.toUpperCase()) + '"></div>' +
      '<div class="sf-campo"><label for="sf-r-usuario">Usuario</label>' +
        '<input id="sf-r-usuario" type="text" spellcheck="false" autocomplete="username" value="' + esc(usu) + '"></div>' +
      '<button class="sf-btn" id="sf-r-enviar">Avisar al administrador</button>' +
      '<button type="button" class="sf-link" id="sf-r-volver">← Volver a entrar</button>';
    $('#sf-r-volver').addEventListener('click', function () { location.reload(); });
    $('#sf-r-enviar').addEventListener('click', function () {
      var e = $('#sf-r-empresa').value.trim().toUpperCase(), u = $('#sf-r-usuario').value.trim(), b = $('#sf-r-enviar');
      if (!e || !u) { errorAcceso('Escribe el código de tu empresa y tu usuario.'); return; }
      $('#sf-error').style.display = 'none'; b.disabled = true; b.textContent = 'Enviando…';
      SF.api('solicitarClave', { empresa: e, usuario: u }).then(function (r) {
        b.disabled = false; b.textContent = 'Avisar al administrador';
        if (!r.ok) { errorAcceso(r.error || 'No se pudo enviar el aviso.'); return; }
        $('#sf-ok').innerHTML = '<div class="sf-ok">✅ ' + esc(r.mensaje) + '</div>';
        b.style.display = 'none';
      }).catch(function (x) { b.disabled = false; b.textContent = 'Avisar al administrador'; errorAcceso('No se pudo contactar al servidor. (' + x.message + ')'); });
    });
    setTimeout(function () { $(emp ? '#sf-r-usuario' : '#sf-r-empresa').focus(); }, 80);
  }

  /* Entró con clave temporal: debe crear su contraseña antes de usar el sistema */
  function vistaClaveNueva(temporal) {
    var f = $('#sf-acceso .sf-form'); if (!f) return;
    f.innerHTML =
      '<h2>Crea tu contraseña nueva</h2>' +
      '<p class="sf-sub">Entraste con una clave temporal. Escribe la contraseña que usarás de ahora en adelante (mínimo 6 caracteres).</p>' +
      '<div class="sf-error" id="sf-error"></div>' +
      '<div class="sf-campo"><label for="sf-n1">Contraseña nueva</label><input id="sf-n1" type="password" autocomplete="new-password"></div>' +
      '<div class="sf-campo"><label for="sf-n2">Repite la contraseña nueva</label><input id="sf-n2" type="password" autocomplete="new-password"></div>' +
      '<button class="sf-btn" id="sf-n-guardar">Guardar y entrar</button>';
    var guardar = function () {
      var a = $('#sf-n1').value, b = $('#sf-n2').value, btn = $('#sf-n-guardar');
      if (a.length < 6) { errorAcceso('La contraseña debe tener al menos 6 caracteres.'); return; }
      if (a !== b) { errorAcceso('Las contraseñas no coinciden.'); return; }
      $('#sf-error').style.display = 'none'; btn.disabled = true; btn.textContent = 'Guardando…';
      SF.api('cambiarPassword', { actual: temporal, nueva: a }).then(function (r) {
        if (!r.ok) { btn.disabled = false; btn.textContent = 'Guardar y entrar'; errorAcceso(r.error || 'No se pudo guardar.'); return; }
        btn.textContent = 'Cargando datos…';
        return cargarYArrancar();
      }).catch(function (x) { btn.disabled = false; btn.textContent = 'Guardar y entrar'; errorAcceso('No se pudo contactar al servidor. (' + x.message + ')'); });
    };
    $('#sf-n-guardar').addEventListener('click', guardar);
    $('#sf-n2').addEventListener('keydown', function (e) { if (e.key === 'Enter') guardar(); });
    setTimeout(function () { $('#sf-n1').focus(); }, 80);
  }

  var avisoLicencia = false;
  SF.licenciaVencida = function (msg) {
    if (avisoLicencia) return;
    avisoLicencia = true;
    SF.token = null;
    try { sessionStorage.removeItem('sf.token'); } catch (e) {}
    SFD.aviso(msg || 'La licencia de esta empresa no está vigente.', { titulo: 'Licencia no vigente', icono: 'peligro' })
      .then(function () { location.reload(); });
  };

  SF.sesionExpirada = function () {
    SF.token = null;
    try { sessionStorage.removeItem('sf.token'); } catch (e) {}
    if (SF.listo) {
      SFD.aviso('Por seguridad, vuelve a entrar con tu usuario y contraseña.', { titulo: 'Tu sesión expiró', si: 'Entrar de nuevo' })
        .then(function () { location.reload(); });
    }
  };

  /* ======================================================================
     5. ARRANQUE: bootstrap + inyección del núcleo
     ====================================================================== */

  function cargarYArrancar() {
    return SF.api('bootstrap', {}).then(function (r) {
      if (!r.ok) { errorAcceso(r.error || 'No se pudieron cargar los datos.'); return; }

      SF.sesion = r.sesion;
      SF.permisos = r.permisos || [];
      SF.rev = r.rev || 0;
      SF.fiscal = r.fiscal || {};
      SF.rolesInfo = r.roles || {};
      SF.idsBase = r.idsBase || {};
      SF.solicitudesClave = r.solicitudesClave || 0;
      SF.licencia = r.licencia || {};

      window.__SF_DATA__ = normalizarDatos(r.data);
      animarCinta(SF.fiscal.prefijo + String(SF.fiscal.siguiente).padStart(8, '0'));

      setTimeout(function () {
        var cap = $('#sf-acceso');
        if (cap) cap.remove();
        arrancarNucleo();
      }, 700);
    });
  }

  function normalizarDatos(d) {
    d = d || {};
    ['productos', 'clientes', 'facturas', 'compras', 'cuentasPorCobrar', 'historialArqueos']
      .forEach(function (k) { if (!Array.isArray(d[k])) d[k] = []; });

    // Los arqueos guardan el detalle completo dentro de `detalle`
    d.historialArqueos = d.historialArqueos.map(hidratarArqueo);

    d.productos.forEach(function (p) {
      p.isv = parseInt(p.isv) || 0;
      p.precio = parseFloat(p.precio) || 0;
      p.costo = parseFloat(p.costo) || 0;
      p.stock = parseFloat(p.stock) || 0;
    });
    d.facturas.sort(function (a, b) { return (b.id || 0) - (a.id || 0); });
    if (!d.empresa) d.empresa = {};
    if (!d.seguridad) d.seguridad = { pin: '', adminPass: '' };
    if (!d.arqueoActual) d.arqueoActual = {};

    // El cajero del turno es siempre el usuario que inició sesión
    d.cajeros = [{
      id: SF.sesion ? Number(SF.sesion.terminal) : 1,
      nombre: SF.sesion ? SF.sesion.nombre : 'Cajero',
      pin: '',
      activo: true
    }];
    return d;
  }

  function hidratarArqueo(a) {
    if (a && a.detalle && typeof a.detalle === 'object' && !Array.isArray(a.detalle)) {
      var full = Object.assign({}, a.detalle, a);
      delete full.detalle;
      return full;
    }
    var c = Object.assign({}, a);
    delete c.detalle;
    return c;
  }

  function arrancarNucleo() {
    var fuente = document.getElementById('sf-core');
    if (!fuente) { alert('No se encontró el núcleo de la aplicación.'); return; }

    var s = document.createElement('script');
    s.textContent = fuente.textContent;
    document.body.appendChild(s);

    SF.listo = true;
    SF.soloLectura = !(SF.puede('factura.crear') || SF.puede('producto.editar') ||
                       SF.puede('cliente.crear') || SF.puede('arqueo.abrir') ||
                       SF.puede('empresa.editar'));
    SF.sync.iniciarLinea();
    setTimeout(function () { SF.sync.enviarPendientesGuardados(); }, 1500);
    construirBarraUsuario();
    construirSeccionesExtra();
    construirSoporte();
    iconizarMenu();
    vigilarVersion();
    aplicarPermisosUI();
    envolverFunciones();
    observarDOM();
    SF.sync.arrancarPoll();
    aviso('Sesión iniciada como ' + SF.sesion.nombre + ' · ' + SF.sesion.rolLabel);
    marcarSolicitudes(SF.solicitudesClave);
    setTimeout(revisarAsistente, 900);
    avisoPrueba();
    setTimeout(recordarRespaldo, 4000);
    if (SF.solicitudesClave > 0) setTimeout(function () {
      aviso('🔑 ' + (SF.solicitudesClave === 1 ? 'Un usuario pidió' : SF.solicitudesClave + ' usuarios pidieron') +
            ' restablecer su contraseña. Míralo en «Configuración › Usuarios y roles».', 'warning');
    }, 1800);
  }

  /** Respaldo semanal: al administrador se le ofrece descargarlo si pasaron 7 días desde el último. */
  function recordarRespaldo() {
    if (!SF.puede('datos.backup') || !SF.puede('empresa.editar')) return;
    var ult = (window.data && data.empresa && data.empresa.ultimoRespaldo) || '';
    var dias = ult ? Math.floor((Date.now() - new Date(ult).getTime()) / 86400000) : null;
    if (dias !== null && dias < 7) return;
    try { if (sessionStorage.getItem('sf.respaldoPospuesto')) return; } catch (e) {}
    SFD.confirmar((dias === null ? 'Todavía no has descargado ningún respaldo.' : 'Tu último respaldo fue hace ' + dias + ' días.') +
      ' Tus datos están en la nube, pero tener una copia en esta computadora protege tu negocio. ¿Lo descargas ahora?',
      { titulo: 'Respaldo semanal', si: 'Descargar respaldo', no: 'Más tarde' }).then(function (si) {
      if (si) { window.exportarBackup(); if (data.empresa) data.empresa.ultimoRespaldo = new Date().toISOString(); }
      else { try { sessionStorage.setItem('sf.respaldoPospuesto', '1'); } catch (e) {} }
    });
  }

  /* ======================================================================
     SOPORTE: Ayuda, Acerca de y aviso de versión nueva
     ====================================================================== */
  function ventana(html, clase) {
    var capa = document.createElement('div');
    capa.className = 'sfd-capa';
    capa.innerHTML = '<div class="sfd-caja ' + (clase || '') + '" role="dialog" aria-modal="true">' +
      '<button type="button" class="sfv-x" aria-label="Cerrar">×</button>' + html + '</div>';
    document.body.appendChild(capa);
    function cerrar() { document.removeEventListener('keydown', esc1, true); capa.classList.add('fuera'); setTimeout(function () { capa.remove(); }, 160); }
    function esc1(e) { if (e.key === 'Escape') { e.preventDefault(); cerrar(); } }
    document.addEventListener('keydown', esc1, true);
    capa.addEventListener('click', function (e) { if (e.target === capa || e.target.closest('.sfv-x') || e.target.closest('[data-cerrar]')) cerrar(); });
    return { el: capa, cerrar: cerrar };
  }
  function enlaceSoporte(extra) {
    var t = 'Hola, necesito ayuda con SarFact-VM.' +
      (SF.sesion ? '\nEmpresa: ' + (SF.sesion.empresaNombre || '') + ' (' + (SF.sesion.empresa || '') + ')\nUsuario: ' + SF.sesion.usuario : '') +
      (extra ? '\n' + extra : '');
    return 'https://wa.me/' + String(CFG.SOPORTE_WA || '').replace(/\D/g, '') + '?text=' + encodeURIComponent(t);
  }
  var AYUDA = [
    ['Dónde está cada opción', 'El menú tiene pocos módulos y las opciones de cada uno salen como pestañas arriba de la pantalla.<br><b>Ventas:</b> facturas, cotizaciones, apartados y notas de crédito.<br><b>Clientes y cobros:</b> clientes, cuentas por cobrar y ventas a plazos.<br><b>Inventario:</b> inventario y guías de remisión.<br><b>Compras:</b> órdenes de compra, proveedores, cuentas por pagar y retenciones.<br><b>Caja y bancos:</b> arqueo de caja, gastos y caja chica, y bancos.<br><b>Reportes y contabilidad:</b> reportes y contabilidad.<br><b>Configuración:</b> mi empresa, usuarios y roles, bitácora y respaldo de datos.'],
    ['Emitir una factura', 'Toca <b>+ Factura</b>. Busca el producto por nombre o código, o escanea su código de barras con la pistola o con <b>Cámara</b>. En cliente escribe el nombre o elige uno registrado; si lo dejas vacío sale como <b>Consumidor Final</b>. Elige el estado (pagada o crédito) y guarda. El número de la factura lo asigna el servidor, así no se repite entre cajas.'],
    ['Abrir y cerrar la caja', 'En <b>Caja y bancos › Arqueo de Caja</b> toca <b>Abrir Turno</b> y escribe el fondo inicial. Al terminar el día cuenta billetes y monedas y toca <b>Cerrar Caja</b>: la diferencia queda registrada en el historial con tu usuario.'],
    ['Ventas al crédito y abonos', 'Al facturar elige el estado <b>Crédito</b> (el cliente debe tener nombre). La venta aparece en <b>Clientes y cobros › Cuentas por Cobrar</b>, donde tocas <b>Recibir pago</b> (o <b>Abonar</b> en una factura), escribes el monto y marcas a qué facturas se aplica. Sale un recibo numerado (RA-000001) para el cliente; para reimprimirlo toca el ojo de la factura.'],
    ['Límite de crédito', 'En <b>Clientes y cobros › Clientes</b> edita la ficha y escribe el <b>Límite de crédito</b> (vacío = sin límite; solo lo cambia el administrador). Al facturar al crédito verás cuánto tiene disponible. Si la venta lo pasa, cobra al contado o pide la contraseña de un administrador: la autorización queda en la bitácora.'],
    ['Gastos y caja chica', 'En <b>Caja y bancos › Gastos y caja chica</b> toca <b>Reponer caja chica</b> para definir el fondo y ponerle dinero. Con <b>+ Registrar gasto</b> anotas cada pago, de dónde salió y la foto del recibo. Si tienes factura con RTN, su ISV pasa al libro de compras.'],
    ['Productos y códigos de barras', 'En <b>Inventario</b> toca <b>Nuevo Producto</b>. En «Código de barras» puedes escanear con la pistola o con la cámara del celular. Luego, al facturar, basta con escanear para agregarlo. Si dejas el código vacío, el sistema le pone uno.'],
    ['Registrar una compra', 'En <b>Inventario</b> toca <b>Registrar Compra</b>. Busca el proveedor, agrega todos los productos de la factura y escribe cantidad y costo de cada uno. Con <b>+ Nuevo producto</b> lo creas sin salir. <b>Efectivo</b> sale de la caja del turno, <b>Crédito</b> queda en Cuentas por pagar y <b>Transferencia</b> se anota en Bancos.'],
    ['Datos fiscales (CAI y rango)', 'En <b>Configuración › Mi Empresa</b> registra el RTN, el CAI, el rango autorizado y la fecha límite de emisión tal como los autorizó el SAR. El sistema avisa cuando la fecha límite se acerca o el rango se está agotando.'],
    ['Facturar sin SAR', 'Si tu negocio aún no emite facturas fiscales, en <b>Configuración › Mi Empresa</b> elige <b>Sin SAR</b>: el sistema emite recibos internos (REC-) sin CAI ni ISV. No son facturas ni sirven para crédito fiscal.'],
    ['Usuarios y contraseñas', 'El administrador crea usuarios en <b>Configuración › Usuarios y roles</b>. Para cambiar tu contraseña toca <b>Clave</b>, junto a tu nombre. Si alguien la olvida, toca «¿Olvidaste tu contraseña?» en la entrada y el administrador le dará una clave temporal.']
  ];
  function abrirAyuda() {
    var v = ventana(
      '<div class="sfd-cab"><span class="sfd-ico"><svg viewBox="0 0 24 24">' + ICONOS_MENU.ayuda + '</svg></span><h3>Ayuda</h3></div>' +
      '<p class="sfd-msg">Toca un tema para ver cómo se hace.</p>' +
      '<div class="sfa-lista">' + AYUDA.map(function (a) {
        return '<details class="sfa-item"><summary>' + a[0] + '</summary><p>' + a[1] + '</p></details>';
      }).join('') + '</div>' +
      '<div class="sfa-soporte"><div><b>¿No encuentras lo que buscas?</b><small>Escríbenos por WhatsApp y te ayudamos.</small></div>' +
        '<a class="sfd-btn wa" target="_blank" rel="noopener" href="' + esc(enlaceSoporte()) + '">' +
          '<svg viewBox="0 0 24 24"><path d="M3 21l1.7-5A9 9 0 1 1 8 19.3Z"/><path d="M9 10a3 3 0 0 0 5 3l1.5.7"/></svg> Escribir a soporte</a></div>' +
      '<div class="sfd-pie"><button type="button" class="sfd-btn sec" data-acerca>Acerca de SarFact-VM y mi licencia</button></div>',
      'ancha');
    v.el.querySelector('[data-acerca]').addEventListener('click', function () { v.cerrar(); abrirAcerca(); });
    return v;
  }
  function diasHasta(f) {
    if (!f) return null;
    var hoy = new Date(); hoy.setHours(0, 0, 0, 0);
    return Math.round((new Date(f + 'T00:00:00') - hoy) / 86400000);
  }
  function abrirAcerca() {
    var l = SF.licencia || {}, d = diasHasta(l.vence);
    var est = l.estado === 'prueba' ? 'Prueba' : l.estado === 'suspendida' ? 'Suspendida' : 'Activa';
    var vence = l.vence ? new Date(l.vence + 'T12:00:00').toLocaleDateString('es-HN', { day: 'numeric', month: 'long', year: 'numeric' }) +
      (d !== null && d >= 0 ? ' · ' + (d === 0 ? 'vence hoy' : 'faltan ' + d + ' día' + (d === 1 ? '' : 's')) : '') : 'Sin vencimiento';
    var fila = function (k, v) { return '<div class="sfab-f"><span>' + k + '</span><b>' + v + '</b></div>'; };
    ventana(
      '<div class="sfab-cab"><img src="assets/icono-192.png" alt=""><div><h3>SarFact-VM</h3><small>Facturación, inventario y caja · versión ' + esc(SF.version) + '</small></div></div>' +
      '<div class="sfab-tabla">' +
        fila('Empresa', esc((SF.sesion && SF.sesion.empresaNombre) || '—')) +
        fila('Código de empresa', '<span class="sfab-cod">' + esc((SF.sesion && SF.sesion.empresa) || '—') + '</span>') +
        fila('Licencia', '<span class="sfab-est ' + esc(l.estado || 'activa') + '">' + est + '</span>') +
        fila('Vigencia', esc(vence)) +
        fila('Tu usuario', esc(SF.sesion ? SF.sesion.usuario + ' · ' + SF.sesion.rolLabel : '—')) +
      '</div>' +
      '<div class="sfab-pie"><small>Desarrollado por</small>' +
        '<img class="sf-logo-m oscuro" src="assets/marca/molina-blanco.png" alt="Molina Soluciones Digitales">' +
        '<img class="sf-logo-m claro" src="assets/marca/molina-color.png" alt="Molina Soluciones Digitales">' +
        '<small>' + esc(CFG.SOPORTE_WEB || '') + ' · © ' + new Date().getFullYear() + '</small></div>' +
      '<div class="sfab-legal"><a href="legal.html#terminos" target="_blank" rel="noopener">Términos de uso</a> · ' +
        '<a href="legal.html#privacidad" target="_blank" rel="noopener">Política de privacidad</a></div>' +
      '<div class="sfd-pie"><a class="sfd-btn sec" target="_blank" rel="noopener" href="' + esc(enlaceSoporte('Consulta sobre mi licencia.')) + '">Contactar soporte</a>' +
        '<button type="button" class="sfd-btn pri" data-cerrar>Cerrar</button></div>');
  }
  function construirSoporte() {
    var nav = $('.nav'); if (!nav) return;
    [['ayuda', 'Ayuda', abrirAyuda]].forEach(function (x) {
      var it = document.createElement('div');
      it.className = 'nav-item sf-nav-soporte';
      it.innerHTML = '<span class="nav-icon">' + svgMenu(x[0]) + '</span> ' + x[1];
      it.addEventListener('click', function () { x[2](); });   // el menú móvil se cierra solo al tocar cualquier opción
      nav.appendChild(it);
    });
    SF.abrirAyuda = abrirAyuda; SF.abrirAcerca = abrirAcerca;
  }

  /* Aviso de versión nueva: compara con version.json publicado junto a la app */
  var avisoVersion = false;
  function revisarVersion() {
    if (avisoVersion || document.hidden) return;
    fetch('version.json?t=' + Date.now(), { cache: 'no-store' }).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
      if (!j || !j.version || j.version === SF.version || avisoVersion) return;
      avisoVersion = true;
      var b = document.createElement('div');
      b.className = 'sf-nueva';
      b.innerHTML = '<svg viewBox="0 0 24 24"><path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/></svg>' +
        '<div><b>Hay una versión nueva de SarFact-VM (' + esc(j.version) + ')</b>' + (j.novedades ? '<small>' + esc(j.novedades) + '</small>' : '') + '</div>' +
        '<button type="button" class="sfd-btn pri" id="sf-actualizar">Actualizar</button>';
      document.body.appendChild(b);
      $('#sf-actualizar').addEventListener('click', function () {
        this.disabled = true; this.textContent = 'Guardando…';
        SF.sync.enviarYa().catch(function () {}).then(function () { location.reload(); });
      });
    }).catch(function () {});
  }
  function vigilarVersion() {
    setTimeout(revisarVersion, 15000);
    setInterval(revisarVersion, 10 * 60 * 1000);
    document.addEventListener('visibilitychange', function () { if (!document.hidden) revisarVersion(); });
  }

  /* ======================================================================
     EMPRESA: numeración fiscal al servidor, logo y asistente de primera vez
     ====================================================================== */
  // Del rango autorizado (000-000-00-00000000) salen el prefijo, el siguiente número y el límite
  function fiscalDesdeEmpresa(emp) {
    var re = /^(\d{3}-\d{3}-\d{2}-)(\d{8})$/;
    var a = re.exec(String(emp.rangoDesde || '').trim()), b = re.exec(String(emp.rangoHasta || '').trim());
    if (!a || !b || a[1] !== b[1]) return null;
    var desde = Number(a[2]), hasta = Number(b[2]);
    if (hasta < desde) return null;
    var sig = (SF.fiscal && SF.fiscal.prefijo === a[1]) ? Math.max(Number(SF.fiscal.siguiente) || 1, desde) : desde;
    return { prefijo: a[1], siguiente: sig, hasta: hasta };
  }
  function enviarEmpresa() {
    var interno = data.empresa && data.empresa.modoFacturacion === 'interno';
    var f = interno ? null : fiscalDesdeEmpresa(data.empresa || {});
    var p = { empresa: data.empresa };
    if (f) p.fiscal = f;
    return SF.api('guardarEmpresa', p).then(function (r) {
      if (r.ok && f) { SF.fiscal.prefijo = f.prefijo; SF.fiscal.siguiente = f.siguiente; SF.fiscal.hasta = f.hasta; }
      else if (!r.ok) aviso('⚠ ' + (r.error || 'No se pudieron guardar los datos fiscales.'), 'error');
      return r;
    });
  }
  SF.enviarEmpresa = enviarEmpresa;

  function reducirImagen(file, max) {
    max = max || 420;
    return new Promise(function (ok, mal) {
      if (!/^image\//.test(file.type)) { mal(new Error('El archivo no es una imagen.')); return; }
      if (file.size > 8 * 1024 * 1024) { mal(new Error('La imagen pesa más de 8 MB.')); return; }
      var img = new Image();
      img.onload = function () {
        var hacer = function (lado) {
          var k = Math.min(1, lado / Math.max(img.width, img.height));
          var c = document.createElement('canvas');
          c.width = Math.max(1, Math.round(img.width * k)); c.height = Math.max(1, Math.round(img.height * k));
          c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
          var url = c.toDataURL('image/webp', 0.9);
          if (url.indexOf('data:image/webp') !== 0) url = c.toDataURL('image/png');
          return url;
        };
        var url = hacer(max);
        if (url.length > 280000) url = hacer(260);
        URL.revokeObjectURL(img.src);
        ok(url);
      };
      img.onerror = function () { mal(new Error('No se pudo leer la imagen.')); };
      img.src = URL.createObjectURL(file);
    });
  }

  function necesitaAsistente() {
    if (!SF.puede('empresa.editar')) return false;
    var e = (window.data && data.empresa) || {};
    if (e.asistenteHecho) return false;
    var sinSar = e.modoFacturacion === 'interno';
    return !e.nombre || !e.direccion || (!sinSar && (!e.rtn || !e.cai || !fiscalDesdeEmpresa(e) || !e.fechaLimite));
  }
  var asistenteVisto = false;
  /* Empresa en prueba: cuántos días quedan y cómo contratar */
  function avisoPrueba() {
    var l = SF.licencia || {}, d = diasHasta(l.vence), main = $('.main');
    if (l.estado !== 'prueba' || d === null || !main || $('#sf-aviso-prueba')) return;
    try { if (sessionStorage.getItem('sf.avisoPrueba') === String(d)) return; } catch (e) {}
    var a = document.createElement('div'); a.id = 'sf-aviso-prueba'; a.className = 'sf-aviso-prueba';
    a.innerHTML = '<div>Estás usando la <b>prueba gratis</b> · ' + (d <= 0 ? '<b>vence hoy</b>' : 'quedan <b>' + d + ' día' + (d === 1 ? '' : 's') + '</b>') +
      '. Tus datos se conservan cuando actives tu licencia.</div>' +
      '<a target="_blank" rel="noopener" href="' + esc(enlaceSoporte('Quiero activar la licencia de mi empresa.')) + '">Activar licencia</a>' +
      '<button type="button" title="Ocultar" aria-label="Ocultar">×</button>';
    a.querySelector('button').addEventListener('click', function () { try { sessionStorage.setItem('sf.avisoPrueba', String(d)); } catch (e) {} a.remove(); });
    main.insertBefore(a, main.firstChild);
  }
  function revisarAsistente() {
    if (asistenteVisto || !necesitaAsistente()) return;
    try { if (sessionStorage.getItem('sf.asistenteLuego')) return; } catch (e) {}
    asistenteVisto = true;
    abrirAsistente();
  }

  function abrirAsistente() {
    var e = data.empresa || {};
    var st = {
      modo: e.modoFacturacion === 'interno' ? 'interno' : 'sar',
      nombre: e.nombre || '', nombreComercial: e.nombreComercial || '', rtn: e.rtn || '', direccion: e.direccion || '',
      tel: e.tel || '', email: e.email || '', logo: e.logo || '',
      cai: e.cai || '', rangoDesde: e.rangoDesde || '', rangoHasta: e.rangoHasta || '', fechaLimite: e.fechaLimite || ''
    };
    var pasos = function () { return st.modo === 'sar' ? ['modo', 'datos', 'logo', 'fiscal', 'fin'] : ['modo', 'datos', 'logo', 'fin']; };
    var i = 0;
    var capa = document.createElement('div');
    capa.className = 'sfd-capa';
    capa.innerHTML = '<div class="sfd-caja ancha asis" role="dialog" aria-modal="true"></div>';
    document.body.appendChild(capa);
    var caja = capa.firstChild;
    var v = function (id) { var el = caja.querySelector('#' + id); return el ? el.value.trim() : ''; };
    var campo = function (id, label, val, extra) {
      return '<label class="sfd-campo"><span>' + label + '</span><input id="' + id + '" value="' + esc(val) + '" ' + (extra || '') + '></label>';
    };
    function pintar(err) {
      var lista = pasos(), paso = lista[i];
      var prog = '<div class="asis-prog">' + lista.map(function (p, k) { return '<i class="' + (k < i ? 'h' : k === i ? 'a' : '') + '"></i>'; }).join('') + '</div>';
      var cuerpo = '';
      if (paso === 'modo') {
        cuerpo = '<h3 class="asis-t">¡Bienvenido a SarFact-VM!</h3><p class="sfd-msg">Configuremos tu empresa en pocos pasos. Primero, ¿cómo vas a facturar?</p>' +
          '<div class="asis-ops">' +
          '<button type="button" class="asis-op' + (st.modo === 'sar' ? ' on' : '') + '" data-modo="sar"><b>Con SAR</b><small>Facturas fiscales con CAI, rango autorizado e ISV.</small></button>' +
          '<button type="button" class="asis-op' + (st.modo === 'interno' ? ' on' : '') + '" data-modo="interno"><b>Sin SAR</b><small>Recibos internos sin CAI ni ISV. No sirven para crédito fiscal.</small></button></div>';
      } else if (paso === 'datos') {
        cuerpo = '<h3 class="asis-t">Datos de la empresa</h3><p class="sfd-msg">Así aparecerán en tus ' + (st.modo === 'sar' ? 'facturas' : 'recibos') + '.</p>' +
          campo('a-nombre', 'Nombre o razón social *', st.nombre, 'placeholder="Ej.: Inversiones El Roble S. de R.L."') +
          campo('a-nc', 'Nombre comercial (si es distinto)', st.nombreComercial, 'placeholder="Ej.: Ferretería El Roble"') +
          '<div class="asis-2">' + campo('a-rtn', 'RTN' + (st.modo === 'sar' ? ' *' : ''), st.rtn, 'inputmode="numeric" placeholder="14 dígitos"') +
            campo('a-tel', 'Teléfono', st.tel, 'inputmode="tel" placeholder="2550-0000"') + '</div>' +
          campo('a-dir', 'Dirección *', st.direccion, 'placeholder="Barrio, calle, ciudad"') +
          campo('a-email', 'Correo', st.email, 'type="email" placeholder="ventas@empresa.com"');
      } else if (paso === 'logo') {
        cuerpo = '<h3 class="asis-t">Logo (opcional)</h3><p class="sfd-msg">Aparece en la factura impresa y en el PDF. Puedes agregarlo después en Mi Empresa.</p>' +
          '<div class="asis-logo"><div class="asis-prev">' + (st.logo ? '<img src="' + st.logo + '" alt="">' : '<span>Sin logo</span>') + '</div>' +
          '<div><button type="button" class="sfd-btn sec" id="a-logo-btn">' + (st.logo ? 'Cambiar logo' : 'Elegir imagen') + '</button>' +
          (st.logo ? '<button type="button" class="sf-link" id="a-logo-quitar" style="text-align:left">Quitar</button>' : '') +
          '<input type="file" id="a-logo" accept="image/*" style="display:none"></div></div>';
      } else if (paso === 'fiscal') {
        cuerpo = '<h3 class="asis-t">Autorización del SAR</h3><p class="sfd-msg">Escríbelos tal como aparecen en la autorización de impresión que te entregó el SAR.</p>' +
          campo('a-cai', 'CAI *', st.cai, 'placeholder="XXXXXX-XXXXXX-XXXXXX-XXXXXX-XXXXXX-XX" style="text-transform:uppercase;font-family:monospace"') +
          '<div class="asis-2">' + campo('a-desde', 'Rango autorizado: desde *', st.rangoDesde, 'placeholder="001-001-01-00000001" inputmode="numeric" style="font-family:monospace"') +
            campo('a-hasta', 'Rango autorizado: hasta *', st.rangoHasta, 'placeholder="001-001-01-00005000" inputmode="numeric" style="font-family:monospace"') + '</div>' +
          campo('a-limite', 'Fecha límite de emisión *', st.fechaLimite, 'type="date"');
      } else {
        var f = st.modo === 'sar' ? fiscalDesdeEmpresa(st) : null;
        cuerpo = '<h3 class="asis-t">¡Todo listo!</h3><p class="sfd-msg">Revisa el resumen y toca <b>Guardar y empezar</b>.</p>' +
          '<div class="sfab-tabla">' +
            '<div class="sfab-f"><span>Empresa</span><b>' + esc(st.nombreComercial || st.nombre) + '</b></div>' +
            '<div class="sfab-f"><span>Modo</span><b>' + (st.modo === 'sar' ? 'Facturas con SAR' : 'Recibos internos (sin SAR)') + '</b></div>' +
            (f ? '<div class="sfab-f"><span>Primera factura</span><b class="sfab-cod">' + esc(f.prefijo + String(f.siguiente).padStart(8, '0')) + '</b></div>' +
                 '<div class="sfab-f"><span>Facturas autorizadas</span><b>' + (f.hasta - f.siguiente + 1).toLocaleString('es-HN') + '</b></div>' +
                 '<div class="sfab-f"><span>Fecha límite</span><b>' + esc(new Date(st.fechaLimite + 'T12:00:00').toLocaleDateString('es-HN', { day: 'numeric', month: 'long', year: 'numeric' })) + '</b></div>' : '') +
          '</div>' +
          (st.modo === 'sar' ? '<p class="asis-nota">Recuerda: emitir facturas desde un sistema puede requerir una autorización adicional del SAR. Consúltalo con tu contador.</p>' : '');
      }
      var ultimo = i === pasos().length - 1;
      caja.innerHTML = prog + cuerpo + '<div class="sfd-err">' + esc(err || '') + '</div>' +
        '<div class="sfd-pie asis-pie">' +
          (i === 0 ? '<button type="button" class="sfd-btn sec" data-a="luego">Más tarde</button>' : '<button type="button" class="sfd-btn sec" data-a="atras">Atrás</button>') +
          '<button type="button" class="sfd-btn pri" data-a="sig">' + (ultimo ? 'Guardar y empezar' : (paso === 'logo' && !st.logo ? 'Omitir' : 'Siguiente')) + '</button>' +
        '</div>';
      var primero = caja.querySelector('input:not([type=file])'); if (primero) setTimeout(function () { primero.focus(); }, 60);
    }
    function leer() {
      var paso = pasos()[i];
      if (paso === 'datos') {
        st.nombre = v('a-nombre'); st.nombreComercial = v('a-nc'); st.rtn = v('a-rtn').replace(/\s|-/g, ''); st.tel = v('a-tel');
        st.direccion = v('a-dir'); st.email = v('a-email');
        if (!st.nombre) return 'Escribe el nombre o razón social.';
        if (!st.direccion) return 'Escribe la dirección.';
        if (st.modo === 'sar' && !/^\d{14}$/.test(st.rtn)) return 'El RTN de la empresa debe tener 14 dígitos.';
        if (st.rtn && !/^\d{13,14}$/.test(st.rtn)) return 'El RTN debe tener 13 o 14 dígitos.';
        if (st.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(st.email)) return 'Revisa el correo.';
      }
      if (paso === 'fiscal') {
        st.cai = v('a-cai').toUpperCase(); st.rangoDesde = v('a-desde'); st.rangoHasta = v('a-hasta'); st.fechaLimite = v('a-limite');
        if (st.cai.replace(/[^A-Z0-9]/g, '').length < 20) return 'Revisa el CAI: debe copiarse completo, con sus guiones.';
        var re = /^\d{3}-\d{3}-\d{2}-\d{8}$/;
        if (!re.test(st.rangoDesde) || !re.test(st.rangoHasta)) return 'El rango debe tener el formato 000-000-00-00000000.';
        if (st.rangoDesde.slice(0, 11) !== st.rangoHasta.slice(0, 11)) return 'El inicio y el final del rango deben tener el mismo establecimiento, punto de emisión y tipo.';
        if (Number(st.rangoHasta.slice(11)) < Number(st.rangoDesde.slice(11))) return 'El final del rango no puede ser menor que el inicio.';
        if (!st.fechaLimite) return 'Escribe la fecha límite de emisión.';
        var hoy = new Date(); hoy.setHours(0, 0, 0, 0);
        if (new Date(st.fechaLimite + 'T00:00:00') < hoy) return 'La fecha límite de emisión ya pasó. Revisa la autorización del SAR.';
      }
      return '';
    }
    function cerrar() { capa.classList.add('fuera'); setTimeout(function () { capa.remove(); }, 160); }
    function guardar(btn) {
      btn.disabled = true; btn.textContent = 'Guardando…';
      var emp = data.empresa = data.empresa || {};
      ['nombre', 'nombreComercial', 'rtn', 'direccion', 'tel', 'email', 'logo'].forEach(function (k) { emp[k] = st[k]; });
      emp.modoFacturacion = st.modo;
      if (st.modo === 'sar') ['cai', 'rangoDesde', 'rangoHasta', 'fechaLimite'].forEach(function (k) { emp[k] = st[k]; });
      emp.asistenteHecho = true;
      saveData();
      enviarEmpresa().then(function (r) {
        if (!r.ok) { btn.disabled = false; btn.textContent = 'Guardar y empezar'; pintar(r.error || 'No se pudo guardar.'); return; }
        cerrar();
        if (typeof window.cargarCamposEmpresa === 'function') { try { window.cargarCamposEmpresa(); } catch (x) {} }
        if (typeof window.renderLogoPreview === 'function') { try { window.renderLogoPreview(emp.logo || ''); } catch (x) {} }
        if (typeof window.renderDashboard === 'function') { try { window.renderDashboard(); } catch (x) {} }
        aviso('✅ Empresa configurada. Ya puedes ' + (st.modo === 'sar' ? 'facturar.' : 'emitir recibos.'));
      }).catch(function (x) { btn.disabled = false; btn.textContent = 'Guardar y empezar'; pintar('Sin conexión: ' + x.message); });
    }
    caja.addEventListener('click', function (ev) {
      var m = ev.target.closest('[data-modo]');
      if (m) { st.modo = m.dataset.modo; pintar(); return; }
      if (ev.target.id === 'a-logo-btn') { caja.querySelector('#a-logo').click(); return; }
      if (ev.target.id === 'a-logo-quitar') { st.logo = ''; pintar(); return; }
      var b = ev.target.closest('[data-a]'); if (!b) return;
      if (b.dataset.a === 'luego') { try { sessionStorage.setItem('sf.asistenteLuego', '1'); } catch (x) {} cerrar(); aviso('Puedes completar los datos cuando quieras en Mi Empresa.'); return; }
      if (b.dataset.a === 'atras') { leer(); i = Math.max(0, i - 1); pintar(); return; }
      var e2 = leer(); if (e2) { pintar(e2); return; }
      if (i === pasos().length - 1) { guardar(b); return; }
      i++; pintar();
    });
    caja.addEventListener('change', function (ev) {
      if (ev.target.id !== 'a-logo' || !ev.target.files[0]) return;
      reducirImagen(ev.target.files[0]).then(function (url) { st.logo = url; pintar(); }).catch(function (x) { pintar(x.message); });
    });
    caja.addEventListener('input', function () { var er = caja.querySelector('.sfd-err'); if (er) er.textContent = ''; });
    caja.addEventListener('keydown', function (ev) { if (ev.key === 'Enter' && ev.target.tagName === 'INPUT') { ev.preventDefault(); var b = caja.querySelector('[data-a="sig"]'); if (b) b.click(); } });
    pintar();
  }
  SF.abrirAsistente = abrirAsistente;

  function marcarSolicitudes(n) {
    SF.solicitudesClave = n;
    var it = document.querySelector('.nav-item[onclick*="usuarios"]');
    if (!it) return;
    var b = it.querySelector('.sf-nbadge');
    if (!n) { if (b) b.remove(); }
    else {
      if (!b) { b = document.createElement('span'); b.className = 'sf-nbadge'; it.appendChild(b); }
      b.textContent = n; b.title = 'Solicitudes de contraseña';
    }
    if (window.pintarModulos) window.pintarModulos();
  }

  /* ======================================================================
     6. PERMISOS
     ====================================================================== */

  SF.puede = function (permiso) {
    var lista = SF.permisos || [];
    for (var i = 0; i < lista.length; i++) {
      var p = lista[i];
      if (p === '*' || p === permiso) return true;
      if (p.slice(-2) === '.*' && permiso.indexOf(p.slice(0, -1)) === 0) return true;
    }
    return false;
  };

  SF.negado = function (permiso) {
    aviso('🔒 Tu rol (' + (SF.sesion ? SF.sesion.rolLabel : '—') +
          ') no tiene autorización para esta acción.', 'error');
    log('permiso denegado:', permiso);
  };

  /** Acción del núcleo → permiso requerido */
  var ACCIONES = {
    initFacturaModal:      'factura.crear',
    guardarFactura:        'factura.crear',
    anularFactura:         'factura.anular',
    eliminarFacturaPIN:    'factura.eliminar',
    pagarFactura:          'factura.cobrar',
    toggleTerceraEdad:     'factura.tercera_edad',

    guardarProducto:       'producto.editar',
    editarProducto:        'producto.editar',
    eliminarProducto:      'producto.eliminar',
    abrirModalCompra:      'compra.crear',
    nuevoProductoEnCompra: 'producto.crear',
    guardarCompra:         'compra.crear',

    abrirNuevoCliente:     'cliente.crear',
    guardarCliente:        'cliente.crear',
    editarCliente:         'cliente.editar',
    eliminarCliente:       'cliente.eliminar',

    abrirAbono:            'cpc.abonar',
    guardarAbono:          'cpc.abonar',

    abrirAperturaTurno:    'arqueo.abrir',
    confirmarAperturaTurno:'arqueo.abrir',
    cerrarArqueo:          'arqueo.cerrar',
    guardarMovimiento:     'arqueo.movimiento',
    resetConteo:           'arqueo.movimiento',

    guardarEmpresa:        'empresa.editar',
    cambiarPasswordAdmin:  'empresa.editar',
    cambiarPIN:            'empresa.editar',
    handleLogoUpload:      'empresa.editar',
    eliminarLogo:          'empresa.editar',

    guardarCajero:         'usuario.editar',
    eliminarCajero:        'usuario.eliminar',
    editarCajero:          'usuario.editar',
    toggleCajeroActivo:    'usuario.editar',

    exportarBackup:        'datos.backup',
    restaurarBackup:       'datos.restaurar',
    restaurarAutoBackup:   'datos.restaurar',
    borrarTodoConPin:      'datos.borrar',

    exportarExcelFacturas: 'reporte.exportar',
    exportarExcelFacturas_Reporte: 'reporte.exportar',
    exportarExcelMovimientos: 'reporte.exportar',
    exportarExcelHistorialArqueo: 'reporte.exportar',
    imprimirReportes:      'reporte.financiero',
    imprimirReporteDia:    'reporte.dia',
    imprimirReporteTurnos: 'reporte.exportar',
    abrirCotizacion:       'factura.crear',
    convertirCotizacion:   'factura.crear',
    anularCotizacion:      'factura.crear',
    abrirAjusteInventario: 'producto.editar',
    guardarAjusteInventario: 'producto.editar',
    abrirNotaCredito:      'factura.anular',
    abrirVentaPlazos:      'cpc.abonar',
    guardarContrato:       'cpc.abonar',
    abrirCobroCuota:       'cpc.abonar',
    guardarCobroCuota:     'cpc.abonar',
    abrirEstadoCuenta:     'ver.cpc',
    abrirProveedor:        'compra.crear',
    guardarProveedor:      'compra.crear',
    abrirOrdenCompra:      'compra.crear',
    guardarOrdenCompra:    'compra.crear',
    anularOrdenCompra:     'factura.anular',
    abrirRecepcion:        'compra.crear',
    guardarRecepcion:      'compra.crear',
    cerrarOrdenCompra:     'compra.crear',
    abrirRetencion:        'compra.crear',
    guardarRetencionDoc:   'compra.crear',
    anularRetencion:       'factura.anular',
    abrirPagoProveedor:    'compra.crear',
    abrirEtiquetas:        'ver.inventario',
    abrirApartado:         'factura.crear',
    guardarApartado:       'factura.crear',
    abrirAbonoApartado:    'factura.crear',
    guardarAbonoApartado:  'factura.crear',
    facturarApartado:      'factura.crear',
    cancelarApartado:      'factura.anular',
    ampliarApartado:       'factura.anular',
    guardarPagoProveedor:  'compra.crear',
    anularPagoProveedor:   'factura.anular',
    abrirGasto:            'gasto.crear',
    guardarGasto:          'gasto.crear',
    adjuntarReciboGasto:   'gasto.crear',
    anularGasto:           'gasto.anular',
    cambiarFondoCajaChica: 'empresa.editar',
    abrirCuentaContable:   'conta.config',
    guardarCuentaContable: 'conta.config',
    eliminarCuentaContable:'conta.config',
    cargarPlantillaCatalogo:'conta.config',
    abrirImportarCatalogo: 'conta.config',
    confirmarImportarCatalogo:'conta.config',
    guardarMascaraCatalogo:'conta.config',
    guardarEnlaces:        'conta.config',
    ceSugerencias:         'conta.config',
    ceSubcuentasBanco:     'conta.config',
    abrirPartida:          'conta.partidas',
    guardarPartida:        'conta.partidas',
    anularPartida:         'conta.partidas',
    contabilizarPendientes:'conta.partidas',
    abrirCuentaBanco:      'banco.config',
    guardarCuentaBanco:    'banco.config',
    guardarCategoriasBanco:'banco.config',
    abrirMovBanco:         'banco.mover',
    guardarMovBanco:       'banco.mover',
    anularMovBanco:        'banco.mover',
    abrirAcreditar:        'banco.mover',
    guardarAcreditar:      'banco.mover',
    guardarConciliacion:   'banco.conciliar',
    anularConciliacion:    'banco.conciliar',
    anularContrato:        'factura.anular',
    guardarNotaCredito:    'factura.anular',
    anularNotaCredito:     'factura.anular'
  };

  /** Sección del menú → permiso de lectura */
  var SECCIONES = {
    dashboard: 'ver.dashboard',
    facturas:  'ver.facturas',
    cotizaciones: 'ver.facturas',
    notascredito: 'ver.facturas',
    guias: 'ver.facturas',
    plazos: 'ver.cpc',
    ordenes: 'ver.compras',
    proveedores: 'ver.compras',
    retenciones: 'ver.compras',
    cxp: 'ver.compras',
    gastos: 'ver.gastos',
    apartados: 'ver.facturas',
    bancos: 'ver.bancos',
    contabilidad: 'ver.contabilidad',
    inventario:'ver.inventario',
    clientes:  'ver.clientes',
    cpc:       'ver.cpc',
    arqueo:    'ver.arqueo',
    reportes:  'ver.reportes',
    empresa:   'ver.empresa',
    backup:    'datos.backup',
    usuarios:  'ver.usuarios',
    bitacora:  'ver.bitacora'
  };

  function envolverFunciones() {
    Object.keys(ACCIONES).forEach(function (nombre) {
      var orig = window[nombre];
      if (typeof orig !== 'function') return;
      var permiso = ACCIONES[nombre];
      window[nombre] = function () {
        if (!SF.puede(permiso)) { SF.negado(permiso); return; }
        return orig.apply(this, arguments);
      };
      window[nombre].__sf_orig = orig;
    });

    // ---- Sustituciones específicas ----

    // El panel de "Mi Empresa" ya no usa contraseña local: manda el rol.
    window.mostrarLockScreen = function () {
      var lock = document.getElementById('admin-lock-screen');
      var panel = document.getElementById('admin-panel');
      if (!lock || !panel) return;
      if (SF.puede('ver.empresa')) {
        lock.style.display = 'none';
        panel.style.display = 'block';
        if (typeof window.cargarCamposEmpresa === 'function') window.cargarCamposEmpresa();
      } else {
        lock.style.display = 'block';
        panel.style.display = 'none';
      }
    };

    // El correlativo lo entrega el servidor
    var nextCorrOrig = window.nextCorrelativo;
    window.nextCorrelativo = function () {
      if (SF.correlativo && SF.correlativo.correlativo) return SF.correlativo.correlativo;
      return nextCorrOrig ? nextCorrOrig() : '';
    };

    // Reservar correlativo al abrir el modal de factura
    var abrirFactura = window.initFacturaModal;
    if (typeof abrirFactura === 'function') {
      window.initFacturaModal = function () {
        var r = abrirFactura.apply(this, arguments);
        // Un número de recibo guardado no sirve para una factura del SAR, ni al revés
        if (SF.correlativo && (SF.correlativo.tipo === 'recibo') !== modoInternoActual()) soltarCorrelativo();
        if (!window.modoCot) SF.reservarCorrelativo();     // la cotización no usa correlativo fiscal
        return r;
      };
    }

    // Guardar la factura con el número que entregó el servidor. Al guardar, la ventana se cierra sola:
    // ese cierre NO debe liberar el número (el servidor lo marca como usado cuando recibe la factura).
    var guardandoFactura = false, esperandoNumero = false;
    var guardar = window.guardarFactura;
    if (typeof guardar === 'function') {
      window.guardarFactura = function () {
        if (!SF.correlativo) {                          // aún no llega el número: se espera y se guarda solo
          if (esperandoNumero) return;
          var btn = document.getElementById('f-guardar');
          esperandoNumero = true;
          if (btn) { btn.disabled = true; btn.textContent = 'Tomando número…'; }
          SF.reservarCorrelativo().then(function (c) {
            esperandoNumero = false;
            if (btn) { btn.disabled = false; btn.textContent = 'Guardar factura'; }
            if (typeof window.pintarCreditoFactura === 'function') window.pintarCreditoFactura();   // vuelve a bloquearlo si pasa el límite
            if (c && facturaAbierta()) window.guardarDocModal();
          });
          return;
        }
        var antes = (window.data && data.facturas) ? data.facturas.length : 0, r;
        siguientesIds();
        guardandoFactura = true;
        try { r = guardar.apply(this, arguments); } finally { guardandoFactura = false; }
        if (((window.data && data.facturas) ? data.facturas.length : 0) > antes) {
          SF.correlativo = null;
          setTimeout(function () { SF.sync.enviarYa(); }, 0);   // junto con la cotización o el apartado que se facturó
        }
        return r;
      };
    }

    // Liberar el correlativo si se cierra el modal sin facturar
    var cerrar = window.closeModal;
    if (typeof cerrar === 'function') {
      window.closeModal = function (id) {
        // El recibo interno se conserva para el siguiente: así no quedan saltos en su numeración
        if (id === 'modal-factura' && !guardandoFactura && SF.correlativo && SF.correlativo.tipo !== 'recibo') soltarCorrelativo();
        return cerrar.apply(this, arguments);
      };
    }

    // Borrado total: lo hace el servidor
    window.borrarTodoConPin = function () {
      if (!SF.puede('datos.borrar')) { SF.negado('datos.borrar'); return; }
      SFD.pedir('Se eliminarán TODOS los datos de la empresa en el servidor: facturas, clientes, productos y arqueos. Para confirmar escribe exactamente BORRAR TODO.',
        { titulo: 'Borrar todos los datos', placeholder: 'BORRAR TODO', si: 'Borrar todo', icono: 'peligro' }).then(function (c) {
      if (c === null) return;
      return SF.api('purgar', { confirmacion: c }).then(function (r) {
        if (!r.ok) { aviso(r.error || 'No se pudo borrar.', 'error'); return; }
        aviso('Datos eliminados. Se recargará el sistema.', 'error');
        setTimeout(function () { location.reload(); }, 1500);
      });
      });
    };

    // Respaldo: se descarga desde el servidor
    window.exportarBackup = function () {
      if (!SF.puede('datos.backup')) { SF.negado('datos.backup'); return; }
      SF.api('respaldo', {}).then(function (r) {
        if (!r.ok) { aviso(r.error || 'No se pudo generar el respaldo.', 'error'); return; }
        var blob = new Blob([JSON.stringify(r.respaldo, null, 2)], { type: 'application/json' });
        var a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = 'SarFactVM_Respaldo_' + new Date().toISOString().slice(0, 19).replace(/[:]/g, '-') + '.json';
        a.click();
        aviso('Respaldo descargado desde el servidor.');
      });
    };

    // Guardar empresa → también actualiza parámetros fiscales en el servidor
    var guardarEmp = window.guardarEmpresa;
    if (typeof guardarEmp === 'function') {
      window.guardarEmpresa = function () {
        var r = guardarEmp.apply(this, arguments);
        enviarEmpresa().catch(function () {});
        return r;
      };
    }

    // El logo se reduce antes de guardarlo (el servidor acepta hasta ~300 KB)
    window.handleLogoUpload = function (ev) {
      var f = ev.target.files && ev.target.files[0];
      ev.target.value = '';
      if (!f) return;
      reducirImagen(f).then(function (url) {
        data.empresa.logo = url; saveData();
        if (typeof window.renderLogoPreview === 'function') window.renderLogoPreview(url);
        aviso('✅ Logo guardado');
      }).catch(function (e) { aviso('⚠ ' + e.message, 'error'); });
    };

    // Apertura de turno: la identidad ya está verificada por el acceso,
    // así que el PIN del cajero deja de pedirse.
    var abrirTurno = window.abrirAperturaTurno;
    if (typeof abrirTurno === 'function') {
      window.abrirAperturaTurno = function () {
        var r = abrirTurno.apply(this, arguments);
        var sel = document.getElementById('apertura-cajero-sel');
        if (sel && sel.options.length > 1) sel.value = sel.options[1].value;
        var pin = document.getElementById('apertura-pin');
        if (pin) {
          var grupo = pin.closest ? pin.closest('.form-group') : pin.parentElement;
          if (grupo) grupo.classList.add('sf-oculto');
          pin.value = '';
        }
        setTimeout(function () {
          var fondo = document.getElementById('apertura-fondo');
          if (fondo) fondo.focus();
        }, 220);
        return r;
      };
    }

    var confirmarTurno = window.confirmarAperturaTurno;
    if (typeof confirmarTurno === 'function') {
      window.confirmarAperturaTurno = function () {
        var sel = document.getElementById('apertura-cajero-sel');
        if (sel && !sel.value && sel.options.length > 1) sel.value = sel.options[1].value;
        var cajero = ((window.data && data.cajeros) || [])
          .filter(function (c) { return c.id === parseInt(sel ? sel.value : 0); })[0];
        var pin = document.getElementById('apertura-pin');
        if (pin && cajero) pin.value = cajero.pin || '';
        return confirmarTurno.apply(this, arguments);
      };
    }

    // Corregir el id del arqueo cerrado para que no choque entre cajas
    var cerrarA = window.cerrarArqueo;
    if (typeof cerrarA === 'function') {
      window.cerrarArqueo = function () {
        var antes = (window.data && data.historialArqueos) ? data.historialArqueos.length : 0;
        var r = cerrarA.apply(this, arguments);
        var lista = (window.data && data.historialArqueos) ? data.historialArqueos : [];
        if (lista.length > antes) {
          lista[lista.length - 1].id = SF.nuevoId('historialArqueos');
          SF.sync.enviarYa();
        }
        return r;
      };
    }

    // No abrir el turno automáticamente a quien no puede facturar
    if (!SF.puede('arqueo.abrir')) {
      window.abrirAperturaTurno = function () {};
    }

    // Panel de datos: ahora describe el estado del servidor
    window.renderBackupSection = function () {
      var info = document.getElementById('storage-info-text');
      if (info) {
        info.textContent = 'Servidor conectado · revisión ' + SF.rev + ' · ' +
          data.facturas.length + ' facturas · ' + data.clientes.length + ' clientes · ' +
          data.productos.length + ' productos · caja ' + SF.sesion.terminal;
      }
      var caja = document.getElementById('storage-info-box');
      if (caja) {
        var t = caja.querySelector('strong');
        if (t) t.textContent = '☁ Estado del almacenamiento en la nube';
      }
      var tb = document.getElementById('tabla-backups-auto');
      if (tb) {
        tb.innerHTML = '<tr><td colspan="6" style="text-align:center;padding:18px;color:var(--text3,#5a6f96);">' +
          'El historial completo vive en la hoja de cálculo del servidor y nunca se sobrescribe. ' +
          'Usa <strong>Descargar Backup</strong> para bajar una copia íntegra en JSON.</td></tr>';
      }
      var cab = document.querySelector('#sec-backup .table-title');
      if (cab) cab.textContent = '☁ Historial del servidor';
    };

    // Restaurar acepta el respaldo generado por el servidor
    window.restaurarBackup = function (evento) {
      if (!SF.puede('datos.restaurar')) { SF.negado('datos.restaurar'); return; }
      var archivo = evento.target.files[0];
      if (!archivo) return;
      var lector = new FileReader();
      lector.onload = function (e) {
        var j;
        try { j = JSON.parse(e.target.result); }
        catch (err) { aviso('El archivo no es un respaldo válido.', 'error'); return; }
        SFD.confirmar('Se enviarán al servidor los registros del respaldo. Los documentos con el mismo número se sobrescribirán.',
          { titulo: '¿Restaurar este respaldo?', si: 'Restaurar' }).then(function (si) {
        if (!si) return;
        ['productos', 'clientes', 'facturas', 'compras', 'cuentasPorCobrar', 'historialArqueos']
          .forEach(function (col) { if (Array.isArray(j[col])) data[col] = j[col]; });
        if (j.empresa) data.empresa = j.empresa;
        saveData();
        SF.sync.enviarYa().then(function () {
          aviso('Respaldo restaurado en el servidor.');
          SF.refrescarVista();
        });
        });
      };
      lector.readAsText(archivo);
      evento.target.value = '';
    };
  }

  function aplicarPermisosUI() {
    // Menú lateral
    $$('.nav-item').forEach(function (item) {
      var m = (item.getAttribute('onclick') || '').match(/showSection\('([^']+)'/);
      if (!m) return;
      var perm = SECCIONES[m[1]];
      if (perm && !SF.puede(perm)) item.classList.add('sf-oculto');
    });
    if (window.pintarModulos) window.pintarModulos();

    if (SF.sesion && SF.sesion.rol === 'auditor') {
      var badge = document.createElement('div');
      badge.className = 'sf-solo-lectura';
      badge.textContent = '🔍 Modo auditoría — solo lectura';
      var pie = $('.sidebar-footer');
      if (pie) pie.insertBefore(badge, pie.firstChild);
    }
    escanearAcciones();
  }

  /** Botones que abren un modal directamente → permiso equivalente */
  var MODALES = {
    'modal-factura':    'factura.crear',
    'modal-producto':   'producto.crear',
    'modal-movimiento': 'arqueo.movimiento',
    'modal-compra':     'compra.crear',
    'modal-cajero':     'usuario.editar'
  };

  /** Oculta cualquier botón cuyo onclick invoque una acción no autorizada. */
  function escanearAcciones() {
    $$('[onclick],[onchange]').forEach(function (el) {
      var code = (el.getAttribute('onclick') || '') + ';' + (el.getAttribute('onchange') || '');
      for (var modal in MODALES) {
        if (code.indexOf("openModal('" + modal + "')") >= 0 && !SF.puede(MODALES[modal])) {
          el.classList.add('sf-oculto');
          return;
        }
      }
      for (var nombre in ACCIONES) {
        if (code.indexOf(nombre + '(') >= 0 && !SF.puede(ACCIONES[nombre])) {
          el.classList.add('sf-oculto');
          return;
        }
      }
    });
  }

  var pendienteEscaneo = null;
  function observarDOM() {
    var obs = new MutationObserver(function () {
      if (pendienteEscaneo) clearTimeout(pendienteEscaneo);
      pendienteEscaneo = setTimeout(escanearAcciones, 120);
    });
    obs.observe(document.body, { childList: true, subtree: true });
  }

  /* ======================================================================
     7. BARRA DE USUARIO
     ====================================================================== */

  function construirBarraUsuario() {
    var pie = $('.sidebar-footer');
    if (!pie) return;

    var iniciales = (SF.sesion.nombre || SF.sesion.usuario).split(/\s+/)
      .map(function (p) { return p.charAt(0); }).join('').slice(0, 2).toUpperCase();

    var caja = document.createElement('div');
    caja.className = 'sf-usuario';
    caja.innerHTML =
      '<div class="sf-usuario-fila">' +
        '<div class="sf-avatar" style="background:' + SF.sesion.rolColor + '">' + esc(iniciales) + '</div>' +
        '<div style="min-width:0;flex:1">' +
          '<div class="sf-usuario-nom">' + esc(SF.sesion.nombre) + '</div>' +
          '<div class="sf-usuario-rol" style="color:' + SF.sesion.rolColor + '">' +
            esc(SF.sesion.rolLabel) + ' · Caja ' + esc(SF.sesion.terminal) + '</div>' +
          (SF.sesion.empresaNombre ? '<div class="sf-usuario-emp" title="' + esc(SF.sesion.empresa || '') + '">' +
            esc(SF.sesion.empresaNombre) + '</div>' : '') +
        '</div>' +
      '</div>' +
      '<div class="sf-usuario-acc">' +
        '<button class="sf-mini" id="sf-btn-clave">Clave</button>' +
        '<button class="sf-mini" id="sf-btn-salir">Salir</button>' +
      '</div>';

    var conexion = document.createElement('div');
    conexion.className = 'sf-conexion ok';
    conexion.id = 'sf-conexion';
    conexion.innerHTML = '<span class="sf-punto"></span><span id="sf-conexion-txt">En línea</span>';

    pie.insertBefore(conexion, pie.firstChild);
    pie.insertBefore(caja, pie.firstChild);

    $('#sf-btn-salir').addEventListener('click', function () {
      SFD.confirmar('Los cambios pendientes se enviarán antes de salir.', { titulo: '¿Cerrar sesión?', si: 'Cerrar sesión' }).then(function (si) {
        if (!si) return;
        SF.sync.enviarYa().then(function () {
          return SF.api('logout', {});
        }).catch(function () {}).then(function () {
          try { sessionStorage.removeItem('sf.token'); } catch (e) {}
          location.reload();
        });
      });
    });

    $('#sf-btn-clave').addEventListener('click', modalCambiarClave);
  }

  var offlineDesde = 0;
  function bandaSinConexion(mostrar) {
    var b = document.getElementById('sf-banda-offline');
    if (!mostrar) { if (b) b.remove(); return; }
    if (b) return;
    b = document.createElement('div');
    b.id = 'sf-banda-offline';
    b.setAttribute('role', 'status');
    b.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:9999;background:#b45309;color:#fff;font:600 13px/1.4 Inter,system-ui,sans-serif;padding:8px 16px;text-align:center;box-shadow:0 2px 8px rgba(0,0,0,.3)';
    b.textContent = '⚠ Sin conexión. Lo que registres queda guardado en este equipo y se envía al volver el internet. Para emitir facturas nuevas se necesita conexión.';
    document.body.appendChild(b);
  }
  SF.estadoConexion = function (estado, texto) {
    if (estado === 'offline') {
      if (!offlineDesde) offlineDesde = Date.now();
      setTimeout(function () { if (offlineDesde && Date.now() - offlineDesde >= 4000) bandaSinConexion(true); }, 4500);
    } else if (estado === 'ok') { offlineDesde = 0; bandaSinConexion(false); }
    var el = document.getElementById('sf-conexion');
    if (!el) return;
    el.className = 'sf-conexion ' + estado;
    var t = document.getElementById('sf-conexion-txt');
    if (t) t.textContent = texto || (estado === 'ok' ? 'En línea' :
                                     estado === 'sync' ? 'Sincronizando…' : 'Sin conexión');
  };

  SF.cambiarClave = function () { modalCambiarClave(); };

  function modalCambiarClave() {
    SFD.formulario({
      titulo: 'Cambiar mi contraseña', icono: 'clave', si: 'Guardar contraseña',
      campos: [{ id: 'actual', label: 'Contraseña actual', tipo: 'password' },
               { id: 'nueva', label: 'Contraseña nueva (mínimo 6 caracteres)', tipo: 'password' },
               { id: 'conf', label: 'Repite la contraseña nueva', tipo: 'password' }],
      validar: function (r) {
        if (r.nueva.length < 6) return 'La contraseña nueva debe tener al menos 6 caracteres.';
        if (r.nueva !== r.conf) return 'Las contraseñas nuevas no coinciden.';
        return '';
      }
    }).then(function (r) {
      if (!r) return;
      SF.api('cambiarPassword', { actual: r.actual, nueva: r.nueva }).then(function (x) {
        aviso(x.ok ? 'Contraseña actualizada.' : (x.error || 'No se pudo cambiar.'), x.ok ? 'success' : 'error');
      });
    });
  }

  /* ======================================================================
     8. MOTOR DE SINCRONIZACIÓN
     ====================================================================== */

  var COLECCIONES = {
    productos:        ['id','codigo','barras','nombre','categoria','costo','precio','precioMayor','preciosLista','isv','stock','stockMin','unidad','desc'],
    clientes:         ['id','nombre','rtn','tipo','exento','email','tel','ciudad','depto','dir','tipoPrecio','limiteCredito'],
    facturas:         ['id','numero','fecha','clienteId','estado','metodoPago','refPago','montoPagado',
                       'vencimiento','clienteExentoSnap','terceraEdad','subtotal','isv','total',
                       'usuario','terminal','items','pagos','obs','anuladaPor','anuladaEl','motivoAnulacion',
                       'clienteNombre','clienteRtn','tipoDoc','exoOrden','exoConstancia','exoSag','saldoFavor','saldoFavorDestino','autCredito','creditoAutorizadoPor'],
    compras:          ['id','fecha','prodId','prodCodigo','prodNombre','qty','costo','total',
                       'proveedor','ref','obs','pago','usuario',
                       'proveedorId','proveedorRtn','items','vence','cuentaId','movId','movNumero','seq','numero'],
    cuentasPorCobrar: ['id','facturaId','numero','clienteId','clienteNombre','clienteRtn','fechaEmision','fechaVencimiento',
                       'totalOriginal','saldo','abonos','contratoId','contratoNumero'],
    historialArqueos: ['id','turno','fecha','apertura','cierre','cajero','usuario','terminal','fondoInicial',
                       'totalIngresos','totalEgresos','totalEfectivo','totalNoEfectivo','totalFisico',
                       'esperado','diferencia','estado','detalle'],
    cotizaciones:     ['id','numero','seq','fecha','validaHasta','clienteId','clienteNombre','clienteRtn','items','terceraEdad','exonerada',
                       'obs','estado','facturaId','facturaNumero','total','usuario','anuladaPor','anuladaEl'],
    ajustesInventario: ['id','fecha','ts','prodId','prodCodigo','prodNombre','tipo','qty','motivo','stockAntes','stockDespues','obs','usuario'],
    notasCredito:     ['id','numero','fecha','facturaId','facturaNumero','facturaFecha','clienteId','clienteNombre','clienteRtn','motivo','obs',
                       'items','devuelveInventario','reintegro','subtotal','isv15','isv18','exento','total','estado','cai','rangoDesde','rangoHasta',
                       'fechaLimite','usuario','anuladaPor','anuladaEl'],
    guiasRemision:    ['id','numero','fecha','fechaTraslado','motivo','facturaId','facturaNumero','destinatarioNombre','destinatarioRtn','partida','llegada',
                       'transportistaNombre','transportistaRtn','vehiculoMarca','vehiculoPlaca','conductorNombre','conductorLicencia','items','obs','estado',
                       'cai','rangoDesde','rangoHasta','fechaLimite','usuario','anuladaPor','anuladaEl','motivoAnulacion'],
    contratos:        ['id','numero','seq','fecha','facturaId','facturaNumero','facturaFecha','clienteId','clienteNombre','clienteRtn','clienteTel',
                       'clienteDir','items','precioContado','prima','primaMetodo','financiado','tasaMensual','metodo','frecuencia','nCuotas',
                       'primeraCuota','moraPct','diasGracia','cuotas','totalInteres','totalPagar','cuota','pagos','fiador','obs','estado','usuario',
                       'anuladoPor','anuladoEl'],
    proveedores:      ['id','nombre','rtn','contacto','tel','email','dir','obs','diasCredito','retencionId','activo'],
    ordenesCompra:    ['id','numero','seq','fecha','proveedorId','proveedorNombre','proveedorRtn','fechaEntrega','condicion','obs','items',
                       'subtotal','isv','total','estado','recepciones','usuario','anuladaPor','anuladaEl','cerradaPor','cerradaEl'],
    retenciones:      ['id','numero','fecha','proveedorId','proveedorNombre','proveedorRtn','lineas','total','cai','rangoDesde','rangoHasta','fechaLimite',
                       'estado','usuario','anuladaPor','anuladaEl'],
    pagosProveedor:   ['id','numero','seq','fecha','hora','proveedorId','proveedorNombre','proveedorRtn','monto','metodo','ref','obs','origen','aplicaciones',
                       'estado','usuario','anuladoPor','anuladoEl','cuentaId','movId','movNumero'],
    apartados:        ['id','numero','seq','fecha','clienteId','clienteNombre','clienteTel','clienteRtn','items','subtotal','isv','total','fechaLimite','plazos',
                       'abonos','obs','estado','facturaId','facturaNumero','devolucion','motivoCancelacion','canceladoPor','canceladoEl','usuario'],
    cuentasBanco:     ['id','banco','alias','tipo','numero','moneda','saldoInicial','fechaInicial','chequeInicial','sobregiro','comisionTarjeta','metodos','activa','obs'],
    movBancos:        ['id','numero','seq','cuentaId','cuentaDestinoId','fecha','tipo','monto','beneficiario','concepto','categoria','categoriaNombre','ref','chequeNumero',
                       'cobros','bruto','comision','origen','origenId','origenNumero','estado','usuario','anuladoPor','anuladoEl','motivoAnulacion'],
    conciliaciones:   ['id','numero','seq','cuentaId','fechaCorte','saldoBanco','saldoLibros','movs','circulacion','transito','ajustado','diferencia','obs','estado',
                       'usuario','anuladaPor','anuladaEl'],
    cuentasContables: ['id','codigo','nombre','tipo','naturaleza','nivel','padre','movimiento','activa','descripcion','usuario'],
    partidas:         ['id','numero','seq','fecha','periodo','tipo','claves','origen','origenNumero','concepto','lineas','totalDebe','totalHaber','estado','usuario',
                       'anuladaPor','anuladaEl','motivoAnulacion'],
    gastos:           ['id','numero','seq','tipo','fecha','hora','concepto','categoria','categoriaNombre','monto','origen','metodo','ref','cuentaId','movId','movNumero',
                       'conFactura','proveedorNombre','proveedorRtn','factura','cai','exento','grav15','grav18','isv15','isv18','creditoFiscal','recibo','obs',
                       'estado','usuario','anuladoPor','anuladoEl','motivoAnulacion']
  };

  function proyectar(col, doc) {
    var campos = COLECCIONES[col], out = {};
    campos.forEach(function (c) { out[c] = doc[c] === undefined ? '' : doc[c]; });

    if (col === 'facturas') {
      var sub = (doc.items || []).reduce(function (s, it) { return s + it.qty * it.precio; }, 0);
      var isv = (doc.items || []).reduce(function (s, it) { return s + it.qty * it.precio * (it.isv / 100); }, 0);
      out.subtotal = Math.round(sub * 100) / 100;
      out.isv = Math.round(isv * 100) / 100;
      out.total = Math.round((sub + isv) * 100) / 100;
      out.usuario = doc.usuario || (SF.sesion ? SF.sesion.usuario : '');
      out.terminal = doc.terminal || (SF.sesion ? SF.sesion.terminal : '');
    }
    if (col === 'historialArqueos') {
      var copia = Object.assign({}, doc);
      delete copia.detalle;
      out.detalle = copia;
      out.usuario = doc.usuario || (SF.sesion ? SF.sesion.usuario : '');
      out.terminal = doc.terminal || (SF.sesion ? SF.sesion.terminal : '');
    }
    return out;
  }

  function firma(col, doc) { return JSON.stringify(proyectar(col, doc)); }

  var linea = {};      // firma conocida por el servidor: {coleccion: {id: firma}}

  /* Cambios pendientes guardados en este equipo: si se cae el internet y se cierra el navegador,
     lo nuevo (facturas, clientes, abonos…) no se pierde y se envía al volver a entrar. */
  function clavePendientes() { return 'sf.pend.' + (SF.sesion ? SF.sesion.empresa + '.' + SF.sesion.usuario : ''); }
  function guardarPendientes(ops) {
    try {
      var utiles = (ops || []).filter(function (o) {
        return o.op === 'upsert' && (!linea[o.col] || !linea[o.col][o.doc.id] || (o.col === 'productos' && o.doc.stockBase !== undefined));
      });
      if (utiles.length) localStorage.setItem(clavePendientes(), JSON.stringify({ el: new Date().toISOString(), ops: utiles }));
      else localStorage.removeItem(clavePendientes());
    } catch (e) {}
  }
  function limpiarPendientes() { try { localStorage.removeItem(clavePendientes()); } catch (e) {} }
  var sucio = false;
  var enviando = false;
  var temporizador = null;
  var pollTimer = null;
  var enCurso = Promise.resolve(), siguiente = null;
  var porConfirmar = null;     // envío que se cortó sin respuesta: pudo haberse guardado
  var porReemitir = [];        // facturas cuyo número o registro tomó otra caja
  var ultimoError = '';
  var movEnviado = 0;          // primer movimiento de caja que el servidor todavía no conoce

  function copia(x) { return JSON.parse(JSON.stringify(x)); }
  function buscar(col, id) {
    var l = (window.data && data[col]) || [];
    for (var i = 0; i < l.length; i++) if (Number(l[i].id) === Number(id)) return i;
    return -1;
  }
  function movs() { return (window.data && data.arqueoActual && data.arqueoActual.movimientos) || []; }
  function sacar(lista, prueba) { var fuera = []; for (var i = lista.length - 1; i >= 0; i--) if (prueba(lista[i])) fuera.unshift(lista.splice(i, 1)[0]); return fuera; }

  /** Un envío anterior se quedó sin respuesta. Todo entra o nada entra, así que basta ver si algo suyo ya está
   *  en el servidor para no mandarlo otra vez (evita descontar el inventario dos veces). */
  function confirmarAnterior() {
    var p = porConfirmar;
    if (!p) return Promise.resolve();
    return SF.api('cambios', { rev: SF.rev }).then(function (r) {
      if (!r.ok) throw new Error(r.error || '');
      var entro = Object.keys(r.cambios || {}).some(function (col) {
        return r.cambios[col].some(function (f) { return p[col] && p[col][f.id] !== undefined && f._updatedBy === SF.sesion.usuario; });
      });
      if (entro) Object.keys(p).forEach(function (col) { Object.keys(p[col]).forEach(function (id) { linea[col][id] = p[col][id]; }); });
      porConfirmar = null;
      SF.sync.fusionar(r);
    });
  }

  function mandar() {
    var ops = SF.sync.construirOps(), enviadas = {}, turno = !!(window.data && data.arqueoActual);
    var hastaMov = turno ? Number(data.arqueoActual.nextMovId) || 0 : 0;
    ops.forEach(function (o) {
      if (o.op !== 'upsert') return;
      var i = buscar(o.col, o.doc.id);
      (enviadas[o.col] = enviadas[o.col] || {})[o.doc.id] = firma(o.col, data[o.col][i]);
    });
    guardarPendientes(ops);
    sucio = false;                                     // lo que cambie desde aquí vuelve a marcarse
    if (ops.length) porConfirmar = enviadas;
    return SF.api('sync', { ops: ops, rev: SF.rev, atomico: true, arqueoActual: turno ? data.arqueoActual : null }).then(function (r) {
      porConfirmar = null;
      if (!r.ok) {
        sucio = true;
        SF.estadoConexion('offline', r.error ? 'Error al guardar' : 'Sin conexión');
        if (r.error && r.error !== ultimoError) aviso('⚠ ' + r.error, 'error');   // se reintenta solo: no repetir el aviso
        ultimoError = r.error || '';
        return;
      }
      ultimoError = '';
      limpiarPendientes();
      // Confirmar lo aplicado: la línea base es lo que se envió, no lo que se haya tocado mientras tanto
      (r.aplicadas || []).forEach(function (a) {
        if (a.op === 'delete') delete linea[a.col][a.id];
        else if (enviadas[a.col] && enviadas[a.col][a.id] !== undefined) linea[a.col][a.id] = enviadas[a.col][a.id];
      });
      SF.ultimosRechazos = r.rechazadas || [];
      deshacerRechazos(SF.ultimosRechazos);
      movEnviado = hastaMov;
      SF.sync.fusionar(r);
      SF.estadoConexion('ok');
    }, function (e) { sucio = true; throw e; });
  }

  /** Lo que el servidor no aceptó vuelve a como estaba: nada queda en pantalla como si se hubiera guardado. */
  function deshacerRechazos(lista) {
    if (!lista.length) return;
    var avisos = [], facturas = [];
    lista.forEach(function (x) {
      var o = x.op || {}, col = o.col, id = Number(o.id);
      if (!COLECCIONES[col] || !id) { avisos.push(x.motivo); return; }
      var i = buscar(col, id), base = linea[col][id];
      if (base !== undefined) {
        var antes = JSON.parse(base);
        if (col === 'historialArqueos') antes = hidratarArqueo(antes);
        if (i >= 0) Object.assign(data[col][i], antes); else data[col].push(antes);
        if (col === 'facturas') sacar(movs(), function (m) { return Number(m.id) >= movEnviado && m.ref === antes.numero; });
      } else if (i >= 0) {
        var d = data[col].splice(i, 1)[0];
        if (col === 'facturas') {
          var f = { doc: d, motivo: x.motivo, codigo: x.codigo };
          f.movs = sacar(movs(), function (m) { return Number(m.id) >= movEnviado && m.ref === d.numero; });
          f.cpc = sacar(data.cuentasPorCobrar || [], function (c) { return Number(c.facturaId) === id && linea.cuentasPorCobrar[c.id] === undefined; });
          f.origen = [];
          ['cotizaciones', 'apartados'].forEach(function (c) {
            (data[c] || []).forEach(function (z) { if (Number(z.facturaId) === id) f.origen.push({ col: c, id: z.id, estado: z.estado }); });
          });
          facturas.push(f);
          return;
        }
        if (col === 'compras') {
          var ya = false;
          sacar(movs(), function (m) {
            var es = !ya && Number(m.id) >= movEnviado && String(m.concepto || '').indexOf('Compra: ' + d.prodNombre) === 0 && Math.abs(m.monto - d.total) < 0.005;
            if (es) ya = true; return es;
          });
        }
      }
      if (x.codigo !== 'DEPENDE') avisos.push(x.motivo);
    });
    avisos.filter(function (m, i) { return avisos.indexOf(m) === i; }).forEach(function (m) { aviso('⚠ No se guardó: ' + m, 'error'); });
    facturas.forEach(function (f) {
      if ((f.codigo === 'NUMERO' || f.codigo === 'ID') && !f.doc._reemitida) porReemitir.push(f);
      else noEmitida(f, f.motivo);
    });
    sucio = true;                                      // la caja del turno sí cambió
    SF.refrescarVista();
  }

  function noEmitida(f, motivo) {
    if (document.getElementById('modal-ver-factura') && Number(window.__facturaVista) === Number(f.doc.id)) window.closeModal('modal-ver-factura');
    if (f.codigo !== 'NUMERO' && f.doc.numero && f.doc.tipoDoc !== 'recibo') {
      SF.api('liberarCorrelativo', { numero: Number(String(f.doc.numero).slice(-8)), usado: false }).catch(function () {});
    }
    SFD.aviso(motivo + '\n\nNo se descontó inventario ni se registró nada en la caja. No entregues esa factura al cliente.',
      { titulo: 'La factura ' + (f.doc.numero || '') + ' no se emitió', icono: 'peligro' });
  }

  /** El número (o el registro) lo tomó otra caja: la venta se vuelve a guardar completa con uno libre. */
  function reemitir(f) {
    var viejo = f.doc.numero;
    var numero = f.codigo === 'ID' ? Promise.resolve({ ok: true, correlativo: viejo }) : SF.api('reservarCorrelativo', {});
    return numero.then(function (r) {
      if (!r.ok) { noEmitida(f, r.error || f.motivo); return; }
      siguientesIds();
      var d = f.doc, idViejo = d.id;
      d.id = data.nextFacturaId++; d.numero = r.correlativo;
      Object.defineProperty(d, '_reemitida', { value: true, enumerable: false });   // una sola vez
      data.facturas.unshift(d);
      (d.items || []).forEach(function (it) { var i = buscar('productos', it.prodId); if (i >= 0) data.productos[i].stock = Math.round((data.productos[i].stock - it.qty) * 1000) / 1000; });
      f.movs.forEach(function (m) {
        m.id = data.arqueoActual.nextMovId++; m.ref = d.numero; m.concepto = String(m.concepto || '').split(viejo).join(d.numero); movs().push(m);
      });
      f.cpc.forEach(function (c) { c.id = data.nextCPCId++; c.facturaId = d.id; c.numero = d.numero; data.cuentasPorCobrar.push(c); });
      f.origen.forEach(function (o) { var i = buscar(o.col, o.id); if (i >= 0) Object.assign(data[o.col][i], { estado: o.estado, facturaId: d.id, facturaNumero: d.numero }); });
      SF.sync.marcar();
      return SF.sync.enviarYa().then(function () {
        if (linea.facturas[d.id] === undefined) return;   // no entró: ya se avisó
        SF.refrescarVista();
        if (d.numero === viejo) return;
        var ver = document.getElementById('modal-ver-factura');
        if (ver && ver.classList.contains('open') && Number(window.__facturaVista) === Number(idViejo)) window.verFactura(d.id);
        SFD.aviso('Otra caja usó el número ' + viejo + '. Tu factura quedó guardada con el ' + d.numero + '. Si ya habías impreso la anterior, imprímela de nuevo.',
          { titulo: 'La factura cambió de número', icono: 'info' });
      });
    }).catch(function () { noEmitida(f, 'Se perdió la conexión al tomar otro número.'); });
  }

  /** Une lo que llega del servidor con lo que se tocó aquí y aún no se ha enviado, campo por campo. */
  function unir(col, local, doc, base) {
    var mio = proyectar(col, local), igual = function (a, b) { return JSON.stringify(a) === JSON.stringify(b); };
    var pendiente = {};
    COLECCIONES[col].forEach(function (c) {
      if (igual(mio[c], base[c])) { if (doc[c] === undefined) delete local[c]; return; }
      pendiente[c] = col === 'productos' && c === 'stock'
        ? Math.round((Number(doc.stock) + Number(mio.stock) - Number(base.stock)) * 1000) / 1000 : local[c];
    });
    Object.assign(local, doc, pendiente);
  }

  SF.sync = {

    iniciarLinea: function () {
      linea = {};
      movEnviado = (window.data && data.arqueoActual && Number(data.arqueoActual.nextMovId)) || 0;
      Object.keys(COLECCIONES).forEach(function (col) {
        linea[col] = {};
        (window.data && data[col] ? data[col] : []).forEach(function (doc) {
          linea[col][doc.id] = firma(col, doc);
        });
      });
    },

    marcar: function () {
      sucio = true;
      if (temporizador) clearTimeout(temporizador);
      temporizador = setTimeout(function () { temporizador = null; SF.sync.enviarYa(); }, CFG.SYNC_DEBOUNCE_MS || 1200);
    },

    construirOps: function () {
      var ops = [];
      if (SF.soloLectura) return ops;   // el auditor nunca envía escrituras
      Object.keys(COLECCIONES).forEach(function (col) {
        var actual = (window.data && data[col]) ? data[col] : [];
        var vistos = {};
        actual.forEach(function (doc) {
          if (doc.id === undefined || doc.id === null) return;
          vistos[doc.id] = true;
          var f = firma(col, doc);
          if (linea[col][doc.id] !== f) {
            var pd = proyectar(col, doc);
            // Productos: se manda también el stock que conocía el servidor, para que aplique solo la diferencia
            if (col === 'productos' && linea[col][doc.id]) {
              try { var base = JSON.parse(linea[col][doc.id]); pd = Object.assign({}, pd, { stockBase: base.stock }); } catch (e) {}
            }
            ops.push({ col: col, op: 'upsert', doc: pd });
          }
        });
        Object.keys(linea[col]).forEach(function (id) {
          if (!vistos[id]) ops.push({ col: col, op: 'delete', id: Number(id), doc: { id: Number(id) } });
        });
      });
      return ops;
    },

    enviarYa: function () {
      // Si hay un envío en camino, se espera y luego se manda lo nuevo
      if (enviando) {
        if (!siguiente) siguiente = enCurso.then(function () { siguiente = null; return SF.sync.enviarYa(); });
        return siguiente;
      }
      if (!SF.listo) return Promise.resolve();
      if (SF.soloLectura) { sucio = false; return SF.sync.traer(); }
      if (!SF.sync.construirOps().length && !sucio && !(window.data && data.arqueoActual)) return Promise.resolve();

      enviando = true;
      SF.estadoConexion('sync');
      enCurso = confirmarAnterior().then(mandar).catch(function () {
        SF.estadoConexion('offline');
      }).then(function () { enviando = false; });
      return enCurso.then(function () {
        var x = porReemitir; porReemitir = [];
        return x.reduce(function (p, f) { return p.then(function () { return reemitir(f); }); }, Promise.resolve());
      });
    },

    traer: function () {
      if (!SF.listo || enviando) return Promise.resolve();
      if ((sucio && !temporizador) || porConfirmar) return SF.sync.enviarYa();   // quedó algo sin enviar: se reintenta al volver el internet
      return SF.api('cambios', { rev: SF.rev }).then(function (r) {
        if (r.ok) { if (!enviando) SF.sync.fusionar(r); SF.estadoConexion('ok'); }
      }).catch(function () { SF.estadoConexion('offline'); });
    },

    fusionar: function (r) {
      SF.rev = r.rev || SF.rev;
      if (r.correlativoSiguiente) SF.fiscal.siguiente = r.correlativoSiguiente;

      var cambios = r.cambios || {};
      var hubo = false;

      Object.keys(cambios).forEach(function (col) {
        if (!COLECCIONES[col]) return;
        if (!data[col]) data[col] = [];
        cambios[col].forEach(function (fila) {
          var doc = (col === 'historialArqueos') ? hidratarArqueo(fila) : fila;
          var i = -1;
          for (var k = 0; k < data[col].length; k++) {
            if (Number(data[col][k].id) === Number(doc.id)) { i = k; break; }
          }
          if (fila._deleted) {
            if (i >= 0) { data[col].splice(i, 1); hubo = true; }
            delete linea[col][doc.id];
            return;
          }
          delete doc._deleted; delete doc._rev; delete doc._updatedAt; delete doc._updatedBy;
          if (i >= 0 && linea[col][doc.id] === undefined) {
            // Otro equipo con la misma terminal usó este id para otro registro: el de aquí, sin enviar, toma uno libre
            var mio = data[col][i], previoId = mio.id;
            mio.id = Math.max(SF.nuevoId(col), Number(doc.id) + 1);
            if (col === 'facturas') (data.cuentasPorCobrar || []).forEach(function (c) { if (Number(c.facturaId) === Number(previoId) && linea.cuentasPorCobrar[c.id] === undefined) c.facturaId = mio.id; });
            sucio = true; i = -1;
          }
          if (i >= 0 && col !== 'historialArqueos') unir(col, data[col][i], doc, JSON.parse(linea[col][doc.id]));
          else if (i >= 0) data[col][i] = Object.assign(data[col][i], doc);
          else { if (col === 'facturas') data[col].unshift(doc); else data[col].push(doc); }
          linea[col][doc.id] = firma(col, doc);
          hubo = true;
        });
      });

      if (hubo) { siguientesIds(); SF.refrescarVista(); }
    },

    /** Al entrar: envía lo que quedó guardado en este equipo sin llegar al servidor. */
    enviarPendientesGuardados: function () {
      var g = null;
      try { g = JSON.parse(localStorage.getItem(clavePendientes()) || 'null'); } catch (e) {}
      if (!g || !Array.isArray(g.ops) || !g.ops.length || SF.soloLectura) return;
      var existe = function (o) { return ((window.data && data[o.col]) || []).some(function (d) { return Number(d.id) === Number(o.doc.id); }); };
      var nuevos = g.ops.filter(function (o) { return o.col !== 'productos' && !existe(o); });
      // El stock solo se reenvía si sus ventas tampoco llegaron (así no se descuenta dos veces)
      var ops = nuevos.length ? nuevos.concat(g.ops.filter(function (o) { return o.col === 'productos'; })) : [];
      if (!ops.length) { limpiarPendientes(); return; }
      SF.api('sync', { ops: ops, rev: SF.rev, atomico: true }).then(function (r) {
        if (!r.ok) return;
        limpiarPendientes();
        SF.sync.fusionar(r);
        var n = (r.aplicadas || []).length;
        if (n) aviso('📤 Se enviaron ' + n + ' cambio' + (n === 1 ? '' : 's') + ' que habían quedado guardados en este equipo sin conexión.', 'warning');
        var malas = (r.rechazadas || []).filter(function (x) { return x.codigo !== 'DEPENDE'; }).map(function (x) { return x.motivo; });
        if (malas.length) SFD.aviso(malas.filter(function (m, i) { return malas.indexOf(m) === i; }).join('\n') + '\n\nRevisa si esa venta ya está en la lista; si no, regístrala de nuevo.',
          { titulo: 'Un cambio que quedó en este equipo no se guardó', icono: 'peligro' });
      }).catch(function () {});
    },

    arrancarPoll: function () {
      if (pollTimer) clearInterval(pollTimer);
      pollTimer = setInterval(function () {
        if (document.hidden) return;
        SF.sync.traer();
      }, CFG.SYNC_POLL_MS || 20000);

      window.addEventListener('beforeunload', function () {
        if (SF.sync.construirOps().length) {
          guardarPendientes(SF.sync.construirOps());
          try {
            navigator.sendBeacon(CFG.API_URL, new Blob([JSON.stringify({
              accion: 'sync', token: SF.token, rev: SF.rev, atomico: true, ops: SF.sync.construirOps()
            })], { type: 'text/plain' }));
          } catch (e) {}
        }
      });
    }
  };

  /** Redibuja solo la sección visible (nunca el arqueo en pleno conteo). */
  SF.refrescarVista = function () {
    var activa = $('.section.active');
    if (!activa) return;
    var id = activa.id.replace('sec-', '');
    var mapa = {
      dashboard: 'renderDashboard', facturas: 'renderFacturas', inventario: 'renderInventario',
      clientes: 'renderClientes', reportes: 'renderReportes', cajeros: 'renderCajeros',
      cpc: 'renderCPC', cotizaciones: 'renderCotizaciones', notascredito: 'renderNotasCredito', guias: 'renderGuias', plazos: 'renderPlazos', ordenes: 'renderOrdenes', proveedores: 'renderProveedores', retenciones: 'renderRetenciones', cxp: 'renderCxP', gastos: 'renderGastos', apartados: 'renderApartados', bancos: 'renderBancos', contabilidad: 'renderContabilidad'
    };
    var fn = mapa[id];
    if (fn && typeof window[fn] === 'function') {
      try { window[fn](); } catch (e) { log('refresco', e); }
    }
    if (typeof window.actualizarSidebarTurno === 'function') window.actualizarSidebarTurno();
  };

  /** ID nuevo dentro del rango de esta caja (evita choques entre terminales). */
  SF.nuevoId = function (col) {
    var base = (SF.sesion ? SF.sesion.terminal : 1) * 1000000;
    var max = base;
    ((window.data && data[col]) || []).forEach(function (d) {
      var id = Number(d.id || 0);
      if (id > base && id < base + 1000000 && id > max) max = id;
    });
    return Math.max(max, Number((SF.idsBase || {})[col]) || 0) + 1;   // idsBase: incluye lo que este usuario no ve
  };

  /** Al día los contadores que usa el núcleo: otra caja con la misma terminal pudo guardar algo. */
  function siguientesIds() {
    if (!window.data) return;
    [['facturas', 'nextFacturaId'], ['cuentasPorCobrar', 'nextCPCId'], ['productos', 'nextProdId'], ['clientes', 'nextCliId'], ['compras', 'nextCompraId']]
      .forEach(function (x) { data[x[1]] = Math.max(Number(data[x[1]]) || 0, SF.nuevoId(x[0])); });
  }

  /* ======================================================================
     9. CORRELATIVOS FISCALES
     ====================================================================== */

  var reservaEnCurso = null;

  function facturaAbierta() {
    var m = document.getElementById('modal-factura');
    return !!(m && m.classList.contains('open'));
  }
  function modoInternoActual() { return !!(window.data && data.empresa && data.empresa.modoFacturacion === 'interno'); }

  /** Devuelve al servidor un número que no se usó, para que lo tome la siguiente factura. */
  function soltarCorrelativo() {
    var c = SF.correlativo;
    SF.correlativo = null;
    if (c && c.tipo !== 'recibo') SF.api('liberarCorrelativo', { numero: c.numero, usado: false }).catch(function () {});
  }

  // Si se cierra o recarga la página con la factura a medias, el número también se devuelve
  window.addEventListener('pagehide', function () {
    var c = SF.correlativo;
    if (!c || c.tipo === 'recibo' || !SF.token) return;
    SF.correlativo = null;
    try {
      navigator.sendBeacon(CFG.API_URL, new Blob([JSON.stringify({ accion: 'liberarCorrelativo', token: SF.token, numero: c.numero, usado: false })], { type: 'text/plain' }));
    } catch (e) {}
  });

  SF.reservarCorrelativo = function () {
    if (SF.correlativo) return Promise.resolve(SF.correlativo);
    if (reservaEnCurso) return reservaEnCurso;          // evita reservas dobles
    reservaEnCurso = SF.api('reservarCorrelativo', {}).then(function (r) {
      reservaEnCurso = null;
      if (!r.ok) {
        aviso(r.error || 'No se pudo reservar el correlativo.', 'error');
        return null;
      }
      SF.correlativo = r;
      if (!facturaAbierta() || window.modoCot) { if (r.tipo !== 'recibo') soltarCorrelativo(); return null; }   // cerraron la ventana antes de que llegara
      var campo = document.getElementById('f-numero');
      if (campo) campo.value = r.correlativo;
      var vista = document.getElementById('f-correlativo-preview');
      if (vista) vista.textContent = r.correlativo;
      if (r.restantes !== null && r.restantes !== undefined) {
        if (SF.fiscal) SF.fiscal.siguiente = Math.max(Number(SF.fiscal.siguiente) || 0, Number(r.numero) + 1);
        var rg = (typeof window.estadoRango === 'function') ? window.estadoRango() : null;
        var umbral = rg ? rg.umbral : 30;
        if (r.restantes <= umbral) aviso('Quedan ' + r.restantes + ' facturas del rango autorizado. Solicita a tiempo un nuevo rango al SAR.', 'error');
        if (typeof window.renderRangoFactura === 'function') window.renderRangoFactura();
      }
      return r;
    }).catch(function (e) {
      reservaEnCurso = null;
      aviso('No se pudo reservar el correlativo. Revisa la conexión.', 'error');
      return null;
    });
    return reservaEnCurso;
  };

  /* ======================================================================
     10. SECCIONES NUEVAS: USUARIOS Y BITÁCORA
     ====================================================================== */

  function construirSeccionesExtra() {
    var main = $('.main');
    var nav = $('.nav');
    if (!main || !nav) return;

    // --- menú ---
    var grupo = $('.nav-grupo[data-mod="config"]') || nav;
    var respaldo = grupo.querySelector('.nav-item[onclick*="backup"]');

    var itUsuarios = document.createElement('div');
    itUsuarios.className = 'nav-item';
    itUsuarios.setAttribute('onclick', "showSection('usuarios',this)");
    itUsuarios.innerHTML = '<span class="nav-icon">' + svgMenu('usuarios') + '</span> Usuarios y roles';
    grupo.insertBefore(itUsuarios, respaldo);

    var itBitacora = document.createElement('div');
    itBitacora.className = 'nav-item';
    itBitacora.setAttribute('onclick', "showSection('bitacora',this)");
    itBitacora.innerHTML = '<span class="nav-icon">' + svgMenu('bitacora') + '</span> Bitácora';
    grupo.insertBefore(itBitacora, respaldo);

    // --- sección usuarios ---
    var sec = document.createElement('div');
    sec.id = 'sec-usuarios';
    sec.className = 'section';
    sec.innerHTML =
      '<div class="topbar"><div>' +
        '<div class="page-title">Usuarios y roles</div>' +
        '<div class="page-sub">Quién entra al sistema y qué puede hacer</div></div>' +
        '<div class="btn-group"><button class="btn btn-primary" id="sf-nuevo-usuario">+ Nuevo usuario</button></div>' +
      '</div>' +
      '<div id="sf-solicitudes"></div>' +
      '<div class="cards-row-3" id="sf-roles-cards" style="margin-bottom:18px;"></div>' +
      '<div class="table-wrap"><table><thead><tr>' +
        '<th>Usuario</th><th>Nombre</th><th>Rol</th><th>Caja</th>' +
        '<th>Último acceso</th><th>Estado</th><th>Acciones</th>' +
      '</tr></thead><tbody id="sf-tabla-usuarios"></tbody></table></div>';
    main.appendChild(sec);

    // --- sección bitácora ---
    var sec2 = document.createElement('div');
    sec2.id = 'sec-bitacora';
    sec2.className = 'section';
    sec2.innerHTML =
      '<div class="topbar"><div>' +
        '<div class="page-title">Bitácora de auditoría</div>' +
        '<div class="page-sub">Quién hizo qué y cuándo · registro que nadie puede modificar</div></div>' +
        '<div class="btn-group">' +
          '<button class="btn btn-ghost" id="sf-bit-refrescar">Actualizar</button>' +
          '<button class="btn btn-ghost" id="sf-bit-imprimir">Imprimir</button>' +
          '<button class="btn btn-gold" id="sf-bit-excel">Excel</button>' +
        '</div></div>' +
      '<div class="bit-res" id="sf-bit-res"></div>' +
      '<div class="search-bar bit-filtros">' +
        '<input class="search-input" id="sf-bit-texto" placeholder="Buscar: número de factura, producto, cliente…">' +
        '<label>Desde <input type="date" id="sf-bit-desde"></label>' +
        '<label>Hasta <input type="date" id="sf-bit-hasta"></label>' +
        '<select id="sf-bit-usuario"><option value="">Todos los usuarios</option></select>' +
        '<select id="sf-bit-cat"><option value="">Todas las acciones</option><option value="alto">Solo importantes</option>' +
          '<option value="ventas">Ventas y cobros</option><option value="inventario">Inventario y precios</option>' +
          '<option value="bancos">Bancos</option><option value="gastos">Gastos</option><option value="contabilidad">Contabilidad</option><option value="accesos">Accesos y contraseñas</option><option value="config">Empresa y usuarios</option></select>' +
        '<label class="bit-chk"><input type="checkbox" id="sf-bit-tec"> Ver actividad automática</label>' +
      '</div>' +
      '<div class="table-wrap"><table><thead><tr>' +
        '<th>Fecha y hora</th><th>Usuario</th><th>Acción</th><th>Detalle</th>' +
      '</tr></thead><tbody id="sf-tabla-bitacora"></tbody></table></div>' +
      '<div style="margin-top:10px;font-size:11.5px;color:var(--text3,#5a6f96);" id="sf-bit-info"></div>';
    main.appendChild(sec2);

    // --- modal usuario ---
    var modal = document.createElement('div');
    modal.className = 'modal-overlay';
    modal.id = 'sf-modal-usuario';
    modal.innerHTML =
      '<div class="modal" style="width:460px;">' +
        '<div class="modal-title" id="sf-mu-title">🪪 Nuevo usuario</div>' +
        '<div class="form-group" style="margin-bottom:12px;"><label>Usuario (para entrar)</label>' +
          '<input type="text" id="sf-mu-usuario" placeholder="cajero1" autocomplete="off"></div>' +
        '<div class="form-group" style="margin-bottom:12px;"><label>Nombre completo</label>' +
          '<input type="text" id="sf-mu-nombre" placeholder="Ana García"></div>' +
        '<div class="form-group" style="margin-bottom:12px;"><label>Rol</label>' +
          '<select id="sf-mu-rol">' +
            '<option value="facturador">Facturador — punto de venta</option>' +
            '<option value="facturador2">Facturador 2 — con anulaciones y cobros</option>' +
            '<option value="auditor">Auditor — lectura total y bitácora</option>' +
            '<option value="administrador">Administrador — control total</option>' +
          '</select></div>' +
        '<div class="form-group" style="margin-bottom:12px;"><label>Número de caja (1–99)</label>' +
          '<input type="number" id="sf-mu-terminal" min="1" max="99" value="1"></div>' +
        '<div class="form-group" style="margin-bottom:12px;"><label>Contraseña ' +
          '<span style="color:var(--text3,#5a6f96);font-weight:400;">(déjala vacía para no cambiarla)</span></label>' +
          '<input type="password" id="sf-mu-pass" placeholder="Mínimo 6 caracteres" autocomplete="new-password"></div>' +
        '<div class="form-group" style="margin-bottom:6px;">' +
          '<label style="display:flex;align-items:center;gap:8px;cursor:pointer;">' +
          '<input type="checkbox" id="sf-mu-activo" checked style="width:16px;height:16px;accent-color:var(--accent);">' +
          '<span>Cuenta activa</span></label></div>' +
        '<div class="modal-footer">' +
          '<button class="btn btn-ghost" id="sf-mu-cancelar">Cancelar</button>' +
          '<button class="btn btn-primary" id="sf-mu-guardar">💾 Guardar</button>' +
        '</div>' +
      '</div>';
    document.body.appendChild(modal);

    // --- eventos ---
    $('#sf-nuevo-usuario').addEventListener('click', function () { abrirModalUsuario(null); });
    $('#sf-mu-cancelar').addEventListener('click', function () { modal.classList.remove('open'); });
    $('#sf-mu-guardar').addEventListener('click', guardarUsuarioCloud);
    $('#sf-bit-refrescar').addEventListener('click', cargarBitacora);
    $('#sf-bit-excel').addEventListener('click', exportarBitacora);
    $('#sf-bit-imprimir').addEventListener('click', imprimirBitacora);
    $('#sf-bit-texto').addEventListener('keydown', function (e) { if (e.key === 'Enter') cargarBitacora(); });
    ['sf-bit-desde', 'sf-bit-hasta', 'sf-bit-usuario', 'sf-bit-tec'].forEach(function (id) {
      $('#' + id).addEventListener('change', cargarBitacora);
    });
    $('#sf-bit-cat').addEventListener('change', pintarBitacora);
    (function () {   // por defecto: últimos 7 días
      var d = new Date(), h = new Date(); d.setDate(d.getDate() - 7);
      var iso = function (x) { return x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0'); };
      $('#sf-bit-desde').value = iso(d); $('#sf-bit-hasta').value = iso(h);
    })();

    // showSection debe saber renderizar las nuevas secciones
    var showOrig = window.showSection;
    window.showSection = function (id, el) {
      var r = showOrig.apply(this, arguments);
      if (id === 'usuarios') cargarUsuarios();
      if (id === 'bitacora') cargarBitacora();
      return r;
    };
  }

  /* ---------------------------------------------------------- usuarios */

  var usuariosCache = [];

  function cargarUsuarios() {
    if (!SF.puede('ver.usuarios')) return;
    var tb = $('#sf-tabla-usuarios');
    tb.innerHTML = '<tr><td colspan="7" style="text-align:center;padding:22px;">Cargando…</td></tr>';

    cargarSolicitudes();
    SF.api('listarUsuarios', {}).then(function (r) {
      if (!r.ok) { tb.innerHTML = '<tr><td colspan="7">' + esc(r.error) + '</td></tr>'; return; }
      usuariosCache = r.usuarios || [];

      var conteo = {};
      usuariosCache.forEach(function (u) { if (u.activo) conteo[u.rol] = (conteo[u.rol] || 0) + 1; });
      $('#sf-roles-cards').innerHTML = ROLES_CHIP.map(function (rc) {
        return '<div class="card"><div class="card-label">' + rc.l + '</div>' +
               '<div class="card-value" style="color:' + rc.c + '">' + (conteo[rc.k] || 0) + '</div>' +
               '<div class="card-delta">' + esc((SF.rolesInfo[rc.k] || {}).desc || '') + '</div></div>';
      }).join('');

      tb.innerHTML = usuariosCache.length ? usuariosCache.map(function (u) {
        var info = SF.rolesInfo[u.rol] || {};
        var puedeEditar = SF.puede('usuario.editar');
        return '<tr>' +
          '<td style="font-family:Inter;font-size:12px;">' + esc(u.usuario) + '</td>' +
          '<td>' + esc(u.nombre) + '</td>' +
          '<td><span class="badge" style="color:' + (info.color || '#3b82f6') + ';border:1px solid ' +
              (info.color || '#3b82f6') + '40;background:' + (info.color || '#3b82f6') + '18;">' +
              esc(info.label || u.rol) + '</span></td>' +
          '<td>' + esc(u.terminal) + '</td>' +
          '<td style="font-size:12px;color:var(--text3,#5a6f96)">' + esc(fechaCorta(u.ultimoAccesoEl)) + '</td>' +
          '<td>' + (u.activo ? '<span class="badge badge-green">Activa</span>'
                             : '<span class="badge badge-red">Inactiva</span>') + '</td>' +
          '<td>' + (puedeEditar
            ? '<button class="btn btn-ghost btn-xs" data-edit="' + u.id + '">✎ Editar</button> ' +
              '<button class="btn btn-danger btn-xs" data-off="' + u.id + '">⛔ Desactivar</button>'
            : '—') + '</td>' +
        '</tr>';
      }).join('') : '<tr><td colspan="7" style="text-align:center;padding:22px;">Sin usuarios registrados.</td></tr>';

      $$('#sf-tabla-usuarios [data-edit]').forEach(function (b) {
        b.addEventListener('click', function () { abrirModalUsuario(Number(b.dataset.edit)); });
      });
      $$('#sf-tabla-usuarios [data-off]').forEach(function (b) {
        b.addEventListener('click', function () { desactivarUsuario(Number(b.dataset.off)); });
      });
    });
  }

  /* Solicitudes de «olvidé mi contraseña» */
  function cargarSolicitudes() {
    var box = $('#sf-solicitudes');
    if (!box || !SF.puede('usuario.editar')) return;
    SF.api('solicitudesClave', {}).then(function (r) {
      if (!r.ok) return;
      var l = r.solicitudes || [];
      marcarSolicitudes(l.length);
      box.innerHTML = l.length ? '<div class="sf-sol"><h4>🔑 Piden restablecer su contraseña</h4>' + l.map(function (x) {
        return '<div class="sf-sol-f"><div class="tx"><b>' + esc(x.nombre) + '</b> · ' + esc(x.usuario) +
          '<small>' + esc(x.rolLabel) + ' · pidió el ' + esc(fechaCorta(x.fecha)) + '</small></div>' +
          '<button class="btn btn-primary btn-xs" data-gen="' + x.id + '">Generar clave temporal</button>' +
          '<button class="btn btn-ghost btn-xs" data-desc="' + x.id + '">Descartar</button></div>';
      }).join('') + '</div>' : '';
      $$('#sf-solicitudes [data-gen]').forEach(function (b) {
        b.addEventListener('click', function () { atenderSolicitud(Number(b.dataset.gen), true); });
      });
      $$('#sf-solicitudes [data-desc]').forEach(function (b) {
        b.addEventListener('click', function () {
          SFD.confirmar('La contraseña del usuario no cambia.', { titulo: '¿Descartar esta solicitud?', si: 'Descartar' })
            .then(function (si) { if (si) atenderSolicitud(Number(b.dataset.desc), false); });
        });
      });
    });
  }

  function atenderSolicitud(id, generar) {
    SF.api('atenderSolicitud', { id: id, generar: generar }).then(function (r) {
      if (!r.ok) { aviso(r.error || 'No se pudo atender la solicitud.', 'error'); cargarSolicitudes(); return; }
      cargarSolicitudes();
      if (!generar) { aviso('Solicitud descartada.'); return; }
      var m = document.createElement('div');
      m.className = 'modal-overlay open';
      m.innerHTML = '<div class="modal" style="max-width:420px">' +
        '<div class="modal-header"><div class="modal-title">🔑 Clave temporal</div></div>' +
        '<p style="font-size:13px;color:var(--text2,#8ea6cc);margin:0">Dásela a <b>' + esc(r.nombre) + '</b> (usuario <b>' + esc(r.usuario) +
          '</b>). Al entrar con ella deberá crear su contraseña nueva. No se vuelve a mostrar.</p>' +
        '<div class="sf-clave-tmp">' + esc(r.clave) + '</div>' +
        '<div class="modal-footer"><button class="btn btn-ghost" data-x="copiar">📋 Copiar</button>' +
        '<button class="btn btn-primary" data-x="listo">Listo</button></div></div>';
      document.body.appendChild(m);
      m.addEventListener('click', function (e) {
        var x = e.target.closest('[data-x]'); if (!x) return;
        if (x.dataset.x === 'listo') m.remove();
        if (x.dataset.x === 'copiar') {
          var txt = 'Tu clave temporal de SarFact-VM\nUsuario: ' + r.usuario + '\nClave: ' + r.clave + '\nAl entrar te pedirá crear tu contraseña nueva.';
          (navigator.clipboard ? navigator.clipboard.writeText(txt) : Promise.reject()).then(function () { aviso('Copiado'); },
            function () { aviso('No se pudo copiar: selecciona la clave y cópiala', 'error'); });
        }
      });
      cargarUsuarios();
    });
  }

  var editandoUsuario = null;

  function abrirModalUsuario(id) {
    if (!SF.puede('usuario.editar')) { SF.negado('usuario.editar'); return; }
    editandoUsuario = id;
    var u = usuariosCache.filter(function (x) { return x.id === id; })[0];
    $('#sf-mu-title').textContent = u ? '🪪 Editar usuario' : '🪪 Nuevo usuario';
    $('#sf-mu-usuario').value  = u ? u.usuario : '';
    $('#sf-mu-nombre').value   = u ? u.nombre : '';
    $('#sf-mu-rol').value      = u ? u.rol : 'facturador';
    $('#sf-mu-terminal').value = u ? u.terminal : 1;
    $('#sf-mu-pass').value     = '';
    $('#sf-mu-activo').checked = u ? !!u.activo : true;
    $('#sf-modal-usuario').classList.add('open');
    setTimeout(function () { $('#sf-mu-usuario').focus(); }, 80);
  }

  function guardarUsuarioCloud() {
    var d = {
      id: editandoUsuario || 0,
      usuario: $('#sf-mu-usuario').value.trim(),
      nombre: $('#sf-mu-nombre').value.trim(),
      rol: $('#sf-mu-rol').value,
      terminal: Number($('#sf-mu-terminal').value) || 1,
      password: $('#sf-mu-pass').value,
      activo: $('#sf-mu-activo').checked
    };
    if (!d.usuario) { aviso('Escribe el nombre de usuario.', 'error'); return; }
    if (!editandoUsuario && d.password.length < 6) {
      aviso('La contraseña debe tener al menos 6 caracteres.', 'error'); return;
    }
    SF.api('guardarUsuario', { usuario_data: d }).then(function (r) {
      if (!r.ok) { aviso(r.error || 'No se pudo guardar.', 'error'); return; }
      $('#sf-modal-usuario').classList.remove('open');
      aviso('Usuario guardado.');
      cargarUsuarios();
    });
  }

  function desactivarUsuario(id) {
    var u = usuariosCache.filter(function (x) { return x.id === id; })[0];
    if (!u) return;
    SFD.confirmar('No podrá volver a entrar hasta que la actives de nuevo.', { titulo: '¿Desactivar la cuenta de ' + u.nombre + '?', si: 'Desactivar', peligro: true }).then(function (si) {
    if (!si) return;
    SF.api('eliminarUsuario', { id: id }).then(function (r) {
      aviso(r.ok ? 'Cuenta desactivada.' : (r.error || 'No se pudo desactivar.'), r.ok ? 'success' : 'error');
      if (r.ok) cargarUsuarios();
    });
    });
  }

  /* --------------------------------------------------------- bitácora */

  var bitacoraCache = [], bitacoraResumen = null;

  // Cada código de la bitácora en palabras: [texto, categoría, importancia]
  var ACCIONES_BIT = {
    LOGIN: ['Inició sesión', 'accesos'], LOGOUT: ['Cerró sesión', 'accesos'],
    LOGIN_FALLIDO: ['Intento de acceso fallido', 'accesos', 1], PASSWORD_CAMBIADA: ['Cambió su contraseña', 'accesos'],
    SOLICITUD_CLAVE: ['Pidió restablecer su contraseña', 'accesos'], CLAVE_TEMPORAL: ['Generó una clave temporal', 'accesos', 1],
    SOLICITUD_CLAVE_DESCARTADA: ['Descartó una solicitud de contraseña', 'accesos'],
    PERMISO_DENEGADO: ['Intentó algo sin permiso', 'accesos', 1], RECHAZO_PERMISO: ['Intentó algo sin permiso', 'accesos', 1],
    CREA_FACTURAS: ['Emitió una factura', 'ventas'], EDITA_FACTURAS: ['Modificó una factura', 'ventas', 1],
    ANULA_FACTURA: ['Anuló una factura', 'ventas', 1], COBRA_FACTURA: ['Cobró una factura al crédito', 'ventas'],
    ELIMINA_FACTURAS: ['Eliminó una factura', 'ventas', 1], ABONO_CXC: ['Registró un abono', 'ventas'],
    CREA_CUENTASPORCOBRAR: ['Abrió una cuenta por cobrar', 'ventas'], EDITA_CUENTASPORCOBRAR: ['Registró un abono', 'ventas'],
    ELIMINA_CUENTASPORCOBRAR: ['Eliminó una cuenta por cobrar', 'ventas', 1],
    CREA_COTIZACIONES: ['Hizo una cotización', 'ventas'], EDITA_COTIZACIONES: ['Modificó una cotización', 'ventas'],
    ANULA_COTIZACION: ['Anuló una cotización', 'ventas', 1], FACTURA_COTIZACION: ['Convirtió una cotización en factura', 'ventas'],
    ELIMINA_COTIZACIONES: ['Eliminó una cotización', 'ventas', 1],
    CREA_HISTORIALARQUEOS: ['Cerró un turno de caja', 'ventas'], EDITA_HISTORIALARQUEOS: ['Modificó un cierre de caja', 'ventas', 1],
    ELIMINA_HISTORIALARQUEOS: ['Eliminó un cierre de caja', 'ventas', 1],
    CREA_PRODUCTOS: ['Creó un producto', 'inventario'], EDITA_PRODUCTOS: ['Modificó un producto', 'inventario'],
    CAMBIA_PRECIO: ['Cambió precio o costo', 'inventario', 1], ELIMINA_PRODUCTOS: ['Eliminó un producto', 'inventario', 1],
    STOCK_PRODUCTO: ['Stock actualizado por una venta', 'inventario', 0, 1], AJUSTE_INVENTARIO: ['Ajustó el inventario', 'inventario', 1],
    CREA_COMPRAS: ['Registró una compra', 'inventario'], ELIMINA_COMPRAS: ['Eliminó una compra', 'inventario', 1],
    CREA_AJUSTESINVENTARIO: ['Ajustó el inventario', 'inventario', 1],
    EMITE_NOTA_CREDITO: ['Emitió una nota de crédito', 'ventas', 1],
    CONTRATO_PLAZOS: ['Hizo un contrato de venta a plazos', 'ventas'], ANULA_CONTRATO: ['Anuló un contrato a plazos', 'ventas', 1],
    EDITA_CONTRATOS: ['Modificó un contrato a plazos', 'ventas'], COBRO_CUOTA: ['Cobró una cuota de venta a plazos', 'ventas'],
    CREA_ORDENESCOMPRA: ['Hizo una orden de compra', 'inventario'], EDITA_ORDENESCOMPRA: ['Modificó una orden de compra', 'inventario'],
    ANULA_ORDEN_COMPRA: ['Anuló una orden de compra', 'inventario', 1], RECIBE_ORDEN_COMPRA: ['Recibió mercadería de una orden', 'inventario'],
    CIERRA_ORDEN_COMPRA: ['Cerró una orden de compra sin recibir todo', 'inventario'], EMITE_RETENCION: ['Emitió un comprobante de retención', 'inventario', 1], ANULA_RETENCION: ['Anuló un comprobante de retención', 'inventario', 1], PAGO_PROVEEDOR: ['Registró un pago a proveedor', 'inventario'], CREA_APARTADO: ['Registró un apartado', 'ventas'], ABONO_APARTADO: ['Abonó a un apartado', 'ventas'], FACTURA_APARTADO: ['Facturó un apartado', 'ventas'], CANCELA_APARTADO: ['Canceló un apartado', 'ventas', 1], AMPLIA_APARTADO: ['Amplió el plazo de un apartado', 'ventas', 1], ANULA_PAGO_PROVEEDOR: ['Anuló un pago a proveedor', 'inventario', 1], CREA_PROVEEDORES: ['Agregó un proveedor', 'inventario'], EDITA_PROVEEDORES: ['Modificó un proveedor', 'inventario'],
    COBRO_CUOTA_SIN_MORA: ['Cobró una cuota perdonando la mora', 'ventas', 1], ELIMINA_CONTRATOS: ['Eliminó un contrato a plazos', 'ventas', 1], ANULA_NOTA_CREDITO: ['Anuló una nota de crédito', 'ventas', 1],
    CREA_CLIENTES: ['Registró un cliente', 'config'], EDITA_CLIENTES: ['Modificó un cliente', 'config'], ELIMINA_CLIENTES: ['Eliminó un cliente', 'config', 1],
    EDITA_EMPRESA: ['Modificó los datos de la empresa', 'config'], EDITA_PARAMETROS_FISCALES: ['Cambió CAI, rango o correlativo', 'config', 1],
    USUARIO_CREADO: ['Creó un usuario', 'config'], USUARIO_EDITADO: ['Modificó un usuario', 'config'], USUARIO_DESACTIVADO: ['Desactivó un usuario', 'config', 1],
    RESPALDO_DESCARGADO: ['Descargó un respaldo de datos', 'config'], PURGA_TOTAL: ['Borró todos los datos', 'config', 1],
    OBSERVACION_AUDITORIA: ['Dejó una observación de auditoría', 'config'],
    CREA_CUENTASBANCO: ['Agregó una cuenta bancaria', 'bancos', 1], EDITA_CUENTASBANCO: ['Modificó una cuenta bancaria', 'bancos', 1],
    MOV_BANCO: ['Registró un movimiento bancario', 'bancos'], CHEQUE_BANCO: ['Emitió un cheque', 'bancos'], TRASPASO_BANCO: ['Traspasó entre cuentas bancarias', 'bancos'],
    ACREDITA_COBROS: ['Acreditó cobros en el banco', 'bancos'], ANULA_MOV_BANCO: ['Anuló un movimiento bancario', 'bancos', 1],
    REGISTRA_GASTO: ['Registró un gasto', 'gastos'], RECIBO_GASTO: ['Adjuntó el recibo de un gasto', 'gastos'], ANULA_GASTO: ['Anuló un gasto', 'gastos', 1],
    REPOSICION_CAJA_CHICA: ['Repuso la caja chica', 'gastos'], ANULA_REPOSICION: ['Anuló una reposición de caja chica', 'gastos', 1],
    LIMITE_CREDITO: ['Cambió el límite de crédito de un cliente', 'config', 1], CREDITO_AUTORIZADO: ['Autorizó una venta sobre el límite de crédito', 'ventas', 1],
    CREDITO_CLAVE_FALLIDA: ['Clave incorrecta al autorizar un crédito', 'ventas', 1], RECHAZO_FACTURA: ['El servidor no aceptó una factura', 'ventas', 1], RECHAZO_LIMITE_CREDITO: ['Factura rechazada por límite de crédito', 'ventas', 1],
    CREA_CUENTASCONTABLES: ['Agregó una cuenta al catálogo', 'contabilidad'], EDITA_CUENTASCONTABLES: ['Modificó una cuenta del catálogo', 'contabilidad', 1],
    ELIMINA_CUENTASCONTABLES: ['Eliminó una cuenta del catálogo', 'contabilidad', 1],
    PARTIDA_AUTOMATICA: ['Contabilizó una partida automática', 'contabilidad'], PARTIDA_CONTABLE: ['Registró una partida manual', 'contabilidad'],
    PARTIDA_CIERRE: ['Registró la partida de cierre del año', 'contabilidad', 1], CIERRA_PERIODO: ['Cerró un período contable', 'contabilidad', 1],
    REABRE_PERIODO: ['Reabrió un período contable', 'contabilidad', 1], RECHAZO_BORRAR_FACTURA: ['Intentó borrar una factura (rechazado)', 'facturas', 1],
    ANULA_PARTIDA: ['Anuló una partida contable', 'contabilidad', 1],
    CONCILIACION_BANCO: ['Cerró una conciliación bancaria', 'bancos'], ANULA_CONCILIACION: ['Anuló una conciliación bancaria', 'bancos', 1],
    CARGA_DATOS: ['Abrió el programa', 'sistema', 0, 1], CONSULTA_BITACORA: ['Consultó la bitácora', 'sistema', 0, 1], ERROR: ['Error del sistema', 'sistema', 1]
  };
  function infoAccion(a) {
    var x = ACCIONES_BIT[a];
    if (x) return { t: x[0], cat: x[1], alto: !!x[2], tec: !!x[3] };
    var alto = /ELIMINA|ANULA|PURGA|FALLIDO|DENEGADO|RECHAZO/.test(a);
    return { t: a.replace(/_/g, ' ').toLowerCase().replace(/^./, function (c) { return c.toUpperCase(); }), cat: 'sistema', alto: alto, tec: false };
  }

  var ROL_TXT = { administrador: 'Administrador', auditor: 'Auditor', facturador2: 'Facturador 2', facturador: 'Facturador' };
  var PERM_TXT = { 'factura.anular': 'anular facturas', 'factura.eliminar': 'eliminar facturas', 'factura.cobrar': 'cobrar facturas',
    'factura.editar': 'modificar facturas', 'factura.crear': 'facturar', 'producto.editar': 'modificar productos o ajustar inventario',
    'producto.eliminar': 'eliminar productos', 'producto.crear': 'crear productos', 'cliente.eliminar': 'eliminar clientes',
    'cliente.editar': 'modificar clientes', 'compra.crear': 'registrar compras', 'datos.borrar': 'borrar datos',
    'empresa.editar': 'modificar la empresa', 'usuario.editar': 'administrar usuarios', 'cpc.abonar': 'registrar abonos', 'arqueo.cerrar': 'cerrar caja', 'gasto.crear': 'registrar gastos', 'gasto.anular': 'anular gastos' };
  var MOTIVO_TXT = { conteo: 'conteo físico', inicial: 'inventario inicial', merma: 'merma', danado: 'producto dañado', vencido: 'producto vencido',
    consumo: 'consumo interno', devolucion: 'devolución de cliente', sobrante: 'sobrante', otro: 'otro' };
  function detalleBit(b) {
    var d = String(b.detalle || '');
    var m = /^(?:Requiere|Permiso requerido:)\s*([a-z._]+)/.exec(d);
    if (m) return 'Necesitaba permiso para ' + (PERM_TXT[m[1]] || m[1]);
    if (b.accion === 'EDITA_PARAMETROS_FISCALES') {
      try { var j = JSON.parse(d); return 'Prefijo ' + (j.prefijo || '—') + ' · siguiente ' + (j.siguiente || '—') + ' · hasta ' + (j.hasta || '—'); } catch (e) {}
    }
    if (b.accion === 'AJUSTE_INVENTARIO' || b.accion === 'CREA_AJUSTESINVENTARIO') {
      d = d.replace(/ · ([a-z]+) · stock /, function (x, k) { return ' · ' + (MOTIVO_TXT[k] || k) + ' · stock '; });
    }
    return d.replace(' · cancelada · ', ' · ').replace(/ · (pagada|credito|pendiente) · /, function (x, e) { return ' · ' + ({ pagada: 'contado', credito: 'crédito', pendiente: 'pendiente' }[e]) + ' · '; });
  }

  function cargarBitacora() {
    if (!SF.puede('bitacora.ver')) return;
    var tb = $('#sf-tabla-bitacora');
    tb.innerHTML = '<tr><td colspan="4" style="text-align:center;padding:22px;">Cargando…</td></tr>';
    var verTec = $('#sf-bit-tec').checked;
    SF.api('bitacora', {
      texto: $('#sf-bit-texto').value.trim(),
      usuario: $('#sf-bit-usuario').value,
      desde: $('#sf-bit-desde').value,
      hasta: $('#sf-bit-hasta').value,
      ocultarTecnico: !verTec,
      limite: 1000
    }).then(function (r) {
      if (!r.ok) { tb.innerHTML = '<tr><td colspan="4">' + esc(r.error) + '</td></tr>'; return; }
      bitacoraCache = r.registros || [];
      bitacoraResumen = r.resumen || null;
      var sel = $('#sf-bit-usuario'), actual = sel.value;
      if (r.usuarios && sel.options.length <= 1) {
        sel.innerHTML = '<option value="">Todos los usuarios</option>' + r.usuarios.map(function (u) { return '<option>' + esc(u) + '</option>'; }).join('');
        sel.value = actual;
      }
      pintarBitacora(r.total);
    });
  }

  function filasBitacora() {
    var cat = $('#sf-bit-cat').value, verTec = $('#sf-bit-tec').checked;
    return bitacoraCache.filter(function (b) {
      var i = infoAccion(b.accion);
      if (i.tec && !verTec) return false;
      if (cat === 'alto') return i.alto;
      if (cat) return i.cat === cat;
      return true;
    });
  }

  function pintarBitacora(total) {
    var tb = $('#sf-tabla-bitacora'); if (!tb) return;
    var r = bitacoraResumen || {};
    var tarjeta = function (clave, titulo, cat, color, txt) {
      var nv = Number(r[clave] || 0);
      return '<button type="button" class="bit-card' + (nv ? ' hay' : '') + '" style="--c:' + color + '" data-cat="' + cat + '" data-txt="' + (txt || '') + '">' +
        '<span>' + titulo + '</span><b>' + nv + '</b></button>';
    };
    $('#sf-bit-res').innerHTML =
      tarjeta('anulaciones', 'Anulaciones', 'alto', 'var(--red)', 'anul') +
      tarjeta('eliminaciones', 'Eliminaciones', 'alto', 'var(--red)', 'elimin') +
      tarjeta('ajustes', 'Ajustes de inventario', 'inventario', 'var(--yellow)', 'ajust') +
      tarjeta('precios', 'Cambios de precio', 'inventario', 'var(--yellow)', 'precio') +
      tarjeta('accesos', 'Accesos fallidos o sin permiso', 'accesos', 'var(--purple,#8b5cf6)', '');
    Array.prototype.forEach.call(document.querySelectorAll('#sf-bit-res .bit-card'), function (b) {
      b.onclick = function () { $('#sf-bit-cat').value = b.dataset.cat; pintarBitacora(); };
    });
    var filas = filasBitacora();
    tb.innerHTML = filas.length ? filas.map(function (b) {
      var i = infoAccion(b.accion);
      return '<tr' + (i.alto ? ' class="bit-alto"' : '') + '>' +
        '<td style="font-size:12px;white-space:nowrap;color:var(--text2)">' + esc(fechaCorta(b.fecha)) + '</td>' +
        '<td><b style="font-weight:600">' + esc(b.usuario) + '</b><div style="font-size:11px;color:var(--text3)">' + esc(ROL_TXT[b.rol] || b.rol) + (b.terminal ? ' · caja ' + esc(b.terminal) : '') + '</div></td>' +
        '<td><span class="bit-acc' + (i.alto ? ' alto' : '') + '">' + esc(i.t) + '</span></td>' +
        '<td style="font-size:12.5px;color:var(--text2)">' + esc(detalleBit(b)) + '</td>' +
      '</tr>';
    }).join('') : '<tr><td colspan="4" style="text-align:center;padding:22px;color:var(--text3)">Sin registros con esos filtros.</td></tr>';
    $('#sf-bit-info').textContent = 'Mostrando ' + filas.length + ' movimientos' + (total ? ' · ' + total + ' registros en total desde que empezó la empresa.' : '.');
  }

  function exportarBitacora() {
    if (!window.XLSX) { aviso('La librería de Excel no está disponible.', 'error'); return; }
    var lista = filasBitacora();
    if (!lista.length) { aviso('No hay registros para exportar.', 'error'); return; }
    var filas = lista.map(function (b) {
      var i = infoAccion(b.accion);
      return { 'Fecha y hora': fechaCorta(b.fecha), 'Usuario': b.usuario, 'Rol': ROL_TXT[b.rol] || b.rol, 'Caja': b.terminal,
               'Acción': i.t, 'Importante': i.alto ? 'Sí' : '', 'Detalle': detalleBit(b), 'Código': b.accion };
    });
    var wb = XLSX.utils.book_new();
    var ws = XLSX.utils.json_to_sheet(filas);
    ws['!cols'] = [{ wch: 16 }, { wch: 14 }, { wch: 14 }, { wch: 6 }, { wch: 34 }, { wch: 10 }, { wch: 70 }, { wch: 22 }];
    XLSX.utils.book_append_sheet(wb, ws, 'Bitácora');
    var hoy = new Date(); XLSX.writeFile(wb, 'SarFactVM_Bitacora_' + hoy.getFullYear() + '-' + String(hoy.getMonth() + 1).padStart(2, '0') + '-' + String(hoy.getDate()).padStart(2, '0') + '.xlsx');
    aviso('Bitácora exportada.');
  }

  function imprimirBitacora() {
    var lista = filasBitacora();
    if (!lista.length) { aviso('No hay registros para imprimir.', 'error'); return; }
    var emp = (window.data && data.empresa) || {}, r = bitacoraResumen || {};
    var d = $('#sf-bit-desde').value, h = $('#sf-bit-hasta').value;
    var f = function (x) { var p = String(x || '').split('-'); return p.length === 3 ? p[2] + '/' + p[1] + '/' + p[0] : '—'; };
    var html = '<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><title>Bitácora</title><style>' +
      'body{font-family:Arial,Helvetica,sans-serif;font-size:9.5px;color:#111;margin:0}h1{font-size:15px;margin:0 0 3px}' +
      '.cab{display:flex;justify-content:space-between;border-bottom:2px solid #111;padding-bottom:6px;margin-bottom:8px}' +
      '.res{display:flex;gap:18px;margin:4px 0 10px}.res b{font-size:12px;display:block}' +
      'table{width:100%;border-collapse:collapse}th{background:#eee;border:1px solid #999;padding:4px;text-align:left;font-size:8.5px;text-transform:uppercase}' +
      'td{border:1px solid #ccc;padding:3px 4px;vertical-align:top}tr.a td{background:#fdeaea}.pie{margin-top:10px;font-size:8.5px;color:#555}' +
      '@page{size:letter;margin:11mm}</style></head><body>' +
      '<div class="cab"><div><h1>Bitácora de auditoría</h1><b>' + esc(emp.nombre || '') + '</b> · RTN ' + esc(emp.rtn || '—') + '</div>' +
      '<div style="text-align:right">Período: ' + f(d) + ' al ' + f(h) + '<br>Movimientos: ' + lista.length + '</div></div>' +
      '<div class="res"><div>Anulaciones<b>' + (r.anulaciones || 0) + '</b></div><div>Eliminaciones<b>' + (r.eliminaciones || 0) + '</b></div>' +
      '<div>Ajustes de inventario<b>' + (r.ajustes || 0) + '</b></div><div>Cambios de precio<b>' + (r.precios || 0) + '</b></div>' +
      '<div>Accesos fallidos o sin permiso<b>' + (r.accesos || 0) + '</b></div></div>' +
      '<table><thead><tr><th>Fecha y hora</th><th>Usuario</th><th>Acción</th><th>Detalle</th></tr></thead><tbody>' +
      lista.map(function (b) { var i = infoAccion(b.accion);
        return '<tr' + (i.alto ? ' class="a"' : '') + '><td>' + esc(fechaCorta(b.fecha)) + '</td><td>' + esc(b.usuario) + '<br>' + esc(ROL_TXT[b.rol] || b.rol) + '</td><td>' + esc(i.t) + '</td><td>' + esc(detalleBit(b)) + '</td></tr>'; }).join('') +
      '</tbody></table><div class="pie">Generada el ' + new Date().toLocaleString('es-HN') + ' por ' + esc((SF.sesion || {}).usuario || '') + ' con SarFact-VM · Las filas sombreadas son acciones importantes para el control interno.</div></body></html>';
    if (typeof window.imprimirDocumento === 'function') window.imprimirDocumento(html, 'carta');
  }

  /* ======================================================================
     11. INICIO
     ====================================================================== */

  function iniciar() {
    inyectarEstilos();
    var app = $('.app');
    if (app) app.style.display = 'none';

    var guardado = null;
    try { guardado = sessionStorage.getItem('sf.token'); } catch (e) {}

    if (guardado) {
      SF.token = guardado;
      SF.api('bootstrap', {}).then(function (r) {
        if (r && r.ok) {
          if (app) app.style.display = '';
          SF.sesion = r.sesion; SF.permisos = r.permisos || []; SF.rev = r.rev || 0;
          SF.fiscal = r.fiscal || {}; SF.rolesInfo = r.roles || {}; SF.idsBase = r.idsBase || {}; SF.solicitudesClave = r.solicitudesClave || 0; SF.licencia = r.licencia || {};
          window.__SF_DATA__ = normalizarDatos(r.data);
          arrancarNucleo();
        } else {
          pantallaAcceso();
        }
      }).catch(function () { pantallaAcceso(); });
    } else {
      pantallaAcceso();
    }

    // La aplicación se muestra al terminar el acceso
    var obs = setInterval(function () {
      if (SF.listo && app) { app.style.display = ''; clearInterval(obs); }
    }, 200);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', iniciar);
  } else {
    iniciar();
  }

})();
