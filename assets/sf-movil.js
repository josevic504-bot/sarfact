/**
 * ============================================================================
 * SarFact-VM — Ajuste para celular y tablet
 * ----------------------------------------------------------------------------
 * Agrega la barra superior con botón de menú (☰), el fondo que cierra el
 * menú, el botón rápido "+ Factura" y envuelve las tablas para que se
 * desplacen de lado. En computadora no se ve nada de esto.
 * ============================================================================
 */
(function () {
  'use strict';

  var MOVIL = window.matchMedia('(max-width: 860px)');

  function $(s, r) { return (r || document).querySelector(s); }

  function crearBarra() {
    if ($('.sfm-barra')) return;

    var barra = document.createElement('div');
    barra.className = 'sfm-barra';
    barra.innerHTML =
      '<button type="button" class="sfm-btn" id="sfm-abrir" aria-label="Abrir menú">☰</button>' +
      '<div class="sfm-titulo">' +
        '<div class="sfm-marca">SarFact-VM</div>' +
        '<div class="sfm-seccion" id="sfm-seccion">Inicio</div>' +
      '</div>' +
      '<button type="button" class="tema-btn sfm-tema" id="sfm-tema" aria-label="Cambiar tema">' +
        (document.documentElement.getAttribute('data-theme') === 'light' ? '🌙' : '☀️') + '</button>' +
      '<button type="button" class="sfm-nueva" id="sfm-nueva" hidden>+ Factura</button>';

    var fondo = document.createElement('div');
    fondo.className = 'sfm-fondo';

    document.body.appendChild(barra);
    document.body.appendChild(fondo);

    $('#sfm-abrir').addEventListener('click', function () { alternar(); });
    fondo.addEventListener('click', function () { alternar(false); });
    $('#sfm-nueva').addEventListener('click', nuevaFactura);
    $('#sfm-tema').addEventListener('click', function () { if (typeof window.toggleTheme === 'function') window.toggleTheme(); });

    // Al tocar una opción del menú, se cierra (incluye las que agrega la capa de nube)
    document.addEventListener('click', function (e) {
      if (e.target.closest && e.target.closest('.sidebar .nav-item')) {
        setTimeout(function () { alternar(false); actualizar(); window.scrollTo(0, 0); }, 60);
      }
    });
    // La pestaña elegida siempre queda a la vista, aunque la fila se deslice de lado
    document.addEventListener('click', function () { setTimeout(mostrarPestana, 80); });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') alternar(false);
    });
  }

  function mostrarPestana() {
    document.querySelectorAll('.tab-row').forEach(function (fila) {
      if (!fila.clientWidth || fila.scrollWidth <= fila.clientWidth) return;
      var t = $('.tab.active', fila);
      if (!t) return;
      var f = fila.getBoundingClientRect(), r = t.getBoundingClientRect();
      if (r.left < f.left || r.right > f.right) fila.scrollLeft += r.left - f.left - (f.width - r.width) / 2;
    });
  }

  function alternar(abrir) {
    var abierto = document.body.classList.contains('sfm-menu');
    if (abrir === undefined) abrir = !abierto;
    document.body.classList.toggle('sfm-menu', !!abrir && MOVIL.matches);
    var b = $('#sfm-abrir');
    if (b) b.textContent = abrir && MOVIL.matches ? '✕' : '☰';
  }

  function nuevaFactura() {
    // Usa el mismo botón de la sección Facturas, así respeta permisos y turno
    var activo = $('.sidebar .nav-item[onclick*="facturas"]');
    if (activo && !$('#sec-facturas.active')) activo.click();
    var btn = $('#sec-facturas .topbar button[onclick*="modal-factura"]');
    if (btn) btn.click();
  }

  function actualizar() {
    var item = $('.sidebar .nav-item.active:not(.nav-mod)');
    var tit = $('#sfm-seccion');
    if (item && tit) {
      var copia = item.cloneNode(true);
      Array.prototype.forEach.call(copia.querySelectorAll('.sf-nbadge'), function (b) { b.remove(); });   // sin el contador de avisos
      var txt = copia.textContent.replace(/\s+/g, ' ').trim();
      if (tit.textContent !== txt) tit.textContent = txt;   // evita redibujos en bucle
    }

    var nueva = $('#sfm-nueva');
    if (nueva) {
      var puede = window.SF && typeof SF.puede === 'function' ? SF.puede('factura.crear') : false;
      var btn = $('#sec-facturas .topbar button[onclick*="modal-factura"]');
      nueva.hidden = !(puede && btn && btn.style.display !== 'none' && !btn.disabled);
      var txtN = (window.data && data.empresa && data.empresa.modoFacturacion === 'interno') ? '+ Recibo' : '+ Factura';
      if (nueva.textContent !== txtN) nueva.textContent = txtN;
    }
    envolverTablas();
  }

  // Tablas sin contenedor desplazable: se envuelven para que no ensanchen la pantalla
  function envolverTablas() {
    if (!MOVIL.matches) return;
    var tablas = document.querySelectorAll('.main table, .modal table');
    for (var i = 0; i < tablas.length; i++) {
      var t = tablas[i];
      if (t.classList.contains('invoice-items-table') && t.closest('#modal-factura')) continue;
      var p = t.parentElement;
      if (!p || p.classList.contains('sfm-scroll') || p.classList.contains('table-wrap')) continue;
      var w = document.createElement('div');
      w.className = 'sfm-scroll';
      p.insertBefore(w, t);
      w.appendChild(t);
    }
  }

  function iniciar() {
    crearBarra();
    actualizar();
    MOVIL.addEventListener ? MOVIL.addEventListener('change', function () { alternar(false); actualizar(); })
                           : MOVIL.addListener(function () { alternar(false); actualizar(); });
    // Las secciones se redibujan solas (sincronización, cambios de pestaña)
    var obs = new MutationObserver(function () {
      clearTimeout(iniciar._t);
      iniciar._t = setTimeout(actualizar, 120);
    });
    obs.observe(document.body, { childList: true, subtree: true });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar);
  else iniciar();
})();
