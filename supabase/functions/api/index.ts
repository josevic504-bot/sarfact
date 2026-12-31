// ============================================================================
// SarFact-VM · Servidor (Supabase Edge Function «api»)
// Mismo contrato que el Apps Script de SarFact HN v6:
//   POST {accion, token, ...}  →  {ok:true, ...} | {ok:false, codigo, error}
// Diferencia principal: multiempresa. Cada sesión pertenece a una empresa y
// toda lectura/escritura se filtra por empresa_id en el servidor.
// Molina Soluciones Digitales
// ============================================================================
import postgres from 'npm:postgres@3.4.5';
import { molina, claveNueva } from './molina.ts';

const sql = postgres(Deno.env.get('SUPABASE_DB_URL')!, { prepare: false, max: 4, idle_timeout: 20 });

const APP = { nombre: 'SarFact-VM', version: '7.30.0', sesionHoras: 12, maxIntentos: 5, bloqueoMinutos: 15, bitacoraMax: 1500 };
const ZONA = 'America/Tegucigalpa';
const MAX_CUERPO = 3_000_000;      // bytes por petición
const MAX_DOC = 400_000;           // bytes por documento

const COLECCIONES: Record<string, string[]> = {
  productos: ['id','codigo','barras','nombre','categoria','costo','precio','precioMayor','preciosLista','isv','stock','stockMin','unidad','desc'],
  clientes: ['id','nombre','rtn','tipo','exento','email','tel','ciudad','depto','dir','tipoPrecio','limiteCredito'],
  facturas: ['id','numero','fecha','clienteId','estado','metodoPago','refPago','montoPagado','vencimiento','clienteExentoSnap',
             'terceraEdad','subtotal','isv','total','usuario','terminal','items','pagos','obs','anuladaPor','anuladaEl','motivoAnulacion',
             'clienteNombre','clienteRtn','tipoDoc','exoOrden','exoConstancia','exoSag','anulacionNumero','anulacionSeq',
             'saldoFavor','saldoFavorDestino','autCredito','creditoAutorizadoPor'],
  compras: ['id','fecha','prodId','prodCodigo','prodNombre','qty','costo','total','proveedor','ref','obs','pago','usuario',
            'proveedorId','proveedorRtn','items','vence','cuentaId','movId','movNumero','seq','numero',
            'caiProveedor','retBase','retTipos','retenido','retencionId','retencionNumero'],
  cuentasPorCobrar: ['id','facturaId','numero','clienteId','clienteNombre','clienteRtn','fechaEmision','fechaVencimiento','totalOriginal','saldo','abonos',
                     'contratoId','contratoNumero'],
  historialArqueos: ['id','turno','fecha','apertura','cierre','cajero','usuario','terminal','fondoInicial','totalIngresos','totalEgresos',
                     'totalEfectivo','totalNoEfectivo','totalFisico','esperado','diferencia','estado','detalle'],
  cotizaciones: ['id','numero','seq','fecha','validaHasta','clienteId','clienteNombre','clienteRtn','items','terceraEdad','exonerada',
                 'obs','estado','facturaId','facturaNumero','total','usuario','anuladaPor','anuladaEl'],
  ajustesInventario: ['id','fecha','ts','prodId','prodCodigo','prodNombre','tipo','qty','motivo','stockAntes','stockDespues','obs','usuario'],
  notasCredito: ['id','numero','fecha','facturaId','facturaNumero','facturaFecha','clienteId','clienteNombre','clienteRtn','motivo','obs',
                 'items','devuelveInventario','reintegro','subtotal','isv15','isv18','exento','total','estado','cai','rangoDesde','rangoHasta',
                 'fechaLimite','usuario','anuladaPor','anuladaEl'],
  guiasRemision: ['id','numero','fecha','fechaTraslado','motivo','facturaId','facturaNumero','destinatarioNombre','destinatarioRtn','partida','llegada',
                  'transportistaNombre','transportistaRtn','vehiculoMarca','vehiculoPlaca','conductorNombre','conductorLicencia','items','obs','estado',
                  'cai','rangoDesde','rangoHasta','fechaLimite','usuario','anuladaPor','anuladaEl','motivoAnulacion'],
  contratos: ['id','numero','seq','fecha','facturaId','facturaNumero','facturaFecha','clienteId','clienteNombre','clienteRtn','clienteTel',
              'clienteDir','items','precioContado','prima','primaMetodo','financiado','tasaMensual','metodo','frecuencia','nCuotas',
              'primeraCuota','moraPct','diasGracia','cuotas','totalInteres','totalPagar','cuota','pagos','fiador','obs','estado','usuario',
              'anuladoPor','anuladoEl'],
  proveedores: ['id','nombre','rtn','contacto','tel','email','dir','obs','diasCredito','retencionId','activo'],
  ordenesCompra: ['id','numero','seq','fecha','proveedorId','proveedorNombre','proveedorRtn','fechaEntrega','condicion','obs','items',
                  'subtotal','isv','total','estado','recepciones','usuario','anuladaPor','anuladaEl','cerradaPor','cerradaEl'],
  retenciones: ['id','numero','fecha','proveedorId','proveedorNombre','proveedorRtn','lineas','total','cai','rangoDesde','rangoHasta','fechaLimite',
                'estado','usuario','anuladaPor','anuladaEl'],
  pagosProveedor: ['id','numero','seq','fecha','hora','proveedorId','proveedorNombre','proveedorRtn','monto','metodo','ref','obs','origen','aplicaciones',
                   'estado','usuario','anuladoPor','anuladoEl','cuentaId','movId','movNumero'],
  apartados: ['id','numero','seq','fecha','clienteId','clienteNombre','clienteTel','clienteRtn','items','subtotal','isv','total','fechaLimite','plazos',
              'abonos','obs','estado','facturaId','facturaNumero','devolucion','motivoCancelacion','canceladoPor','canceladoEl','usuario'],
  cuentasBanco: ['id','banco','alias','tipo','numero','moneda','saldoInicial','fechaInicial','chequeInicial','sobregiro','comisionTarjeta','metodos','activa','obs'],
  movBancos: ['id','numero','seq','cuentaId','cuentaDestinoId','fecha','tipo','monto','beneficiario','concepto','categoria','categoriaNombre','ref','chequeNumero',
              'cobros','bruto','comision','origen','origenId','origenNumero','estado','usuario','anuladoPor','anuladoEl','motivoAnulacion'],
  conciliaciones: ['id','numero','seq','cuentaId','fechaCorte','saldoBanco','saldoLibros','movs','circulacion','transito','ajustado','diferencia','obs','estado',
                   'usuario','anuladaPor','anuladaEl'],
  cuentasContables: ['id','codigo','nombre','tipo','naturaleza','nivel','padre','movimiento','activa','descripcion','usuario'],
  partidas: ['id','numero','seq','fecha','periodo','tipo','claves','origen','origenNumero','concepto','lineas','totalDebe','totalHaber','estado','usuario',
             'anuladaPor','anuladaEl','motivoAnulacion'],
  gastos: ['id','numero','seq','tipo','fecha','hora','concepto','categoria','categoriaNombre','monto','origen','metodo','ref','cuentaId','movId','movNumero',
           'conFactura','proveedorNombre','proveedorRtn','factura','cai','exento','grav15','grav18','isv15','isv18','creditoFiscal','recibo','obs',
           'estado','usuario','anuladoPor','anuladoEl','motivoAnulacion'],
};

const PERMISOS: Record<string, string[]> = {
  administrador: ['*'],
  auditor: ['ver.dashboard','ver.facturas','ver.inventario','ver.clientes','ver.arqueo','ver.reportes','ver.empresa','ver.usuarios',
            'ver.bitacora','ver.compras','ver.cpc','ver.bancos','ver.contabilidad','ver.gastos','factura.ver.todas','producto.costo.ver','arqueo.ver.todos','reporte.dia',
            'reporte.financiero','reporte.exportar','bitacora.ver','bitacora.exportar','auditoria.observar','datos.backup'],
  facturador2: ['ver.dashboard','ver.facturas','ver.inventario','ver.clientes','ver.arqueo','ver.reportes','ver.compras','ver.cpc','ver.gastos',
                'gasto.crear','gasto.anular','factura.crear','factura.ver.todas','factura.anular','factura.cobrar','factura.descuento','factura.tercera_edad',
                'factura.imprimir','cliente.crear','cliente.editar','producto.editar','producto.costo.ver','compra.crear','cpc.abonar',
                'arqueo.abrir','arqueo.cerrar','arqueo.movimiento','arqueo.ver.todos','reporte.dia','reporte.exportar'],
  facturador: ['ver.dashboard','ver.facturas','ver.inventario','ver.clientes','ver.arqueo','ver.cpc','factura.crear','factura.ver.propias',
               'factura.imprimir','cliente.crear','arqueo.abrir','arqueo.cerrar','arqueo.movimiento','arqueo.ver.propio'],
};

const ROLES_INFO: Record<string, { label: string; color: string; desc: string }> = {
  administrador: { label: 'Administrador', color: '#f59e0b', desc: 'Control total del sistema' },
  auditor:       { label: 'Auditor',       color: '#8b5cf6', desc: 'Lectura total, reportes y bitácora' },
  facturador2:   { label: 'Facturador 2',  color: '#3b82f6', desc: 'Facturación con anulaciones y cobros' },
  facturador:    { label: 'Facturador',    color: '#10b981', desc: 'Punto de venta y arqueo de su turno' },
};

function tienePermiso(rol: string, permiso: string): boolean {
  const lista = PERMISOS[rol];
  if (!lista) return false;
  return lista.some(p => p === '*' || p === permiso || (p.endsWith('.*') && permiso.startsWith(p.slice(0, -1))));
}

// --------------------------------------------------------------- utilidades
type Sesion = {
  token: string; usuarioId: number; usuario: string; nombre: string; rol: string; terminal: number; expiraEl: string;
  empresaId: number; empresaCodigo: string; empresaNombre: string; debeCambiar?: boolean;
};
type P = Record<string, any>;

const hoy = () => new Date().toLocaleDateString('en-CA', { timeZone: ZONA });   // AAAA-MM-DD
const pad8 = (n: number) => String(n).padStart(8, '0');
const n = (v: unknown) => Number(v || 0);
const err = (codigo: string, error: string) => ({ ok: false, codigo, error });
const tokenNuevo = () => crypto.randomUUID().replace(/-/g, '') + crypto.randomUUID().replace(/-/g, '');

// deno-lint-ignore no-explicit-any
function licenciaVigente(e: any) {
  if (e.licencia_estado === 'suspendida') return false;
  if (!e.licencia_vence) return true;
  const v = e.licencia_vence instanceof Date ? e.licencia_vence.toISOString().slice(0, 10) : String(e.licencia_vence).slice(0, 10);
  return v >= hoy();
}
const MSG_PRUEBA = 'Tu prueba gratis terminó. Tus datos siguen guardados: escríbenos por WhatsApp al +504 3313-0265 para activar tu licencia.';
const MSG_LICENCIA = 'La licencia de esta empresa no está vigente. Comunícate con Molina Soluciones Digitales para reactivarla.';

function sesionPublica(s: Sesion) {
  return {
    usuario: s.usuario, nombre: s.nombre, rol: s.rol, terminal: s.terminal, expiraEl: s.expiraEl,
    rolLabel: ROLES_INFO[s.rol]?.label || s.rol, rolColor: ROLES_INFO[s.rol]?.color || '#3b82f6',
    empresa: s.empresaCodigo, empresaNombre: s.empresaNombre,
  };
}

// deno-lint-ignore no-explicit-any
async function bitacora(db: any, s: Partial<Sesion> | null, empresaId: number | null, accion: string, entidad = '', entidadId: unknown = '', detalle = '') {
  try {
    await db`insert into sarfact.bitacora (empresa_id, usuario, rol, terminal, accion, entidad, entidad_id, detalle)
             values (${empresaId}, ${s?.usuario || '—'}, ${s?.rol || '—'}, ${s?.terminal ? String(s.terminal) : ''},
                     ${accion}, ${entidad}, ${entidadId === null || entidadId === undefined ? '' : String(entidadId)},
                     ${String(detalle || '').slice(0, 900)})`;
  } catch (e) { console.error('Bitácora:', e); }   // la bitácora nunca tumba una operación
}

async function validarToken(token: string): Promise<Sesion | { licencia: false } | null> {
  if (!token || typeof token !== 'string' || token.length > 100) return null;
  const r = await sql`
    select s.token, s.expira_el, u.id as usuario_id, u.usuario, u.nombre, u.rol, u.terminal, u.activo, u.debe_cambiar,
           e.id as empresa_id, e.codigo, e.nombre as empresa_nombre, e.licencia_estado, e.licencia_vence
      from sarfact.sesiones s
      join sarfact.usuarios u on u.id = s.usuario_id
      join sarfact.empresas e on e.id = s.empresa_id
     where s.token = ${token} and s.activa and s.expira_el > now()`;
  if (!r.length || !r[0].activo) return null;
  const x = r[0];
  if (!licenciaVigente(x)) return { licencia: false };
  return {
    token: x.token, usuarioId: n(x.usuario_id), usuario: x.usuario, nombre: x.nombre, rol: x.rol, terminal: n(x.terminal) || 1,
    expiraEl: new Date(x.expira_el).toISOString(), empresaId: n(x.empresa_id), empresaCodigo: x.codigo, empresaNombre: x.empresa_nombre,
    debeCambiar: !!x.debe_cambiar,
  };
}

// ------------------------------------------------------------------ acceso
async function accionLogin(p: P) {
  const codigo = String(p.empresa || '').trim().toUpperCase();
  const usuario = String(p.usuario || '').trim().toLowerCase();
  const password = String(p.password || '');
  if (!codigo) return err('DATOS', 'Escribe el código de tu empresa.');
  if (!usuario || !password) return err('DATOS', 'Escribe tu usuario y tu contraseña.');
  const NO = err('CREDENCIALES', 'Código de empresa, usuario o contraseña incorrectos.');

  const emp = await sql`select id, codigo, nombre, licencia_estado, licencia_vence from sarfact.empresas where codigo = ${codigo}`;
  if (!emp.length) return NO;
  const e = emp[0], empresaId = n(e.id);
  if (!licenciaVigente(e)) return err('LICENCIA', e.licencia_estado === 'prueba' ? MSG_PRUEBA : MSG_LICENCIA);

  const us = await sql`select * from sarfact.usuarios where empresa_id = ${empresaId} and lower(usuario) = ${usuario}`;
  if (!us.length) {
    await bitacora(sql, { usuario, rol: '—' }, empresaId, 'LOGIN_FALLIDO', 'usuario', usuario, 'Usuario inexistente');
    return NO;
  }
  const u = us[0];
  if (!u.activo) return err('INACTIVO', 'Esta cuenta está desactivada. Contacta al administrador.');
  if (u.bloqueado_hasta && new Date(u.bloqueado_hasta).getTime() > Date.now()) {
    const min = Math.ceil((new Date(u.bloqueado_hasta).getTime() - Date.now()) / 60000);
    return err('BLOQUEADO', 'Cuenta bloqueada por intentos fallidos. Intenta de nuevo en ' + min + ' min.');
  }

  const [{ ok }] = await sql`select sarfact.sf_clave_ok(${password}, ${u.hash}) as ok`;
  if (!ok) {
    const intentos = n(u.intentos) + 1;
    if (intentos >= APP.maxIntentos) {
      await sql`update sarfact.usuarios set intentos = 0, bloqueado_hasta = now() + make_interval(mins => ${APP.bloqueoMinutos}) where id = ${u.id}`;
    } else {
      await sql`update sarfact.usuarios set intentos = ${intentos} where id = ${u.id}`;
    }
    await bitacora(sql, { usuario: u.usuario, rol: u.rol }, empresaId, 'LOGIN_FALLIDO', 'usuario', u.usuario, 'Intento ' + intentos + ' de ' + APP.maxIntentos);
    return NO;
  }

  await sql`update sarfact.usuarios set intentos = 0, bloqueado_hasta = null, ultimo_acceso_el = now() where id = ${u.id}`;
  await sql`delete from sarfact.sesiones where empresa_id = ${empresaId} and expira_el < now() - interval '1 day'`;
  const token = tokenNuevo();
  const expira = new Date(Date.now() + APP.sesionHoras * 3600_000);
  await sql`insert into sarfact.sesiones (token, empresa_id, usuario_id, expira_el, agente)
            values (${token}, ${empresaId}, ${u.id}, ${expira}, ${String(p.agente || '').slice(0, 120)})`;
  const s: Sesion = {
    token, usuarioId: n(u.id), usuario: u.usuario, nombre: u.nombre, rol: u.rol, terminal: n(u.terminal) || 1,
    expiraEl: expira.toISOString(), empresaId, empresaCodigo: e.codigo, empresaNombre: e.nombre,
  };
  await bitacora(sql, s, empresaId, 'LOGIN', 'usuario', u.usuario, 'Terminal ' + s.terminal);
  return { ok: true, token, sesion: sesionPublica(s), permisos: PERMISOS[s.rol] || [], rolInfo: ROLES_INFO[s.rol], debeCambiar: !!u.debe_cambiar };
}

/** «¿Olvidaste tu contraseña?»: avisa al administrador de la empresa. Responde igual exista o no el usuario. */
async function accionSolicitarClave(p: P) {
  const codigo = String(p.empresa || '').trim().toUpperCase();
  const usuario = String(p.usuario || '').trim().toLowerCase();
  if (!codigo || !usuario) return err('DATOS', 'Escribe el código de tu empresa y tu usuario.');
  const LISTO = { ok: true, mensaje: 'Listo. Si los datos son correctos, el administrador de tu empresa ya recibió el aviso. Cuando te dé la clave temporal, entra con ella y crea tu contraseña nueva.' };
  const r = await sql`select u.id, u.usuario, u.rol, e.id as empresa_id from sarfact.usuarios u join sarfact.empresas e on e.id = u.empresa_id
                       where e.codigo = ${codigo} and lower(u.usuario) = ${usuario} and u.activo`;
  if (!r.length) return LISTO;
  const u = r[0], empresaId = n(u.empresa_id);
  const [{ c }] = await sql`select count(*)::int as c from sarfact.solicitudes_clave where empresa_id = ${empresaId} and creado_el > now() - interval '1 hour'`;
  if (c >= 20) return LISTO;   // freno contra abusos
  const ya = await sql`select 1 from sarfact.solicitudes_clave where usuario_id = ${u.id} and estado = 'pendiente'`;
  if (!ya.length) {
    await sql`insert into sarfact.solicitudes_clave (empresa_id, usuario_id) values (${empresaId}, ${u.id})`;
    await bitacora(sql, { usuario: u.usuario, rol: u.rol }, empresaId, 'SOLICITUD_CLAVE', 'usuario', u.usuario, 'Pidió restablecer su contraseña');
  }
  return LISTO;
}

// ------------------------------------------------- prueba gratis (autoservicio)
const PRUEBA_DIAS = 15, PRUEBA_POR_IP = 3, PRUEBA_POR_DIA = 60;
const sinAcentos = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '');
/** Código de empresa a partir del nombre del negocio: «Ferretería El Roble» → FERRETERIA-ROBLE */
function codigoDeNombre(nombre: string) {
  const vacias = new Set(['EL', 'LA', 'LOS', 'LAS', 'DE', 'DEL', 'Y', 'S', 'A', 'R', 'L', 'DE', 'SA', 'SRL', 'CV']);
  const pal = sinAcentos(nombre).toUpperCase().replace(/[^A-Z0-9 ]/g, ' ').split(/\s+/).filter(w => w && !vacias.has(w));
  let c = '';
  for (const w of pal) { const n = c ? c + '-' + w : w; if (n.length > 20) break; c = n; }
  if (!c && pal.length) c = pal[0].slice(0, 20);
  return c.length >= 3 ? c : (c + 'EMPRESA').slice(0, 12);
}
async function codigoLibre(db: any, base: string) {
  for (let i = 1; i < 100; i++) {
    const c = i === 1 ? base : (base.slice(0, 26) + '-' + i);
    const [x] = await db`select 1 as y from sarfact.empresas where codigo = ${c}`;
    if (!x) return c;
  }
  return base.slice(0, 20) + '-' + Math.floor(Math.random() * 9000 + 1000);
}
async function hashIp(ip: string) {
  const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('sarfact-vm|' + ip));
  return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
}
/** Sugerencia de código mientras la persona escribe el nombre del negocio. */
async function accionSugerirCodigo(p: P) {
  const nombre = String(p.nombre || '').trim().slice(0, 120), propio = String(p.codigo || '').trim().toUpperCase();
  if (propio) {
    if (!/^[A-Z0-9-]{3,30}$/.test(propio)) return { ok: true, codigo: propio, libre: false, motivo: 'Usa de 3 a 30 letras, números o guiones.' };
    const [x] = await sql`select 1 as y from sarfact.empresas where codigo = ${propio}`;
    return { ok: true, codigo: propio, libre: !x, motivo: x ? 'Ese código ya está en uso.' : '' };
  }
  if (nombre.length < 3) return { ok: true, codigo: '', libre: false };
  return { ok: true, codigo: await codigoLibre(sql, codigoDeNombre(nombre)), libre: true };
}
/** Crea una empresa de prueba con su administrador y abre la sesión. */
async function accionRegistroPrueba(p: P) {
  const NO = (m: string) => err('DATOS', m);
  if (String(p.web || '').trim()) return NO('No se pudo completar el registro.');            // campo trampa para robots
  if (!(n(p.t) >= 3000)) return NO('Revisa los datos y vuelve a tocar «Crear mi cuenta».');   // formulario llenado en menos de 3 s
  const negocio = String(p.negocio || '').trim().replace(/\s+/g, ' ').slice(0, 120), contacto = String(p.contacto || '').trim().replace(/\s+/g, ' ').slice(0, 80);
  let wa = String(p.whatsapp || '').replace(/\D/g, ''); if (wa.length === 11 && wa.startsWith('504')) wa = wa.slice(3);
  const correo = String(p.correo || '').trim().toLowerCase().slice(0, 120), clave = String(p.password || '');
  if (negocio.length < 3) return NO('Escribe el nombre de tu negocio.');
  if (contacto.length < 3) return NO('Escribe tu nombre.');
  if (!/^[2-9]\d{7}$/.test(wa)) return NO('Escribe un número de WhatsApp de Honduras de 8 dígitos.');
  if (correo && !/^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(correo)) return NO('Revisa el correo.');
  if (clave.length < 8) return NO('La contraseña debe tener al menos 8 caracteres.');
  if (!p.acepta) return NO('Debes aceptar los términos de uso y la política de privacidad.');
  let codigo = String(p.codigo || '').trim().toUpperCase();
  if (codigo && !/^[A-Z0-9-]{3,30}$/.test(codigo)) return NO('El código de empresa debe tener de 3 a 30 letras, números o guiones.');
  const ipHash = await hashIp(String(p._ip || 'sin-ip'));

  return await sql.begin(async (tx: any) => {
    await tx`select pg_advisory_xact_lock(hashtext('sarfact-registro-prueba'))`;   // un registro a la vez
    const [{ porIp }] = await tx`select count(*)::int as "porIp" from sarfact.registros_prueba where ip_hash = ${ipHash} and creado_el > now() - interval '24 hours'`;
    if (porIp >= PRUEBA_POR_IP) return NO('Ya se crearon varias cuentas de prueba desde esta conexión hoy. Escríbenos por WhatsApp y te ayudamos.');
    const [{ hoyN }] = await tx`select count(*)::int as "hoyN" from sarfact.registros_prueba where creado_el > now() - interval '24 hours'`;
    if (hoyN >= PRUEBA_POR_DIA) return NO('Hoy recibimos muchos registros. Intenta mañana o escríbenos por WhatsApp.');
    const [ya] = await tx`select r.codigo from sarfact.registros_prueba r where r.whatsapp = ${wa} limit 1`;
    if (ya) return NO('Ese WhatsApp ya tiene una cuenta de prueba (código ' + ya.codigo + '). Si olvidaste tus datos, escríbenos por WhatsApp.');
    if (codigo) { const [x] = await tx`select 1 as y from sarfact.empresas where codigo = ${codigo}`; if (x) return NO('El código ' + codigo + ' ya está en uso. Elige otro.'); }
    else codigo = await codigoLibre(tx, codigoDeNombre(negocio));

    const vence = sumarDiasUTC(hoy(), PRUEBA_DIAS), tel = wa.slice(0, 4) + '-' + wa.slice(4);
    const datos = { nombre: negocio, tel, email: correo, modoFacturacion: 'interno' };
    const [e] = await tx`insert into sarfact.empresas (codigo, nombre, datos, licencia_estado, licencia_vence, licencia_plan, contacto, telefono, notas)
                         values (${codigo}, ${negocio}, ${sql.json(datos)}, 'prueba', ${vence}::date, 'Prueba web', ${contacto}, ${tel},
                                 ${'Se registró desde la página el ' + hoy() + (correo ? ' · ' + correo : '')}) returning id`;
    const empresaId = n(e.id);
    const [u] = await tx`insert into sarfact.usuarios (empresa_id, usuario, nombre, rol, terminal, hash, pin)
                         values (${empresaId}, 'admin', ${contacto}, 'administrador', 1, sarfact.sf_hash(${clave}), '') returning id`;
    await tx`insert into sarfact.registros_prueba (ip_hash, whatsapp, correo, empresa_id, codigo) values (${ipHash}, ${wa}, ${correo || null}, ${empresaId}, ${codigo})`;
    const token = tokenNuevo(), expira = new Date(Date.now() + APP.sesionHoras * 3600_000);
    await tx`insert into sarfact.sesiones (token, empresa_id, usuario_id, expira_el, agente)
             values (${token}, ${empresaId}, ${u.id}, ${expira}, ${String(p.agente || '').slice(0, 120)})`;
    await tx`update sarfact.usuarios set ultimo_acceso_el = now() where id = ${u.id}`;
    const s: Sesion = { token, usuarioId: n(u.id), usuario: 'admin', nombre: contacto, rol: 'administrador', terminal: 1,
                        expiraEl: expira.toISOString(), empresaId, empresaCodigo: codigo, empresaNombre: negocio };
    await bitacora(tx, s, empresaId, 'REGISTRO_PRUEBA', 'empresa', codigo, negocio + ' · ' + contacto + ' · WhatsApp ' + tel + ' · prueba hasta ' + vence);
    return { ok: true, token, codigo, usuario: 'admin', vence, sesion: sesionPublica(s), permisos: PERMISOS[s.rol] || [] };
  });
}

async function accionSolicitudesClave(_p: P, s: Sesion) {
  const r = await sql`select sc.id, sc.creado_el, u.usuario, u.nombre, u.rol from sarfact.solicitudes_clave sc
                        join sarfact.usuarios u on u.id = sc.usuario_id
                       where sc.empresa_id = ${s.empresaId} and sc.estado = 'pendiente' and sc.usuario_id <> ${s.usuarioId}
                       order by sc.creado_el`;
  return { ok: true, solicitudes: r.map((x: P) => ({ id: n(x.id), usuario: x.usuario, nombre: x.nombre, rol: x.rol,
    rolLabel: ROLES_INFO[x.rol]?.label || x.rol, fecha: new Date(x.creado_el).toISOString() })) };
}

async function accionAtenderSolicitud(p: P, s: Sesion) {
  const id = n(p.id);
  const [sc] = await sql`select sc.id, sc.usuario_id, u.usuario, u.nombre from sarfact.solicitudes_clave sc join sarfact.usuarios u on u.id = sc.usuario_id
                          where sc.id = ${id} and sc.empresa_id = ${s.empresaId} and sc.estado = 'pendiente'`;
  if (!sc) return err('DATOS', 'Esa solicitud ya fue atendida.');
  if (n(sc.usuario_id) === s.usuarioId) return err('DATOS', 'No puedes atender tu propia solicitud.');
  if (!p.generar) {
    await sql`update sarfact.solicitudes_clave set estado = 'descartada', atendida_por = ${s.usuario}, atendida_el = now() where id = ${id}`;
    await bitacora(sql, s, s.empresaId, 'SOLICITUD_CLAVE_DESCARTADA', 'usuario', sc.usuario);
    return { ok: true };
  }
  const clave = claveNueva();
  await sql`update sarfact.usuarios set hash = sarfact.sf_hash(${clave}), intentos = 0, bloqueado_hasta = null, debe_cambiar = true where id = ${sc.usuario_id}`;
  await sql`update sarfact.sesiones set activa = false where usuario_id = ${sc.usuario_id}`;
  await sql`update sarfact.solicitudes_clave set estado = 'atendida', atendida_por = ${s.usuario}, atendida_el = now()
             where usuario_id = ${sc.usuario_id} and estado = 'pendiente'`;
  await bitacora(sql, s, s.empresaId, 'CLAVE_TEMPORAL', 'usuario', sc.usuario, 'Clave temporal generada por solicitud');
  return { ok: true, clave, usuario: sc.usuario, nombre: sc.nombre };
}

async function accionLogout(_p: P, s: Sesion) {
  await sql`update sarfact.sesiones set activa = false where token = ${s.token}`;
  await bitacora(sql, s, s.empresaId, 'LOGOUT', 'usuario', s.usuario);
  return { ok: true };
}

async function accionCambiarPassword(p: P, s: Sesion) {
  const actual = String(p.actual || ''), nueva = String(p.nueva || '');
  if (nueva.length < 6) return err('DATOS', 'La nueva contraseña debe tener al menos 6 caracteres.');
  const [u] = await sql`select hash from sarfact.usuarios where id = ${s.usuarioId} and empresa_id = ${s.empresaId}`;
  if (!u) return err('DATOS', 'Usuario no encontrado.');
  const [{ ok }] = await sql`select sarfact.sf_clave_ok(${actual}, ${u.hash}) as ok`;
  if (!ok) return err('DATOS', 'La contraseña actual no coincide.');
  if (nueva === actual) return err('DATOS', 'La contraseña nueva debe ser distinta de la actual.');
  await sql`update sarfact.usuarios set hash = sarfact.sf_hash(${nueva}), debe_cambiar = false where id = ${s.usuarioId}`;
  await bitacora(sql, s, s.empresaId, 'PASSWORD_CAMBIADA', 'usuario', s.usuario);
  return { ok: true };
}

// -------------------------------------------------------------------- datos
function filtrarPorRol(col: string, filas: P[], s: Sesion) {
  if ((col === 'movBancos' || col === 'conciliaciones') && !tienePermiso(s.rol, 'ver.bancos')) return [];
  if (col === 'partidas' && !tienePermiso(s.rol, 'ver.contabilidad')) return [];
  if (col === 'gastos' && !tienePermiso(s.rol, 'ver.gastos')) return [];
  if (col === 'cuentasBanco' && !tienePermiso(s.rol, 'ver.bancos')) filas = filas.map(r => ({ id: r.id, banco: r.banco, alias: r.alias, numero: r.numero, tipo: r.tipo, moneda: r.moneda, activa: r.activa, metodos: r.metodos }));
  if ((col === 'facturas' || col === 'cotizaciones') && !tienePermiso(s.rol, 'factura.ver.todas')) filas = filas.filter(f => String(f.usuario) === String(s.usuario));
  if (col === 'historialArqueos' && !tienePermiso(s.rol, 'arqueo.ver.todos')) filas = filas.filter(a => String(a.usuario) === String(s.usuario));
  if (col === 'productos' && !tienePermiso(s.rol, 'producto.costo.ver')) filas = filas.map(r => ({ ...r, costo: 0 }));
  return filas;
}

function siguienteId(lista: P[], terminal: number) {
  const base = terminal * 1_000_000;
  let max = base;
  for (const r of lista) { const id = n(r.id); if (id > base && id < base + 1_000_000 && id > max) max = id; }
  return max + 1;
}

function turnoVacio() {
  return {
    turno: 0, apertura: null, cajero: '', cajeroId: null, fondoInicial: 0, turnoCerrado: true,
    billetes: { 500: 0, 200: 0, 100: 0, 50: 0, 20: 0, 10: 0, 5: 0, 2: 0, 1: 0 }, monedas: { 0.5: 0, 0.2: 0, 0.1: 0, 0.05: 0 },
    noEfectivo: {}, movimientos: [], nextMovId: 1,
  };
}

async function accionBootstrap(_p: P, s: Sesion) {
  const [e] = await sql`select * from sarfact.empresas where id = ${s.empresaId}`;
  const docs = await sql`select col, id, doc from sarfact.documentos where empresa_id = ${s.empresaId} and not deleted order by id`;
  const data: P = {};
  for (const col of Object.keys(COLECCIONES)) data[col] = [];
  for (const d of docs) data[d.col].push({ ...d.doc, id: n(d.id) });
  for (const col of Object.keys(COLECCIONES)) data[col] = filtrarPorRol(col, data[col], s);

  // Último id usado por esta terminal en cada colección, también en documentos que este usuario no puede ver
  const t = s.terminal, idsBase: P = {};
  for (const x of await sql`select col, max(id)::bigint as m from sarfact.documentos where empresa_id = ${s.empresaId}
                             and id > ${t * 1_000_000} and id < ${(t + 1) * 1_000_000} group by col`) idsBase[x.col] = n(x.m);
  data.nextProdId = siguienteId(data.productos, t);
  data.nextCliId = siguienteId(data.clientes, t);
  data.nextFacturaId = Math.max(siguienteId(data.facturas, t), n(idsBase.facturas) + 1);
  data.nextCompraId = siguienteId(data.compras, t);
  data.nextCPCId = siguienteId(data.cuentasPorCobrar, t);
  data.empresa = e.datos || {};
  const [yo] = await sql`select pin from sarfact.usuarios where id = ${s.usuarioId}`;
  data.seguridad = { pin: yo ? String(yo.pin || '') : '', adminPass: '' };
  data.nextFacturaNum = n(e.correlativo_siguiente) || 1;
  const tur = await sql`select datos from sarfact.turnos where empresa_id = ${s.empresaId} and usuario = ${s.usuario} and estado = 'abierto'`;
  data.arqueoActual = tur.length ? tur[0].datos : turnoVacio();

  let solicitudesClave = 0;
  if (tienePermiso(s.rol, 'usuario.editar')) {
    const [{ c }] = await sql`select count(*)::int as c from sarfact.solicitudes_clave
                               where empresa_id = ${s.empresaId} and estado = 'pendiente' and usuario_id <> ${s.usuarioId}`;
    solicitudesClave = c;
  }
  await bitacora(sql, s, s.empresaId, 'CARGA_DATOS', 'sistema', '', 'rev ' + e.rev);
  return {
    solicitudesClave, idsBase,
    ok: true, rev: n(e.rev), data, sesion: sesionPublica(s), permisos: PERMISOS[s.rol] || [], roles: ROLES_INFO,
    fiscal: {
      prefijo: e.correlativo_prefijo, siguiente: n(e.correlativo_siguiente) || 1, hasta: n(e.correlativo_hasta),
      cai: String(e.datos?.cai || ''), fechaLimite: String(e.datos?.fechaLimite || ''),
    },
    licencia: { estado: e.licencia_estado, vence: e.licencia_vence ? new Date(e.licencia_vence).toISOString().slice(0, 10) : null },
  };
}

function soloCambioStock(previo: P, doc: P) {
  return COLECCIONES.productos.every(c => c === 'stock' || c === 'id' ||
    JSON.stringify(previo[c] ?? '') === JSON.stringify(doc[c] ?? ''));
}

function permisoDeOperacion(col: string, op: string, previo: P | null, doc: P) {
  if (op === 'delete') {
    return ({ facturas: 'factura.eliminar', productos: 'producto.eliminar', clientes: 'cliente.eliminar', compras: 'compra.eliminar',
              cuentasPorCobrar: 'cpc.eliminar', historialArqueos: 'arqueo.eliminar', cotizaciones: 'factura.anular',
              ajustesInventario: 'datos.borrar', notasCredito: 'datos.borrar', contratos: 'datos.borrar',
              proveedores: 'datos.borrar', ordenesCompra: 'datos.borrar', retenciones: 'datos.borrar', pagosProveedor: 'datos.borrar', apartados: 'datos.borrar',
              cuentasBanco: 'datos.borrar', movBancos: 'datos.borrar', conciliaciones: 'datos.borrar', cuentasContables: 'conta.config', partidas: 'datos.borrar' } as P)[col] || 'datos.borrar';
  }
  switch (col) {
    case 'facturas':
      if (!previo) return 'factura.crear';
      if (previo.estado !== doc.estado && doc.estado === 'cancelada') return 'factura.anular';
      if (previo.estado !== doc.estado && doc.estado === 'pagada') return 'factura.cobrar';
      return 'factura.editar';
    case 'productos':
      if (!previo) return 'producto.crear';
      if (soloCambioStock(previo, doc)) return 'factura.crear';     // descuento de inventario al vender
      return 'producto.editar';
    case 'clientes': return previo ? 'cliente.editar' : 'cliente.crear';
    case 'compras': return 'compra.crear';
    case 'cuentasPorCobrar': return previo ? 'cpc.abonar' : 'factura.crear';
    case 'historialArqueos': return 'arqueo.cerrar';
    case 'cotizaciones': return 'factura.crear';
    case 'ajustesInventario': return previo ? 'datos.borrar' : 'producto.editar';   // un ajuste no se edita: se hace otro
    case 'notasCredito': return 'factura.anular';
    case 'guiasRemision': return previo ? 'factura.anular' : 'factura.crear';
    case 'contratos':
      if (previo && previo.estado !== 'anulado' && doc.estado === 'anulado') return 'factura.anular';
      return 'cpc.abonar';
    case 'proveedores': return 'compra.crear';
    case 'retenciones':
      if (previo && previo.estado !== 'anulada' && doc.estado === 'anulada') return 'factura.anular';
      return 'compra.crear';
    case 'pagosProveedor':
      if (previo && previo.estado !== 'anulado' && doc.estado === 'anulado') return 'factura.anular';
      return 'compra.crear';
    case 'gastos':
      if (previo && previo.estado !== 'anulado' && doc.estado === 'anulado') return 'gasto.anular';
      return 'gasto.crear';
    case 'cuentasBanco': return 'banco.config';
    case 'movBancos': return 'banco.mover';
    case 'conciliaciones': return 'banco.conciliar';
    case 'cuentasContables': return 'conta.config';
    case 'partidas': return 'conta.partidas';
    case 'apartados':
      if (previo && previo.estado !== 'cancelado' && doc.estado === 'cancelado') return 'factura.anular';
      if (previo && doc.fechaLimite && doc.fechaLimite !== previo.fechaLimite) return 'factura.anular';
      return 'factura.crear';
    case 'ordenesCompra':
      if (previo && previo.estado !== 'anulada' && doc.estado === 'anulada') return 'factura.anular';
      return 'compra.crear';
  }
  return 'datos.escribir';
}

function resumenDoc(col: string, d: P) {
  if (col === 'facturas') return (d.numero || '') + ' · ' + (d.estado || '') + ' · L ' + (d.total || 0);
  if (col === 'productos') return (d.codigo || '') + ' · ' + (d.nombre || '') + ' · stock ' + d.stock;
  if (col === 'clientes') return (d.nombre || '') + ' · RTN ' + (d.rtn || '');
  if (col === 'compras') return (d.numero ? d.numero + ' · ' + (d.proveedor || '') + ' · ' + (d.pago === 'caja' ? 'efectivo' : d.pago) + ' · ' : '') + (d.prodNombre || '') + ' · L ' + (d.total || 0);
  if (col === 'cuentasPorCobrar') return (d.numero || '') + ' · saldo L ' + (d.saldo || 0);
  if (col === 'cotizaciones') return (d.numero || '') + ' · ' + (d.estado || '') + ' · L ' + (d.total || 0);
  if (col === 'ajustesInventario') return (d.prodNombre || '') + ' · ' + (d.tipo === 'entrada' ? '+' : '-') + (d.qty || 0) + ' · ' + (d.motivo || '') + ' · stock ' + (d.stockAntes ?? '') + '→' + (d.stockDespues ?? '');
  if (col === 'historialArqueos') return 'Turno ' + (d.turno || '') + ' · dif L ' + (d.diferencia || 0);
  if (col === 'notasCredito') return (d.numero || '') + ' · factura ' + (d.facturaNumero || '') + ' · ' + (d.estado || '') + ' · L ' + (d.total || 0);
  if (col === 'guiasRemision') return (d.numero || '') + ' · ' + (d.motivo || '') + ' · ' + (d.destinatarioNombre || '') + ' · placa ' + (d.vehiculoPlaca || '') + ' · ' + (d.estado || '');
  if (col === 'retenciones') return (d.numero || '') + ' · ' + (d.proveedorNombre || '') + ' · ' + [...new Set((d.lineas || []).map((l: P) => l.facturaProveedor))].join(', ') + ' · L ' + (d.total || 0) + ' · ' + (d.estado || '');
  if (col === 'pagosProveedor') return (d.numero || '') + ' · ' + (d.proveedorNombre || '') + ' · L ' + (d.monto || 0) + ' · ' + (d.metodo || '') + (d.ref ? ' ' + d.ref : '') + ' · ' + (d.aplicaciones || []).map((a: P) => a.facturaProveedor + ' L ' + a.monto).join(', ') + ' · ' + (d.estado || '');
  if (col === 'apartados') return (d.numero || '') + ' · ' + (d.clienteNombre || '') + ' · total L ' + (d.total || 0) + ' · abonado L ' + r2c((d.abonos || []).reduce((x: number, a: P) => x + n(a.monto), 0)) + ' · vence ' + (d.fechaLimite || '') + ' · ' + (d.estado || '');
  if (col === 'gastos') return (d.numero || '') + ' · ' + (d.tipo === 'reposicion' ? 'Reposición de caja chica' : (d.concepto || '')) + ' · L ' + n(d.monto).toFixed(2) + ' · ' + (ORIGEN_GASTO[d.origen] || '') + (d.factura ? ' · factura ' + d.factura : '') + ' · ' + (d.estado || '');
  if (col === 'cuentasBanco') return (d.banco || '') + ' · ' + (d.alias || '') + ' · ' + (d.numero || '') + ' · ' + (d.moneda || '') + (d.activa === false ? ' · inactiva' : '');
  if (col === 'movBancos') return (d.numero || '') + ' · ' + (d.tipo || '') + (d.chequeNumero ? ' #' + d.chequeNumero : '') + ' · L ' + (d.monto || 0) + ' · ' + (d.beneficiario || d.concepto || '') + ' · ' + (d.estado || '');
  if (col === 'conciliaciones') return (d.numero || '') + ' · corte ' + (d.fechaCorte || '') + ' · banco ' + (d.saldoBanco || 0) + ' · diferencia ' + (d.diferencia || 0) + ' · ' + (d.estado || '');
  if (col === 'cuentasContables') return (d.codigo || '') + ' · ' + (d.nombre || '') + ' · ' + (d.tipo || '') + (d.movimiento ? ' · de movimiento' : ' · de grupo') + (d.activa === false ? ' · inactiva' : '');
  if (col === 'partidas') return (d.numero || '') + ' · ' + (d.fecha || '') + ' · ' + String(d.concepto || '').slice(0, 120) + ' · L ' + (d.totalDebe || 0) + ((d.claves || []).length > 1 ? ' · ' + d.claves.length + ' documentos' : '') + ' · ' + (d.estado || '');
  if (col === 'proveedores') return (d.nombre || '') + (d.rtn ? ' · RTN ' + d.rtn : '');
  if (col === 'ordenesCompra') return (d.numero || '') + ' · ' + (d.proveedorNombre || '') + ' · ' + (d.estado || '') + ' · L ' + (d.total || 0);
  if (col === 'contratos') return (d.numero || '') + ' · factura ' + (d.facturaNumero || '') + ' · ' + (d.nCuotas || 0) + ' cuotas de L ' + (d.cuota || 0) + ' · ' + (d.tasaMensual || 0) + '% mensual · ' + (d.estado || '');
  return '';
}

/** Deja en el documento solo los campos conocidos de su colección. */
function limpiar(col: string, doc: P) {
  const out: P = {};
  for (const c of COLECCIONES[col]) if (doc[c] !== undefined) out[c] = doc[c];
  return out;
}

async function accionSync(p: P, s: Sesion) {
  const ops: P[] = Array.isArray(p.ops) ? p.ops.slice(0, 2000) : [];
  const aplicadas: P[] = [], rechazadas: P[] = [];
  const caidas = new Map<number, string>();        // facturas rechazadas en este envío: lo que dependía de ellas tampoco entra
  const devolver = new Map<number, number>();      // unidades por producto que movió un documento rechazado
  const mover = (items: P[], signo: number) => { for (const it of items || []) { const k = n(it?.prodId); if (k) devolver.set(k, (devolver.get(k) || 0) + signo * n(it.qty)); } };
  // Las existencias van al final: así se sabe qué ventas, compras o ajustes no entraron y su cantidad no se aplica
  const prodCaidos = new Set<number>();   // productos nuevos que no se guardaron
  const esStock = (o: P) => o?.col === 'productos' && o.op !== 'delete' && o.doc?.stockBase !== undefined;
  // Las compras van después de lo demás: su proveedor o sus productos pueden venir recién creados en este mismo envío
  const turnoDe = (o: P) => (esStock(o) ? 2 : o?.col === 'compras' ? 1 : 0);
  ops.sort((a, b) => turnoDe(a) - turnoDe(b));

  if (ops.length) {
    await sql.begin(async (tx: any) => {
      const [e] = await tx`select rev, datos from sarfact.empresas where id = ${s.empresaId} for update`;   // serializa por empresa
      const rev = n(e.rev) + 1;
      const cobros = await revisarCobros(tx, s, ops, String(e.datos?.periodoCerradoHasta || ''));   // un recibo entra completo o no entra
      let vistos = 0;
      // Anota lo que movía un documento que se acaba de rechazar (antes de pasar al siguiente)
      const revisarRechazos = async () => {
        for (; vistos < rechazadas.length; vistos++) {
          const { col, id } = rechazadas[vistos].op || {};
          if (!['facturas', 'compras', 'ajustesInventario'].includes(col) || !id) continue;
          const d = ops.find((x: P) => x?.col === col && x.op !== 'delete' && n(x.doc?.id) === id)?.doc;
          if (!d) continue;
          const [ya] = await tx`select doc from sarfact.documentos where empresa_id = ${s.empresaId} and col = ${col} and id = ${id} and not deleted`;
          const otra = col === 'facturas' && ya && String(ya.doc.numero || '') !== String(d.numero || '');   // mismo id, otra factura
          if (col === 'facturas') {
            caidas.set(id, String(d.numero || ''));
            if (!ya || otra) { if (d.estado !== 'cancelada') mover(d.items, 1); }
            else if (d.estado === 'cancelada' && ya.doc.estado !== 'cancelada') mover(ya.doc.items, -1);
          } else if (!ya) mover(col === 'compras' && Array.isArray(d.items) ? d.items : [d], col === 'compras' || d.tipo === 'entrada' ? -1 : 1);
        }
      };
      for (const o of ops) {
        await revisarRechazos();
        const col = String(o?.col || '');
        if (!COLECCIONES[col]) { rechazadas.push({ op: { col }, motivo: 'Colección desconocida' }); continue; }
        const docIn = (o.doc && typeof o.doc === 'object' && !Array.isArray(o.doc)) ? o.doc : {};
        const id = n(docIn.id || o.id);
        if (!Number.isSafeInteger(id) || id <= 0) { rechazadas.push({ op: { col }, motivo: 'Registro sin id' }); continue; }
        if (JSON.stringify(docIn).length > MAX_DOC) { rechazadas.push({ op: { col, id }, motivo: 'Documento demasiado grande' }); continue; }

        const prev = await tx`select doc, deleted from sarfact.documentos where empresa_id = ${s.empresaId} and col = ${col} and id = ${id}`;
        const previo: P | null = prev.length && !prev[0].deleted ? prev[0].doc : null;
        const borrar = o.op === 'delete';
        if (borrar && !previo) { aplicadas.push({ col, id, op: 'delete' }); continue; }
        // Una factura emitida no se borra nunca: solo se anula (queda en la numeración fiscal)
        if (borrar && col === 'facturas') {
          rechazadas.push({ op: { col, id }, motivo: 'Las facturas no se pueden borrar: anúlala con un motivo.' });
          await bitacora(tx, s, s.empresaId, 'RECHAZO_BORRAR_FACTURA', col, id, String(previo!.numero || ''));
          continue;
        }

        if (borrar && col === 'cuentasContables') {
          const [hijo] = await tx`select doc->>'codigo' as c from sarfact.documentos where empresa_id = ${s.empresaId} and col = 'cuentasContables' and not deleted
                                   and doc->>'padre' = ${String(previo!.codigo || '')} limit 1`;
          if (hijo) { rechazadas.push({ op: { col, id }, motivo: 'La cuenta ' + previo!.codigo + ' tiene subcuentas: elimínalas primero.' }); continue; }
        }
        const doc = limpiar(col, docIn);
        doc.id = id;
        // Lo que nació de una factura rechazada en este mismo envío no se guarda suelto
        const deFactura = n(docIn.facturaId);
        if (!borrar && deFactura && caidas.has(deFactura) && ['cuentasPorCobrar', 'cotizaciones', 'apartados'].includes(col)) {
          rechazadas.push({ op: { col, id }, motivo: 'La factura ' + caidas.get(deFactura) + ' no se guardó.', codigo: 'DEPENDE' }); continue;
        }
        // Período cerrado: no se crean, anulan ni borran documentos con fecha en un mes ya cerrado
        const cerrado = String(e.datos?.periodoCerradoHasta || '');
        if (cerrado && FECHA_DOC[col]) {
          const fNueva = String(doc[FECHA_DOC[col]] || ''), fPrev = previo ? String(previo[FECHA_DOC[col]] || '') : '';
          const enCerrado = (f: string) => /^\d{4}-\d{2}/.test(f) && f.slice(0, 7) <= cerrado;
          const anula = previo && ['anulada', 'anulado', 'cancelada'].includes(String(doc.estado)) && previo.estado !== doc.estado;
          if ((!previo && !borrar && enCerrado(fNueva)) || ((borrar || anula) && enCerrado(fPrev))) {
            rechazadas.push({ op: { col, id }, motivo: 'El período hasta ' + cerrado + ' está cerrado: no se pueden registrar, anular ni borrar documentos de esas fechas.' });
            continue;
          }
        }
        // Precios fijos por lista de precios: solo números positivos con id de lista corto
        if (col === 'productos' && !borrar && doc.preciosLista !== undefined) {
          const pl: P = {};
          if (doc.preciosLista && typeof doc.preciosLista === 'object' && !Array.isArray(doc.preciosLista))
            for (const [k, v] of Object.entries(doc.preciosLista).slice(0, 30)) if (/^[a-z0-9]{1,20}$/i.test(k) && n(v) > 0) pl[k] = r2(n(v));
          if (Object.keys(pl).length) doc.preciosLista = pl; else delete doc.preciosLista;
        }
        // Código de producto: se escribe una sola vez y no se repite en la empresa
        if (col === 'productos' && !borrar) {
          const fijo = String(previo?.codigo || '').trim();
          if (fijo) doc.codigo = previo!.codigo;
          else if (!previo || String(doc.codigo || '').trim()) {   // uno anterior sin código sigue igual hasta que se edite su ficha
            const r = await codigoProductoNuevo(tx, s, String(doc.codigo || '').trim().slice(0, 60), id);
            if (r.motivo) { rechazadas.push({ op: { col, id }, motivo: r.motivo }); if (!previo) prodCaidos.add(id); continue; }
            doc.codigo = r.codigo;
          }
        }
        if (!borrar && !previo && col === 'ajustesInventario' && prodCaidos.has(n(doc.prodId))) {
          rechazadas.push({ op: { col, id }, motivo: 'El producto no se guardó.', codigo: 'DEPENDE' }); continue;
        }
        // Existencias: el navegador manda el stock que vio (stockBase) y el nuevo; aquí se aplica solo la diferencia
        // sobre el stock real, así dos cajas que venden a la vez no se pisan.
        if (col === 'productos' && !borrar && previo && docIn.stockBase !== undefined && docIn.stockBase !== '' && Number.isFinite(Number(docIn.stockBase))) {
          const delta = n(doc.stock) - Number(docIn.stockBase) + (p.atomico ? (devolver.get(id) || 0) : 0);
          doc.stock = Math.round((n(previo.stock) + delta) * 1000) / 1000;
        }
        // Quien no ve el costo lo recibe en 0: se conserva el costo real guardado
        if (col === 'productos' && !tienePermiso(s.rol, 'producto.costo.ver')) doc.costo = previo ? previo.costo : 0;
        const permiso = permisoDeOperacion(col, borrar ? 'delete' : 'upsert', previo, doc);
        if (!tienePermiso(s.rol, permiso)) {
          rechazadas.push({ op: { col, op: o.op, id }, motivo: 'Sin permiso: ' + permiso });
          await bitacora(tx, s, s.empresaId, 'RECHAZO_PERMISO', col, id, 'Requiere ' + permiso);
          continue;
        }

        // Sellos de auditoría: el servidor decide quién emitió y quién anuló
        if (col === 'facturas') {
          const [motivoF, codigoF] = await validarFactura(tx, s, previo, doc, id);
          if (motivoF) {
            rechazadas.push({ op: { col, id }, motivo: motivoF, codigo: codigoF || '' });
            await bitacora(tx, s, s.empresaId, 'RECHAZO_FACTURA', col, id, motivoF);
            continue;
          }
          if (previo) {
            for (const k of ['autCredito', 'creditoAutorizadoPor']) if (previo[k] !== undefined) doc[k] = previo[k]; else delete doc[k];
          } else {
            const motivoC = await validarLimiteCredito(tx, s, doc, id);
            if (motivoC) {
              rechazadas.push({ op: { col, id }, motivo: motivoC });
              await bitacora(tx, s, s.empresaId, 'RECHAZO_LIMITE_CREDITO', col, id, motivoC);
              continue;
            }
          }
          if (!previo) {
            doc.usuario = s.usuario; doc.terminal = s.terminal; doc.tipoDoc = String(doc.numero || '').startsWith('REC-') ? 'recibo' : 'factura';
            delete doc.anulacionNumero; delete doc.anulacionSeq;
            // Emitida y anulada antes de sincronizar (poca conexión): se guarda igual, con su número de anulación
            if (doc.estado === 'cancelada') {
              await fijarSaldoFavor(tx, s, null, doc, id);
              const an = await siguienteAnulacion(tx, s, e.datos || {});
              Object.assign(doc, { motivoAnulacion: String(doc.motivoAnulacion || '').trim().slice(0, 200) || 'Sin motivo (anulada antes de sincronizar)',
                                   anulacionNumero: an.numero, anulacionSeq: an.seq, anuladaPor: s.usuario, anuladaEl: new Date().toISOString() });
            } else { delete doc.motivoAnulacion; delete doc.saldoFavor; delete doc.saldoFavorDestino; }
          } else {
            doc.usuario = previo.usuario; doc.terminal = previo.terminal;
            if (previo.estado === 'cancelada' && doc.estado !== 'cancelada') {
              rechazadas.push({ op: { col, id }, motivo: 'La factura ' + (previo.numero || '') + ' está anulada: no se puede reactivar.' }); continue;
            }
            if (previo.estado !== 'cancelada' && doc.estado === 'cancelada') {
              const motivo = String(doc.motivoAnulacion || '').trim().slice(0, 200);
              if (!motivo) { rechazadas.push({ op: { col, id }, motivo: 'Escribe el motivo de la anulación.' }); continue; }
              await fijarSaldoFavor(tx, s, previo, doc, id);
              const an = await siguienteAnulacion(tx, s, e.datos || {});
              Object.assign(doc, { motivoAnulacion: motivo, anulacionNumero: an.numero, anulacionSeq: an.seq, anuladaPor: s.usuario, anuladaEl: new Date().toISOString() });
            } else {
              doc.anuladaPor = previo.anuladaPor ?? doc.anuladaPor; doc.anuladaEl = previo.anuladaEl ?? doc.anuladaEl;
              doc.motivoAnulacion = previo.motivoAnulacion ?? ''; doc.anulacionNumero = previo.anulacionNumero ?? ''; doc.anulacionSeq = previo.anulacionSeq ?? 0;
              if (previo.saldoFavor !== undefined) { doc.saldoFavor = previo.saldoFavor; doc.saldoFavorDestino = previo.saldoFavorDestino ?? ''; }
              else { delete doc.saldoFavor; delete doc.saldoFavorDestino; }
            }
            if (previo.numero) doc.numero = previo.numero;   // el número fiscal no se cambia después de emitido
            doc.tipoDoc = previo.tipoDoc || 'factura';
          }
        }
        // Abonos con recibo: fecha, saldo y número RA-000001 se ponen aquí; un recibo ya emitido no se cambia ni se borra
        let recibosNuevos: P[] = [];
        if (col === 'cuentasPorCobrar' && !borrar) {
          const r = await aplicarAbonosCpc(tx, s, previo, doc, docIn, id, cobros);
          if (r.motivo) { rechazadas.push({ op: { col, id }, motivo: r.motivo }); continue; }
          recibosNuevos = r.nuevos;
        }
        // Límite de crédito: solo el administrador lo cambia. Un navegador con la versión anterior no lo manda: se conserva.
        let cambioLimite = '';
        if (col === 'clientes' && !borrar) {
          if (docIn.limiteCredito === undefined || !tienePermiso(s.rol, 'cliente.credito')) {
            if (previo && previo.limiteCredito !== undefined) doc.limiteCredito = previo.limiteCredito; else delete doc.limiteCredito;
          } else {
            const v = r2(n(doc.limiteCredito)), antes = n(previo?.limiteCredito);
            doc.limiteCredito = v > 0 && v <= 999_999_999 ? v : '';
            if (antes !== n(doc.limiteCredito)) cambioLimite = 'límite de crédito ' + (antes ? 'L ' + antes.toFixed(2) : 'sin límite') + ' → ' + (n(doc.limiteCredito) ? 'L ' + n(doc.limiteCredito).toFixed(2) : 'sin límite');
          }
        }
        // Cotizaciones: el servidor da el número (COT-000001) y conserva quién la hizo
        if (col === 'cotizaciones' && !borrar) {
          if (!previo) {
            const [{ m }] = await tx`select coalesce(max((doc->>'seq')::int), 0)::int as m from sarfact.documentos
                                      where empresa_id = ${s.empresaId} and col = 'cotizaciones'`;
            doc.seq = m + 1; doc.numero = 'COT-' + String(m + 1).padStart(6, '0'); doc.usuario = s.usuario;
          } else {
            doc.seq = previo.seq; doc.numero = previo.numero; doc.usuario = previo.usuario;
            if (previo.estado === 'facturada') { doc.estado = 'facturada'; doc.facturaId = previo.facturaId; doc.facturaNumero = previo.facturaNumero; }
            if (previo.estado !== 'anulada' && doc.estado === 'anulada') { doc.anuladaPor = s.usuario; doc.anuladaEl = new Date().toISOString(); }
            else { doc.anuladaPor = previo.anuladaPor ?? ''; doc.anuladaEl = previo.anuladaEl ?? ''; }
          }
        }
        // Guías de remisión: número de su rango autorizado asignado aquí; emitida no se cambia, solo se anula con motivo
        if (col === 'guiasRemision' && !borrar) {
          if (previo) {
            const anular = previo.estado !== 'anulada' && doc.estado === 'anulada', motivo = String(doc.motivoAnulacion || '').trim().slice(0, 200);
            Object.keys(doc).forEach(k => delete doc[k]); Object.assign(doc, previo, { id });
            if (anular) {
              if (!motivo) { rechazadas.push({ op: { col, id }, motivo: 'Escribe el motivo de la anulación.' }); continue; }
              Object.assign(doc, { estado: 'anulada', anuladaPor: s.usuario, anuladaEl: new Date().toISOString(), motivoAnulacion: motivo });
            }
          } else {
            const motivo = await validarGuia(tx, s, e.datos || {}, doc);
            if (motivo) { rechazadas.push({ op: { col, id }, motivo }); continue; }
          }
        }
        // Notas de crédito: número del rango 03 asignado aquí, siempre sobre una factura emitida y sin pasarse de lo facturado
        if (col === 'notasCredito' && !borrar) {
          if (previo) {
            const anular = previo.estado !== 'anulada' && doc.estado === 'anulada';
            Object.keys(doc).forEach(k => delete doc[k]); Object.assign(doc, previo, { id });
            if (anular && previo.reintegro === 'ninguno' && await usoSaldoFavor(tx, s, String(previo.numero || ''), 0) > 0.004) {
              rechazadas.push({ op: { col, id }, motivo: 'El saldo a favor de la nota ' + previo.numero + ' ya se usó como pago: no se puede anular.' }); continue;
            }
            if (anular) { doc.estado = 'anulada'; doc.anuladaPor = s.usuario; doc.anuladaEl = new Date().toISOString(); }
          } else {
            const motivo = await validarNotaCredito(tx, s, e.datos || {}, doc);
            if (motivo) { rechazadas.push({ op: { col, id }, motivo }); continue; }
          }
        }
        // Contratos a plazos: número CTR-000001 y plan de cuotas calculados aquí; el plan no se cambia después.
        // Los pagos solo se agregan: el servidor reparte cada uno (mora, interés, capital) y le da su número de recibo.
        let pagosNuevos: P[] = [];
        if (col === 'contratos' && !borrar) {
          if (previo) {
            const anular = previo.estado !== 'anulado' && doc.estado === 'anulado';
            const yaEstan = new Set((previo.pagos || []).map((x: P) => String(x.uid || '')));
            const nuevos = (Array.isArray(docIn.pagos) ? docIn.pagos : []).filter((x: P) => x && typeof x.uid === 'string' && x.uid && !yaEstan.has(x.uid));
            Object.keys(doc).forEach(k => delete doc[k]); Object.assign(doc, previo, { id });
            if (anular) {
              if ((previo.pagos || []).length) { rechazadas.push({ op: { col, id }, motivo: 'El contrato tiene pagos: no se puede anular.' }); continue; }
              doc.estado = 'anulado'; doc.anuladoPor = s.usuario; doc.anuladoEl = new Date().toISOString();
            } else if (nuevos.length) {
              const r = await registrarPagosContrato(tx, s, doc, nuevos);
              if (r.motivo) { rechazadas.push({ op: { col, id }, motivo: r.motivo }); continue; }
              pagosNuevos = r.pagos;
            }
          } else {
            const motivo = await validarContrato(tx, s, doc);
            if (motivo) { rechazadas.push({ op: { col, id }, motivo }); continue; }
          }
        }
        // Proveedores: nombre obligatorio
        if (col === 'proveedores' && !borrar) {
          doc.nombre = String(doc.nombre || '').trim().slice(0, 120);
          if (!doc.nombre) { rechazadas.push({ op: { col, id }, motivo: 'El proveedor necesita un nombre.' }); continue; }
          doc.diasCredito = Math.max(0, Math.min(365, Math.round(n(doc.diasCredito))));
        }
        // Órdenes de compra: número OC-000001 aquí; solo se editan mientras no reciben nada
        if (col === 'ordenesCompra' && !borrar) {
          const motivo = await validarOrdenCompra(tx, s, previo, doc, id, docIn, e.datos || {});
          if (motivo) { rechazadas.push({ op: { col, id }, motivo }); continue; }
        }
        // Comprobantes de retención: número del rango de retenciones aquí; cada tipo una sola vez por factura
        if (col === 'retenciones' && !borrar) {
          if (previo) {
            const anular = previo.estado !== 'anulada' && doc.estado === 'anulada';
            Object.keys(doc).forEach(k => delete doc[k]); Object.assign(doc, previo, { id });
            if (anular) { doc.estado = 'anulada'; doc.anuladaPor = s.usuario; doc.anuladaEl = new Date().toISOString(); }
          } else {
            const motivo = await validarRetencion(tx, s, e.datos || {}, doc);
            if (motivo) { rechazadas.push({ op: { col, id }, motivo }); continue; }
          }
        }
        // Pagos a proveedores: número PP-000001 aquí; cada monto sin pasarse del saldo de su factura
        let movPago: P | null = null, retCompra: P | null = null, accionGasto = '';
        if (col === 'pagosProveedor' && !borrar) {
          if (previo) {
            const anular = previo.estado !== 'anulado' && doc.estado === 'anulado';
            Object.keys(doc).forEach(k => delete doc[k]); Object.assign(doc, previo, { id });
            if (anular && previo.movId) {
              const motivo = await anularMovDePago(tx, s, previo, rev);
              if (motivo) { rechazadas.push({ op: { col, id }, motivo }); continue; }
            }
            if (anular) { doc.estado = 'anulado'; doc.anuladoPor = s.usuario; doc.anuladoEl = new Date().toISOString(); }
          } else {
            const motivo = await validarPagoProveedor(tx, s, doc);
            if (motivo) { rechazadas.push({ op: { col, id }, motivo }); continue; }
            if (doc.origen === 'banco') {
              const r = await prepararMovPago(tx, s, doc, id);
              if (r.motivo) { rechazadas.push({ op: { col, id }, motivo: r.motivo }); continue; }
              movPago = r.mov;
            }
          }
        }
        // Gastos y caja chica: número GA-000001 aquí; no se editan, solo se les agrega el recibo o se anulan
        if (col === 'gastos' && !borrar) {
          const x = await validarGasto(tx, s, previo, doc, id, rev);
          if (x.motivo) { rechazadas.push({ op: { col, id }, motivo: x.motivo }); continue; }
          movPago = x.mov; accionGasto = x.accion;
        }
        // Apartados: número AP-000001 y recibos AB-000001 aquí; precios del inventario; abonos solo se agregan
        let accionAp = '';
        if (col === 'apartados' && !borrar) {
          const r = await validarApartado(tx, s, previo, doc, id, docIn, e.datos || {});
          if (r.motivo) { rechazadas.push({ op: { col, id }, motivo: r.motivo }); continue; }
          accionAp = r.accion;
        }
        // Bancos: cuentas, movimientos (MB-000001, cheques numerados por cuenta) y conciliaciones (CB-000001)
        if (col === 'cuentasBanco' && !borrar) {
          const motivo = await validarCuentaBanco(tx, s, previo, doc, id);
          if (motivo) { rechazadas.push({ op: { col, id }, motivo }); continue; }
        }
        if (col === 'movBancos' && !borrar) {
          const r = await validarMovBanco(tx, s, previo, doc, id, docIn);
          if (r.motivo) { rechazadas.push({ op: { col, id }, motivo: r.motivo }); continue; }
          accionAp = r.accion;
        }
        if (col === 'conciliaciones' && !borrar) {
          const r = await validarConciliacion(tx, s, previo, doc, id, docIn);
          if (r.motivo) { rechazadas.push({ op: { col, id }, motivo: r.motivo }); continue; }
          accionAp = r.accion;
        }
        // Catálogo de cuentas: código jerárquico (1.1.01.001), el tipo lo hereda del grupo, solo las de detalle reciben movimientos
        if (col === 'cuentasContables' && !borrar) {
          const motivo = await validarCuentaContable(tx, s, previo, doc, id);
          if (motivo) { rechazadas.push({ op: { col, id }, motivo }); continue; }
        }
        // Partidas: cuadradas, en cuentas de detalle activas, número PD-000001; un documento se contabiliza una sola vez
        if (col === 'partidas' && !borrar) {
          const r = await validarPartida(tx, s, previo, doc, id, docIn);
          if (r.motivo) { rechazadas.push({ op: { col, id }, motivo: r.motivo }); continue; }
          accionAp = r.accion;
        }
        // Compras: número CP-000001 aquí; al crédito queda por pagar y por transferencia sale de la cuenta bancaria
        if (col === 'compras' && !borrar) {
          const r = await validarCompra(tx, s, previo, doc, id, e.datos || {});
          if (r.motivo) { rechazadas.push({ op: { col, id }, motivo: r.motivo }); continue; }
          movPago = r.mov; retCompra = r.ret || null;
        }
        if (col === 'ajustesInventario') doc.usuario = previo ? previo.usuario : s.usuario;
        if (col === 'historialArqueos') {
          doc.usuario = previo ? previo.usuario : s.usuario;
          doc.terminal = previo ? previo.terminal : s.terminal;
        }

        const guardar = borrar ? previo! : doc;
        await tx`insert into sarfact.documentos (empresa_id, col, id, doc, rev, updated_at, updated_by, deleted)
                 values (${s.empresaId}, ${col}, ${id}, ${sql.json(guardar)}, ${rev}, now(), ${s.usuario}, ${borrar})
                 on conflict (empresa_id, col, id) do update
                   set doc = excluded.doc, rev = excluded.rev, updated_at = excluded.updated_at,
                       updated_by = excluded.updated_by, deleted = excluded.deleted`;

        // Una factura nueva marca su correlativo como usado
        if (col === 'facturas' && !previo && doc.numero && doc.tipoDoc !== 'recibo') {
          await tx`update sarfact.correlativos set estado = 'usado', usado_el = now(), factura_id = ${id}
                    where empresa_id = ${s.empresaId} and correlativo = ${String(doc.numero)} and estado <> 'usado'`;
        }
        if (movPago) {
          await tx`insert into sarfact.documentos (empresa_id, col, id, doc, rev, updated_at, updated_by, deleted)
                   values (${s.empresaId}, 'movBancos', ${movPago.id}, ${sql.json(movPago)}, ${rev}, now(), ${s.usuario}, false)`;
          await bitacora(tx, s, s.empresaId, movPago.tipo === 'cheque' ? 'CHEQUE_BANCO' : 'MOV_BANCO', 'movBancos', movPago.id, resumenDoc('movBancos', movPago));
        }
        if (retCompra) {   // comprobante de retención emitido junto con la compra
          await tx`insert into sarfact.documentos (empresa_id, col, id, doc, rev, updated_at, updated_by, deleted)
                   values (${s.empresaId}, 'retenciones', ${retCompra.id}, ${sql.json(retCompra)}, ${rev}, now(), ${s.usuario}, false)`;
          await bitacora(tx, s, s.empresaId, 'EMITE_RETENCION', 'retenciones', retCompra.id, resumenDoc('retenciones', retCompra));
        }
        aplicadas.push({ col, id, op: borrar ? 'delete' : 'upsert' });
        // Nombre claro de la acción para la bitácora (anular, cobrar, ajustar…)
        let accionB = (borrar ? 'ELIMINA_' : (previo ? 'EDITA_' : 'CREA_')) + col.toUpperCase();
        let detalleB = resumenDoc(col, guardar);
        if (!borrar && previo) {
          if (col === 'facturas' && permiso === 'factura.anular') { accionB = 'ANULA_FACTURA'; detalleB += ' · ' + (doc.anulacionNumero || '') + ' · motivo: ' + (doc.motivoAnulacion || ''); }
          else if (col === 'facturas' && permiso === 'factura.cobrar') accionB = 'COBRA_FACTURA';
          else if (col === 'productos' && permiso === 'factura.crear') accionB = 'STOCK_PRODUCTO';
          else if (col === 'cuentasPorCobrar') accionB = 'ABONO_CXC';
          else if (col === 'cotizaciones' && previo.estado !== 'anulada' && doc.estado === 'anulada') accionB = 'ANULA_COTIZACION';
          else if (col === 'cotizaciones' && previo.estado !== 'facturada' && doc.estado === 'facturada') accionB = 'FACTURA_COTIZACION';
          if (col === 'productos' && accionB === 'EDITA_PRODUCTOS') {
            const cambios: string[] = [];
            if (n(previo.precio) !== n(doc.precio)) cambios.push('precio L ' + n(previo.precio).toFixed(2) + ' → L ' + n(doc.precio).toFixed(2));
            if (n(previo.costo) !== n(doc.costo)) cambios.push('costo L ' + n(previo.costo).toFixed(2) + ' → L ' + n(doc.costo).toFixed(2));
            if (n(previo.isv) !== n(doc.isv)) cambios.push('ISV ' + n(previo.isv) + '% → ' + n(doc.isv) + '%');
            if (cambios.length) { accionB = 'CAMBIA_PRECIO'; detalleB = (doc.codigo || '') + ' · ' + (doc.nombre || '') + ' · ' + cambios.join(' · '); }
          }
        }
        if (!borrar && !previo && col === 'ajustesInventario') accionB = 'AJUSTE_INVENTARIO';
        if (!borrar && !previo && col === 'notasCredito') accionB = 'EMITE_NOTA_CREDITO';
        if (!borrar && !previo && col === 'guiasRemision') accionB = 'EMITE_GUIA';
        if (!borrar && previo && col === 'guiasRemision' && previo.estado !== 'anulada' && doc.estado === 'anulada') accionB = 'ANULA_GUIA';
        if (!borrar && !previo && col === 'contratos') accionB = 'CONTRATO_PLAZOS';
        if (!borrar && previo && col === 'contratos' && previo.estado !== 'anulado' && doc.estado === 'anulado') accionB = 'ANULA_CONTRATO';
        if (pagosNuevos.length) {
          accionB = pagosNuevos.some(x => x.moraPerdonada > 0) ? 'COBRO_CUOTA_SIN_MORA' : 'COBRO_CUOTA';
          detalleB = (doc.numero || '') + ' · ' + pagosNuevos.map(x => x.recibo + ' L ' + x.monto.toFixed(2) + ' (capital ' + x.capital.toFixed(2) + ', interés ' + x.interes.toFixed(2) +
            ', mora ' + x.mora.toFixed(2) + (x.moraPerdonada ? ', mora perdonada ' + x.moraPerdonada.toFixed(2) : '') + ')').join(' · ') + (doc.estado === 'cancelado' ? ' · contrato cancelado' : '');
        }
        if (recibosNuevos.length) detalleB = recibosNuevos.map(x => x.recibo + ' · ' + (doc.numero || '') + ' · abono L ' + n(x.monto).toFixed(2) + ' (' + x.metodo + ')').join(' · ') + ' · saldo L ' + n(doc.saldo).toFixed(2);
        if (!borrar && previo && col === 'notasCredito' && previo.estado !== 'anulada' && doc.estado === 'anulada') accionB = 'ANULA_NOTA_CREDITO';
        if (!borrar && previo && col === 'ordenesCompra' && previo.estado !== 'anulada' && doc.estado === 'anulada') accionB = 'ANULA_ORDEN_COMPRA';
        if (!borrar && previo && col === 'ordenesCompra' && previo.estado !== 'cerrada' && doc.estado === 'cerrada') accionB = 'CIERRA_ORDEN_COMPRA';
        if (!borrar && previo && col === 'ordenesCompra' && (doc.recepciones || []).length > (previo.recepciones || []).length) {
          const nuevas = (doc.recepciones || []).slice((previo.recepciones || []).length);
          accionB = 'RECIBE_ORDEN_COMPRA';
          detalleB = (doc.numero || '') + ' · ' + (doc.proveedorNombre || '') + ' · ' + nuevas.map((r: P) => 'factura ' + r.facturaProveedor + ' L ' + n(r.total).toFixed(2) + ' · ' + r.pago).join(' · ') + ' · ' + doc.estado;
        }
        if (!borrar && !previo && col === 'retenciones') accionB = 'EMITE_RETENCION';
        if (!borrar && !previo && col === 'pagosProveedor') accionB = 'PAGO_PROVEEDOR';
        if (accionAp) accionB = accionAp;
        if (accionGasto) accionB = accionGasto;
        if (cambioLimite) { accionB = 'LIMITE_CREDITO'; detalleB += ' · ' + cambioLimite; }
        if (!borrar && previo && col === 'pagosProveedor' && previo.estado !== 'anulado' && doc.estado === 'anulado') accionB = 'ANULA_PAGO_PROVEEDOR';
        if (!borrar && previo && col === 'retenciones' && previo.estado !== 'anulada' && doc.estado === 'anulada') accionB = 'ANULA_RETENCION';
        await bitacora(tx, s, s.empresaId, accionB, col, id, detalleB);
      }
      if (aplicadas.length) await tx`update sarfact.empresas set rev = ${rev} where id = ${s.empresaId}`;
    });
  }

  if (p.empresa && typeof p.empresa === 'object' && tienePermiso(s.rol, 'empresa.editar')) {
    await guardarDatosEmpresa(p.empresa, s);
  }
  if (p.arqueoActual && typeof p.arqueoActual === 'object' && tienePermiso(s.rol, 'arqueo.abrir')) {
    const estado = p.arqueoActual.turnoCerrado === false ? 'abierto' : 'cerrado';
    await sql`insert into sarfact.turnos (empresa_id, usuario, estado, actualizado_el, datos)
              values (${s.empresaId}, ${s.usuario}, ${estado}, now(), ${sql.json(p.arqueoActual)})
              on conflict (empresa_id, usuario) do update set estado = excluded.estado, actualizado_el = now(), datos = excluded.datos`;
  }

  const res: P = await accionCambios({ rev: p.rev }, s);
  res.aplicadas = aplicadas;
  res.rechazadas = rechazadas;
  return res;
}

const r2 = (v: number) => Math.round(v * 100) / 100;
/** Campo de fecha de cada colección para el cierre de período. */
const FECHA_DOC: Record<string, string> = { facturas: 'fecha', compras: 'fecha', notasCredito: 'fecha', guiasRemision: 'fecha', retenciones: 'fecha', pagosProveedor: 'fecha',
  movBancos: 'fecha', partidas: 'fecha', ajustesInventario: 'fecha', cuentasPorCobrar: 'fecha', conciliaciones: 'fechaCorte', gastos: 'fecha' };
/** Revisa una factura antes de guardarla: líneas válidas, totales calculados aquí y, si es nueva, un número fiscal reservado y no repetido.
 *  Una factura ya emitida solo cambia de estado y pagos: sus líneas y totales se conservan. */
async function validarFactura(tx: any, s: Sesion, previo: P | null, doc: P, id: number): Promise<[string, string?]> {
  // Otra caja con la misma terminal ya usó este id: es otra factura, no un cambio de la primera
  if (previo && doc.numero && previo.numero && String(doc.numero) !== String(previo.numero)) return ['El registro de la factura ' + doc.numero + ' ya lo ocupa la factura ' + previo.numero + '.', 'ID'];
  if (previo) {
    for (const k of ['fecha', 'clienteId', 'clienteNombre', 'clienteRtn', 'items', 'clienteExentoSnap', 'terceraEdad', 'exoOrden', 'exoConstancia', 'exoSag'])
      if (previo[k] !== undefined) doc[k] = previo[k];
  }
  const items = Array.isArray(doc.items) ? doc.items : [];
  if (!items.length) return ['La factura no tiene productos.'];
  if (items.length > 300) return ['La factura tiene demasiadas líneas.'];
  let sub = 0, isv = 0;
  for (const it of items) {
    const q = Number(it?.qty), pu = Number(it?.precio), tasa = Number(it?.isv || 0);
    if (!Number.isFinite(q) || q <= 0 || !Number.isFinite(pu) || pu < 0) return ['Cantidades o precios no válidos en la factura ' + (doc.numero || '') + '.'];
    if (![0, 15, 18].includes(tasa)) return ['Tasa de ISV no válida (' + it.isv + '%) en la factura ' + (doc.numero || '') + '.'];
    sub += q * pu; isv += q * pu * tasa / 100;
  }
  doc.subtotal = r2(sub); doc.isv = r2(isv); doc.total = r2(sub + isv);
  const msf = await validarPagosSaldoFavor(tx, s, previo, doc, id);
  if (msf) return [msf];
  if (previo) return [''];
  const numero = String(doc.numero || '');
  if (!numero) return ['La factura no tiene número.', 'NUMERO'];
  const [dup] = await tx`select id from sarfact.documentos where empresa_id = ${s.empresaId} and col = 'facturas' and doc->>'numero' = ${numero} and id <> ${id} limit 1`;
  if (dup) return ['El número ' + numero + ' ya está usado en otra factura.', 'NUMERO'];
  if (numero.startsWith('REC-')) return [''];
  const [c] = await tx`select estado, factura_id, usuario from sarfact.correlativos where empresa_id = ${s.empresaId} and correlativo = ${numero}`;
  if (!c) return ['El número ' + numero + ' no fue entregado por el servidor: vuelve a abrir la factura para tomar un número válido.', 'NUMERO'];
  if (c.estado === 'usado' && c.factura_id && n(c.factura_id) !== id) return ['El número ' + numero + ' ya se usó en otra factura.', 'NUMERO'];
  // Un número liberado que nadie más tomó sigue siendo válido: se marca como usado al guardar.
  // Si mientras tanto se le entregó a otra caja, es de esa caja.
  if (c.estado === 'reservado' && c.usuario && String(c.usuario) !== s.usuario) return ['El número ' + numero + ' ya se le entregó a otra caja.', 'NUMERO'];
  return [''];
}

// ------------------------------------------------------ límite de crédito
/** Cliente registrado con límite de crédito, por su id o por el RTN si la factura se hizo sin elegirlo de la lista. */
async function clienteConLimite(tx: any, s: Sesion, clienteId: number, rtn: string): Promise<P | null> {
  const [c] = clienteId > 0
    ? await tx`select id, doc from sarfact.documentos where empresa_id = ${s.empresaId} and col = 'clientes' and id = ${clienteId} and not deleted`
    : rtn ? await tx`select id, doc from sarfact.documentos where empresa_id = ${s.empresaId} and col = 'clientes' and not deleted and doc->>'rtn' = ${rtn}
                       order by coalesce(nullif(doc->>'limiteCredito', '')::numeric, 0) desc limit 1` : [];
  return c && n(c.doc.limiteCredito) > 0 ? { ...c.doc, id: n(c.id) } : null;
}
/** Lo que debe un cliente: cuentas por cobrar, facturas al crédito que aún no tienen cuenta y cupos recién confirmados en otras cajas. */
async function deudaCliente(tx: any, s: Sesion, c: P): Promise<{ deuda: number; vencido: number; reservado: number }> {
  const cid = String(c.id), rtn = String(c.rtn || '');
  const [a] = await tx`select coalesce(sum(nullif(doc->>'saldo','')::numeric), 0) as d,
                              coalesce(sum(nullif(doc->>'saldo','')::numeric) filter (where doc->>'fechaVencimiento' <> '' and doc->>'fechaVencimiento' < ${hoy()}), 0) as v
                         from sarfact.documentos where empresa_id = ${s.empresaId} and col = 'cuentasPorCobrar' and not deleted
                          and (doc->>'clienteId' = ${cid} or (${rtn} <> '' and coalesce(doc->>'clienteId','') in ('','0') and doc->>'clienteRtn' = ${rtn}))`;
  const [b] = await tx`select coalesce(sum(nullif(f.doc->>'total','')::numeric), 0) as d from sarfact.documentos f
                        where f.empresa_id = ${s.empresaId} and f.col = 'facturas' and not f.deleted and f.doc->>'estado' = 'credito'
                          and (f.doc->>'clienteId' = ${cid} or (${rtn} <> '' and coalesce(f.doc->>'clienteId','') in ('','0') and f.doc->>'clienteRtn' = ${rtn}))
                          and not exists (select 1 from sarfact.documentos x where x.empresa_id = f.empresa_id and x.col = 'cuentasPorCobrar' and not x.deleted
                                             and x.doc->>'facturaId' = f.id::text)`;
  const [r] = await tx`select coalesce(sum(monto), 0) as d from sarfact.autorizaciones_credito where empresa_id = ${s.empresaId} and cliente_id = ${n(c.id)}
                         and usada_el is null and usuario <> ${s.usuario} and creado_el > now() - interval '10 minutes'`;
  return { deuda: r2(n(a.d) + n(b.d)), vencido: r2(n(a.v)), reservado: r2(n(r.d)) };
}
/** Una factura nueva al crédito cabe en el límite del cliente o trae un cupo confirmado que nadie ha usado. */
async function validarLimiteCredito(tx: any, s: Sesion, doc: P, id: number): Promise<string> {
  const uid = String(doc.autCredito || '').slice(0, 60);
  delete doc.autCredito; delete doc.creditoAutorizadoPor;
  if (doc.estado !== 'credito') return '';
  const c = await clienteConLimite(tx, s, n(doc.clienteId), String(doc.clienteRtn || ''));
  if (!c) return '';
  if (uid) {
    const [a] = await tx`update sarfact.autorizaciones_credito set usada_el = now(), factura_id = ${id}
                          where uid = ${uid} and empresa_id = ${s.empresaId} and cliente_id = ${n(c.id)} and usuario = ${s.usuario} and usada_el is null
                            and monto >= ${r2(n(doc.total) - 0.02)} and creado_el > now() - interval '2 days' returning autorizado_por`;
    if (a) { doc.autCredito = uid; if (a.autorizado_por) doc.creditoAutorizadoPor = a.autorizado_por; return ''; }
  }
  const d = await deudaCliente(tx, s, c), lim = n(c.limiteCredito), queda = r2(d.deuda + d.reservado + n(doc.total));
  return queda > lim + 0.02 ? 'La factura ' + (doc.numero || '') + ' pasa el límite de crédito de ' + c.nombre + ' (límite L ' + lim.toFixed(2) + ', quedaría en L ' + queda.toFixed(2) +
    '). Necesita la autorización de un administrador.' : '';
}
/** Antes de facturar al crédito: confirma el cupo con la deuda real y, si no alcanza, acepta la clave de un administrador. */
async function accionVerificarCredito(p: P, s: Sesion) {
  const monto = r2(n(p.monto));
  if (!(monto > 0) || monto > 999_999_999) return err('DATOS', 'El monto de la factura no es válido.');
  return await sql.begin(async (tx: any) => {
    await tx`select id from sarfact.empresas where id = ${s.empresaId} for update`;   // una verificación a la vez por empresa
    const c = await clienteConLimite(tx, s, n(p.clienteId), String(p.rtn || '').slice(0, 20));
    if (!c) return { ok: true, limite: 0, uid: '' };
    const d = await deudaCliente(tx, s, c), limite = n(c.limiteCredito), queda = r2(d.deuda + d.reservado + monto);
    const datos = { limite, deuda: r2(d.deuda + d.reservado), vencido: d.vencido, queda };
    let por = '';
    if (queda > limite + 0.004) {
      if (!p.autorizar) return { ok: true, excede: true, uid: '', ...datos };
      if (tienePermiso(s.rol, 'cliente.credito')) por = s.usuario;
      else {
        const [{ f }] = await tx`select count(*)::int as f from sarfact.bitacora where empresa_id = ${s.empresaId} and usuario = ${s.usuario}
                                  and accion = 'CREDITO_CLAVE_FALLIDA' and fecha > now() - make_interval(mins => ${APP.bloqueoMinutos})`;
        if (f >= APP.maxIntentos) return err('BLOQUEADO', 'Demasiados intentos con clave incorrecta. Espera ' + APP.bloqueoMinutos + ' minutos o cobra al contado.');
        const clave = String(p.clave || '');
        if (clave) {
          const [a] = await tx`select usuario from sarfact.usuarios where empresa_id = ${s.empresaId} and rol = 'administrador' and activo
                                and sarfact.sf_clave_ok(${clave}, hash) order by id limit 1`;
          if (a) por = a.usuario;
        }
        if (!por) {
          await bitacora(tx, s, s.empresaId, 'CREDITO_CLAVE_FALLIDA', 'clientes', c.id, c.nombre + ' · factura por L ' + monto.toFixed(2));
          return err('CLAVE', 'La clave no corresponde a un administrador de la empresa.');
        }
      }
      await bitacora(tx, s, s.empresaId, 'CREDITO_AUTORIZADO', 'clientes', c.id, c.nombre + ' · límite L ' + limite.toFixed(2) + ' · debe L ' + datos.deuda.toFixed(2) +
        ' · factura L ' + monto.toFixed(2) + ' · quedaría en L ' + queda.toFixed(2) + ' · autorizó ' + por);
    }
    const uid = crypto.randomUUID();
    await tx`delete from sarfact.autorizaciones_credito where empresa_id = ${s.empresaId} and usada_el is null and creado_el < now() - interval '30 days'`;
    await tx`insert into sarfact.autorizaciones_credito (uid, empresa_id, cliente_id, monto, usuario, autorizado_por)
             values (${uid}, ${s.empresaId}, ${n(c.id)}, ${monto}, ${s.usuario}, ${por})`;
    return { ok: true, excede: !!por, uid, autorizadoPor: por, ...datos };
  });
}

/** Lo ya usado de un saldo a favor (comprobante ref) como pago en facturas, sin contar la factura excluir. */
async function usoSaldoFavor(tx: any, s: Sesion, ref: string, excluir: number): Promise<number> {
  if (!ref) return 0;
  const [{ u }] = await tx`select coalesce(sum((p->>'monto')::numeric), 0) as u from sarfact.documentos d, jsonb_array_elements(coalesce(d.doc->'pagos', '[]'::jsonb)) p
                            where d.empresa_id = ${s.empresaId} and d.col = 'facturas' and not d.deleted and d.id <> ${excluir}
                              and p->>'metodo' = 'saldofavor' and p->>'ref' = ${ref}`;
  return r2(n(u));
}
/** Pagos con saldo a favor: el comprobante existe, es del mismo cliente y no se pasa de lo disponible. Los pagos ya guardados no cambian. */
async function validarPagosSaldoFavor(tx: any, s: Sesion, previo: P | null, doc: P, id: number): Promise<string> {
  const sf = (x: P | null) => (Array.isArray(x?.pagos) ? x!.pagos : []).filter((p: P) => p && p.metodo === 'saldofavor');
  const nuevos = sf(doc);
  if (previo) {
    const antes = JSON.stringify(sf(previo).map((p: P) => [String(p.ref || ''), r2(n(p.monto))]));
    if (antes === JSON.stringify(nuevos.map((p: P) => [String(p.ref || ''), r2(n(p.monto))]))) return '';
    if (sf(previo).length) return 'Los pagos con saldo a favor de la factura ' + (doc.numero || '') + ' no se pueden cambiar.';
  }
  if (!nuevos.length) return '';
  if (doc.estado !== 'pagada' && doc.estado !== 'cancelada') return 'El saldo a favor solo se usa en facturas de contado.';
  const porRef: Record<string, number> = {};
  for (const p of nuevos) { const m = r2(n(p.monto)); if (!(m > 0)) return 'Monto no válido en el pago con saldo a favor.'; porRef[String(p.ref || '')] = r2((porRef[String(p.ref || '')] || 0) + m); }
  for (const [ref, monto] of Object.entries(porRef)) {
    if (!ref) return 'Falta el comprobante del saldo a favor.';
    let total = 0, cli = 0, hay = false;
    const [fa] = await tx`select doc from sarfact.documentos where empresa_id = ${s.empresaId} and col = 'facturas' and not deleted
                           and doc->>'anulacionNumero' = ${ref} and doc->>'estado' = 'cancelada' limit 1`;
    if (fa) { hay = true; total = n(fa.doc.saldoFavor); cli = n(fa.doc.clienteId); }
    else {
      const [nc] = await tx`select doc from sarfact.documentos where empresa_id = ${s.empresaId} and col = 'notasCredito' and not deleted
                             and doc->>'numero' = ${ref} and doc->>'reintegro' = 'ninguno' and coalesce(doc->>'estado','') <> 'anulada' limit 1`;
      if (nc) { hay = true; total = n(nc.doc.total); cli = n(nc.doc.clienteId); }
    }
    if (!hay || !(total > 0)) return 'El comprobante ' + ref + ' no tiene saldo a favor.';
    if (cli && cli !== n(doc.clienteId)) return 'El saldo a favor ' + ref + ' es de otro cliente.';
    const disp = r2(total - await usoSaldoFavor(tx, s, ref, id));
    if (monto > disp + 0.004) return 'El comprobante ' + ref + ' solo tiene L ' + disp.toFixed(2) + ' disponible.';
  }
  return '';
}
/** Al anular: lo que el cliente ya había pagado queda a su favor o se le devolvió en efectivo. El monto lo calcula el servidor. */
async function fijarSaldoFavor(tx: any, s: Sesion, previo: P | null, doc: P, id: number) {
  const estadoAntes = previo ? String(previo.estado || '') : 'pagada';
  let pagado = 0;
  const [cpc] = await tx`select doc from sarfact.documentos where empresa_id = ${s.empresaId} and col = 'cuentasPorCobrar' and not deleted
                          and (doc->>'facturaId') = ${String(id)} limit 1`;
  if (cpc) pagado = (cpc.doc.abonos || []).filter((a: P) => !/nota de cr|anulaci/i.test(String(a?.metodo || ''))).reduce((x: number, a: P) => x + n(a?.monto), 0);
  else if (estadoAntes === 'pagada') pagado = n(doc.total);
  const ncs = await tx`select doc from sarfact.documentos where empresa_id = ${s.empresaId} and col = 'notasCredito' and not deleted
                        and (doc->>'facturaId') = ${String(id)} and coalesce(doc->>'estado','') <> 'anulada'`;
  for (const r of ncs) if (['efectivo', 'ninguno'].includes(String(r.doc.reintegro))) pagado -= n(r.doc.total);
  pagado = Math.max(0, Math.min(r2(pagado), n(doc.total)));
  const destino = pagado > 0 ? (doc.saldoFavorDestino === 'efectivo' && !cpc ? 'efectivo' : 'favor') : '';
  doc.saldoFavorDestino = destino; doc.saldoFavor = destino === 'favor' ? pagado : 0;
}
/** Siguiente número de anulación de factura, con su propio correlativo.
 *  Sin SAR (modo interno): ANU-00000001 (prefijo editable). Con SAR: formato 000-001-XX-00000001 con el prefijo de Mi Empresa. */
async function siguienteAnulacion(tx: any, s: Sesion, datos: P): Promise<{ numero: string; seq: number }> {
  const sar = datos.modoFacturacion !== 'interno';
  const pSar = String(datos.anuPrefijoSar || '').trim(), pInt = String(datos.anuPrefijo || '').trim().toUpperCase();
  const pref = sar && /^\d{3}-\d{3}-\d{2}-$/.test(pSar) ? pSar : (/^[A-Z0-9-]{1,20}$/.test(pInt) ? pInt : 'ANU-');
  const [{ m }] = await tx`select coalesce(max((doc->>'anulacionSeq')::bigint), 0)::bigint as m from sarfact.documentos
                            where empresa_id = ${s.empresaId} and col = 'facturas' and (doc->>'anulacionSeq') ~ '^[0-9]+$'
                              and doc->>'anulacionNumero' like ${pref + '%'}`;
  const seq = Math.max(n(m) + 1, Math.round(n(sar ? datos.anuSiguienteSar : datos.anuSiguiente)) || 1);
  return { numero: pref + pad8(seq), seq };
}
const MOTIVOS_GUIA = ['venta', 'compra', 'consignacion', 'devolucion', 'traslado', 'importacion', 'exportacion', 'reparacion', 'otro'];
/** Revisa y completa una guía de remisión nueva: datos del traslado completos y número del rango autorizado. */
async function validarGuia(tx: any, s: Sesion, datos: P, doc: P): Promise<string> {
  const re = /^(\d{3}-\d{3}-\d{2}-)(\d{8})$/;
  const a = re.exec(String(datos.grRangoDesde || '').trim()), b = re.exec(String(datos.grRangoHasta || '').trim());
  if (!a || !b || a[1] !== b[1]) return 'Registra el CAI y el rango de guías de remisión en Mi Empresa antes de emitir una.';
  const limite = String(datos.grFechaLimite || '');
  if (/^\d{4}-\d{2}-\d{2}$/.test(limite) && hoy() > limite) return 'La fecha límite del CAI de guías de remisión (' + limite + ') ya pasó.';
  const txt = (k: string, max = 200) => { doc[k] = String(doc[k] ?? '').trim().slice(0, max); return doc[k]; };
  for (const [k, nom] of [['destinatarioNombre', 'el destinatario'], ['partida', 'el punto de partida'], ['llegada', 'el punto de llegada'],
                          ['transportistaNombre', 'el transportista'], ['vehiculoPlaca', 'la placa'], ['conductorNombre', 'el conductor']])
    if (!txt(k)) return 'Falta ' + nom + ' en la guía de remisión.';
  for (const k of ['destinatarioRtn', 'transportistaRtn', 'vehiculoMarca', 'conductorLicencia']) txt(k, 60);
  txt('obs', 300);
  if (doc.destinatarioRtn && !/^\d{13,14}$/.test(doc.destinatarioRtn)) return 'El RTN del destinatario no es válido.';
  if (!MOTIVOS_GUIA.includes(String(doc.motivo))) return 'Motivo de traslado no válido.';
  if (!fechaOk(String(doc.fechaTraslado || ''))) return 'La fecha del traslado no es válida.';
  const items = Array.isArray(doc.items) ? doc.items : [];
  if (!items.length || items.length > 300) return 'La guía no tiene mercadería o tiene demasiadas líneas.';
  doc.items = items.map((it: P) => ({ prodId: n(it?.prodId), codigo: String(it?.codigo || '').slice(0, 40), nombre: String(it?.nombre || '').slice(0, 200), unidad: String(it?.unidad || '').slice(0, 30), qty: n(it?.qty) }));
  if (doc.items.some((it: P) => !(it.qty > 0) || !it.nombre)) return 'Cantidad o descripción no válida en la guía.';
  if (n(doc.facturaId)) {
    const [fx] = await tx`select doc from sarfact.documentos where empresa_id = ${s.empresaId} and col = 'facturas' and id = ${n(doc.facturaId)} and not deleted`;
    if (!fx) return 'La factura de la guía no existe.';
    if (fx.doc.estado === 'cancelada') return 'La factura ' + fx.doc.numero + ' está anulada.';
    doc.facturaNumero = fx.doc.numero;
  } else { doc.facturaId = 0; doc.facturaNumero = ''; }
  const [{ m }] = await tx`select coalesce(max(right(doc->>'numero', 8)::bigint), 0)::bigint as m from sarfact.documentos
                            where empresa_id = ${s.empresaId} and col = 'guiasRemision' and doc->>'numero' like ${a[1] + '%'}`;
  const num = Math.max(n(m) + 1, Number(a[2])), hasta = Number(b[2]);
  if (num > hasta) return 'El rango autorizado de guías de remisión se agotó (' + datos.grRangoHasta + ').';
  Object.assign(doc, { numero: a[1] + pad8(num), fecha: hoy(), estado: 'emitida', usuario: s.usuario,
    cai: String(datos.grCai || ''), rangoDesde: datos.grRangoDesde, rangoHasta: datos.grRangoHasta, fechaLimite: limite,
    anuladaPor: '', anuladaEl: '', motivoAnulacion: '' });
  return '';
}
/** Revisa y completa una nota de crédito nueva. Devuelve el motivo del rechazo o '' si está bien. */
async function validarNotaCredito(tx: any, s: Sesion, datos: P, doc: P): Promise<string> {
  const re = /^(\d{3}-\d{3}-\d{2}-)(\d{8})$/;
  const a = re.exec(String(datos.ncRangoDesde || '').trim()), b = re.exec(String(datos.ncRangoHasta || '').trim());
  if (!a || !b || a[1] !== b[1]) return 'Registra el CAI y el rango de notas de crédito en Mi Empresa antes de emitir una.';
  const limite = String(datos.ncFechaLimite || '');
  if (/^\d{4}-\d{2}-\d{2}$/.test(limite) && hoy() > limite) return 'La fecha límite del CAI de notas de crédito (' + limite + ') ya pasó.';
  const [fx] = await tx`select doc from sarfact.documentos where empresa_id = ${s.empresaId} and col = 'facturas' and id = ${n(doc.facturaId)} and not deleted`;
  if (!fx) return 'La factura de la nota de crédito no existe.';
  const f = fx.doc;
  if (f.estado === 'cancelada') return 'La factura ' + f.numero + ' está anulada: no admite nota de crédito.';
  if (f.tipoDoc === 'recibo') return 'Un recibo interno no admite nota de crédito fiscal.';
  // Lo ya acreditado a esa factura (sin contar notas anuladas)
  const previas = await tx`select doc from sarfact.documentos where empresa_id = ${s.empresaId} and col = 'notasCredito' and not deleted
                             and (doc->>'facturaId')::bigint = ${n(doc.facturaId)} and coalesce(doc->>'estado','') <> 'anulada'`;
  const lineaF: P = {}; for (const it of (f.items || [])) { const k = String(it.prodId); lineaF[k] ||= { qty: 0, monto: 0, isv: n(it.isv) }; lineaF[k].qty += n(it.qty); lineaF[k].monto += n(it.qty) * n(it.precio); }
  const usado: P = {}; for (const p of previas) for (const it of (p.doc.items || [])) { const k = String(it.prodId); usado[k] ||= { qty: 0, monto: 0 }; usado[k].qty += n(it.qty); usado[k].monto += n(it.qty) * n(it.precio); }
  const items = Array.isArray(doc.items) ? doc.items : [];
  if (!items.length) return 'La nota de crédito no tiene productos.';
  let sub = 0, i15 = 0, i18 = 0, exento = 0;
  for (const it of items) {
    const k = String(it.prodId), lf = lineaF[k];
    if (!lf) return 'Un producto de la nota no está en la factura ' + f.numero + '.';
    const q = n(it.qty), pu = n(it.precio), monto = q * pu, u = usado[k] || { qty: 0, monto: 0 };
    if (q <= 0 || pu < 0) return 'Cantidades o precios no válidos en la nota de crédito.';
    if (u.qty + q > lf.qty + 1e-9 && it.devuelve !== false && doc.devuelveInventario) return 'Se está devolviendo más cantidad de la facturada en ' + (it.nombre || k) + '.';
    if (u.monto + monto > lf.monto + 0.01) return 'La nota supera lo facturado (menos notas anteriores) en ' + (it.nombre || k) + '.';
    it.isv = lf.isv;   // la tasa la manda la factura
    sub += monto; if (lf.isv === 18) i18 += monto * 0.18; else if (lf.isv === 15) i15 += monto * 0.15; else exento += monto;
  }
  // Siguiente número del rango de notas de crédito
  const [{ m }] = await tx`select coalesce(max(right(doc->>'numero', 8)::bigint), 0)::bigint as m from sarfact.documentos
                            where empresa_id = ${s.empresaId} and col = 'notasCredito' and doc->>'numero' like ${a[1] + '%'}`;
  const num = Math.max(n(m) + 1, Number(a[2])), hasta = Number(b[2]);
  if (num > hasta) return 'El rango autorizado de notas de crédito se agotó (' + datos.ncRangoHasta + ').';
  Object.assign(doc, {
    numero: a[1] + pad8(num), estado: 'emitida', usuario: s.usuario, facturaNumero: f.numero, facturaFecha: f.fecha,
    clienteId: f.clienteId || 0, clienteNombre: f.clienteNombre || '', clienteRtn: f.clienteRtn || '',
    subtotal: r2(sub), isv15: r2(i15), isv18: r2(i18), exento: r2(exento), total: r2(sub + i15 + i18),
    cai: String(datos.ncCai || ''), rangoDesde: datos.ncRangoDesde, rangoHasta: datos.ncRangoHasta, fechaLimite: limite,
    anuladaPor: '', anuladaEl: '',
  });
  return '';
}

// ------------------------------------------------------ órdenes de compra
function itemsOrden(lista: unknown): P[] | null {
  if (!Array.isArray(lista) || !lista.length || lista.length > 300) return null;
  const out: P[] = [];
  for (const it of lista) {
    const qty = r2c(n(it?.qty)), costo = r2c(n(it?.costo)), isv = [0, 15, 18].includes(n(it?.isv)) ? n(it?.isv) : 15;
    if (!(n(it?.prodId) > 0) || !(qty > 0) || costo < 0) return null;
    out.push({ prodId: n(it.prodId), codigo: String(it.codigo || '').slice(0, 40), nombre: String(it.nombre || '').slice(0, 160), unidad: String(it.unidad || '').slice(0, 20), qty, costo, isv });
  }
  return out;
}
function totalesOrden(items: P[]) {
  let sub = 0, iv = 0;
  for (const it of items) { const m = it.qty * it.costo; sub += m; iv += m * it.isv / 100; }
  return { subtotal: r2c(sub), isv: r2c(iv), total: r2c(sub + iv) };
}
function tiposRetencionEmpresa(datos: P): P[] {
  try { const t = JSON.parse(String(datos.tiposRetencion || '[]')); return Array.isArray(t) ? t.filter((x: P) => x && x.id && x.nombre && n(x.pct) > 0 && n(x.pct) <= 100) : []; }
  catch (_e) { return []; }
}
/** Agrega a la orden las recepciones nuevas: cantidades, costos y factura del proveedor. La retención es un documento aparte. */
async function registrarRecepciones(tx: any, s: Sesion, _datos: P, doc: P, nuevas: P[]): Promise<string> {
  if (doc.estado !== 'pendiente' && doc.estado !== 'parcial') return 'La orden ' + (doc.numero || '') + ' ya no admite recepciones.';
  if (nuevas.length > 3) return 'Demasiadas recepciones en una sola operación.';
  for (const nr of nuevas) {
    const fac = String(nr.facturaProveedor || '').trim(), cai = String(nr.caiProveedor || '').trim().toUpperCase().slice(0, 60);
    if (!/^\d{3}-\d{3}-\d{2}-\d{8}$/.test(fac)) return 'El número de factura del proveedor debe tener el formato 000-000-00-00000000.';
    if (cai.length < 10) return 'Falta el CAI de la factura del proveedor.';
    const fFac = String(nr.fechaFactura || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fFac) || fFac > hoy()) return 'La fecha de la factura del proveedor no es válida.';
    const usada = await tx`select 1 from sarfact.documentos d, jsonb_array_elements(coalesce(d.doc->'recepciones', '[]'::jsonb)) r
                            where d.empresa_id = ${s.empresaId} and d.col = 'ordenesCompra' and not d.deleted
                              and (d.doc->>'proveedorId')::bigint = ${n(doc.proveedorId)} and r->>'facturaProveedor' = ${fac} limit 1`;
    if (usada.length || (doc.recepciones || []).some((r: P) => r.facturaProveedor === fac)) return 'La factura ' + fac + ' de este proveedor ya fue recibida.';
    const items: P[] = [];
    for (const it of (Array.isArray(nr.items) ? nr.items : [])) {
      const oi = (doc.items || []).find((x: P) => n(x.prodId) === n(it?.prodId));
      const qty = r2c(n(it?.qty)), costo = r2c(n(it?.costo));
      if (!oi) return 'Un producto recibido no está en la orden.';
      if (qty < 0 || costo < 0) return 'Cantidades o costos no válidos en la recepción.';
      if (qty > 0) items.push({ prodId: n(oi.prodId), codigo: oi.codigo, nombre: oi.nombre, qty, costo, isv: n(oi.isv) });
    }
    if (!items.length) return 'La recepción no tiene cantidades.';
    const t = totalesOrden(items);
    doc.recepciones = [...(doc.recepciones || []), {
      uid: String(nr.uid).slice(0, 40), seq: (doc.recepciones || []).length + 1, fecha: hoy(), hora: new Date().toLocaleTimeString('es-HN', { timeZone: ZONA }),
      facturaProveedor: fac, caiProveedor: cai, fechaFactura: fFac, items, ...t,
      pago: ['caja', 'aparte', 'credito'].includes(String(nr.pago)) ? String(nr.pago) : 'credito', actualizarCosto: !!nr.actualizarCosto, usuario: s.usuario,
    }];
  }
  // ¿Ya llegó todo lo pedido?
  const completa = (doc.items || []).every((oi: P) => (doc.recepciones || []).reduce((a: number, r: P) =>
    a + (r.items || []).filter((x: P) => n(x.prodId) === n(oi.prodId)).reduce((b: number, x: P) => b + n(x.qty), 0), 0) >= n(oi.qty) - 1e-9);
  doc.estado = completa ? 'recibida' : 'parcial';
  return '';
}
/** Revisa y completa un comprobante de retención nuevo. Devuelve el motivo del rechazo o '' si está bien. */
async function validarRetencion(tx: any, s: Sesion, datos: P, doc: P): Promise<string> {
  const re = /^(\d{3}-\d{3}-\d{2}-)(\d{8})$/;
  const a = re.exec(String(datos.retRangoDesde || '').trim()), b = re.exec(String(datos.retRangoHasta || '').trim());
  if (!a || !b || a[1] !== b[1]) return 'Registra el CAI y el rango de comprobantes de retención en Mi Empresa.';
  const lim = String(datos.retFechaLimite || '');
  if (/^\d{4}-\d{2}-\d{2}$/.test(lim) && hoy() > lim) return 'La fecha límite del CAI de retenciones (' + lim + ') ya pasó.';
  const [pv] = await tx`select doc from sarfact.documentos where empresa_id = ${s.empresaId} and col = 'proveedores' and id = ${n(doc.proveedorId)} and not deleted`;
  if (!pv) return 'El proveedor del comprobante no existe.';
  const tipos = tiposRetencionEmpresa(datos);
  const entrada = Array.isArray(doc.lineas) ? doc.lineas : [];
  if (!entrada.length || entrada.length > 100) return 'El comprobante necesita al menos una factura con su tipo de retención.';
  const lineas: P[] = [], vistos = new Set<string>();
  for (const l of entrada) {
    const t = tipos.find((x: P) => String(x.id) === String(l?.tipoId));
    if (!t) return 'Un tipo de retención ya no existe. Recarga y vuelve a intentarlo.';
    let fac = String(l?.facturaProveedor || '').trim(), cai = String(l?.caiProveedor || '').trim().toUpperCase().slice(0, 60), fFac = String(l?.fechaFactura || ''), base = r2c(n(l?.base));
    let ocId = 0, recUid = '';
    if (l?.recUid) {   // factura recibida por orden de compra: los datos salen de la recepción
      const [ox] = await tx`select doc from sarfact.documentos where empresa_id = ${s.empresaId} and col = 'ordenesCompra' and id = ${n(l.ocId)} and not deleted`;
      const rec = ox && (ox.doc.recepciones || []).find((r: P) => r.uid === String(l.recUid));
      if (!rec || n(ox.doc.proveedorId) !== n(doc.proveedorId)) return 'Una factura del comprobante no pertenece a este proveedor.';
      fac = rec.facturaProveedor; cai = rec.caiProveedor; fFac = rec.fechaFactura; base = r2c(n(rec.subtotal)); ocId = n(l.ocId); recUid = rec.uid;
    }
    if (!/^\d{3}-\d{3}-\d{2}-\d{8}$/.test(fac)) return 'El número de factura debe tener el formato 000-000-00-00000000.';
    if (cai.length < 10) return 'Falta el CAI de la factura ' + fac + '.';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fFac) || fFac > hoy()) return 'La fecha de la factura ' + fac + ' no es válida.';
    if (!(base > 0)) return 'El valor de la factura ' + fac + ' debe ser mayor que cero.';
    const clave = fac + '|' + t.id;
    if (vistos.has(clave)) return 'La factura ' + fac + ' lleva dos veces «' + t.nombre + '».';
    vistos.add(clave);
    const [ya] = await tx`select d.doc->>'numero' as numero from sarfact.documentos d, jsonb_array_elements(coalesce(d.doc->'lineas', '[]'::jsonb)) x
                           where d.empresa_id = ${s.empresaId} and d.col = 'retenciones' and not d.deleted and coalesce(d.doc->>'estado','') <> 'anulada'
                             and (d.doc->>'proveedorId')::bigint = ${n(doc.proveedorId)} and x->>'facturaProveedor' = ${fac} and x->>'tipoId' = ${String(t.id)} limit 1`;
    if (ya) return 'La factura ' + fac + ' ya tiene «' + t.nombre + '» en el comprobante ' + ya.numero + '.';
    lineas.push({ tipoId: String(t.id), nombre: String(t.nombre).slice(0, 120), pct: r2c(n(t.pct)), leyenda: String(t.leyenda || '').slice(0, 600),
                  facturaProveedor: fac, caiProveedor: cai, fechaFactura: fFac, base, importe: r2c(base * n(t.pct) / 100), ocId, recUid });
  }
  const [{ m }] = await tx`select coalesce(max(right(doc->>'numero', 8)::bigint), 0)::bigint as m from sarfact.documentos
                            where empresa_id = ${s.empresaId} and col = 'retenciones' and doc->>'numero' like ${a[1] + '%'}`;
  const num = Math.max(n(m) + 1, Number(a[2]));
  if (num > Number(b[2])) return 'El rango autorizado de comprobantes de retención se agotó (' + datos.retRangoHasta + ').';
  Object.assign(doc, {
    numero: a[1] + pad8(num), fecha: hoy(), proveedorId: n(doc.proveedorId), proveedorNombre: pv.doc.nombre || '', proveedorRtn: pv.doc.rtn || '',
    lineas, total: r2c(lineas.reduce((x, l) => x + l.importe, 0)), cai: String(datos.retCai || ''), rangoDesde: datos.retRangoDesde, rangoHasta: datos.retRangoHasta,
    fechaLimite: lim, estado: 'emitida', usuario: s.usuario, anuladaPor: '', anuladaEl: '',
  });
  return '';
}
// ------------------------------------------- abonos a ventas al crédito
/** Abonos que trae el navegador y no están guardados, comparados con lo que ya tiene el servidor. */
function abonosNuevosCpc(previo: P | null, docIn: P): { conRecibo: P[]; simples: P[] } {
  const guardados: P[] = previo?.abonos || [], uids = new Set(guardados.map(a => String(a.uid || '')).filter(Boolean));
  const firma = (a: P) => [a.fecha, a.hora, n(a.monto), a.metodo, a.ref].join('|');
  const vistos = new Map<string, number>();
  for (const a of guardados) if (!a.uid) vistos.set(firma(a), (vistos.get(firma(a)) || 0) + 1);
  const conRecibo: P[] = [], simples: P[] = [];
  for (const a of (Array.isArray(docIn.abonos) ? docIn.abonos : [])) {
    if (!a || typeof a !== 'object') continue;
    if (typeof a.uid === 'string' && a.uid) { if (!uids.has(a.uid)) conRecibo.push(a); continue; }
    const k = firma(a), q = vistos.get(k) || 0;
    if (q > 0) vistos.set(k, q - 1); else simples.push(a);
  }
  return { conRecibo, simples };
}
/** Motivo por el que una cuenta no puede recibir el abono ('' si puede) y a qué cliente pertenece. */
async function revisarAbonoCpc(tx: any, s: Sesion, previo: P, a: P): Promise<{ motivo: string; cliente: string }> {
  const no = (motivo: string) => ({ motivo, cliente: '' }), monto = r2c(n(a.monto)), num = String(previo.numero || '');
  if (!(monto > 0)) return no('El abono a la factura ' + num + ' debe ser mayor que cero.');
  if (monto > r2c(n(previo.saldo)) + 0.004) return no('El abono supera el saldo de la factura ' + num + ' (L ' + n(previo.saldo).toFixed(2) + ').');
  const [k] = await tx`select doc->>'numero' as numero from sarfact.documentos where empresa_id = ${s.empresaId} and col = 'contratos' and not deleted
                        and doc->>'facturaId' = ${String(previo.facturaId)} and coalesce(doc->>'estado','') <> 'anulado' limit 1`;
  if (k) return no('La factura ' + num + ' está en el contrato a plazos ' + k.numero + ': cobra la cuota desde Ventas a plazos.');
  const [f] = await tx`select doc from sarfact.documentos where empresa_id = ${s.empresaId} and col = 'facturas' and id = ${n(previo.facturaId)} and not deleted`;
  if (f && f.doc.estado === 'cancelada') return no('La factura ' + num + ' está anulada.');
  const [c] = n(previo.clienteId) > 0 ? await tx`select doc from sarfact.documentos where empresa_id = ${s.empresaId} and col = 'clientes' and id = ${n(previo.clienteId)} and not deleted` : [];
  const rtn = String((c ? c.doc.rtn : previo.clienteRtn || f?.doc.clienteRtn) || '').replace(/\D/g, '');
  const nombre = String(previo.clienteNombre || f?.doc.clienteNombre || '').trim().toLowerCase();
  return { motivo: '', cliente: rtn.length >= 13 ? 'r' + rtn : n(previo.clienteId) > 0 ? 'c' + n(previo.clienteId) : nombre ? 'n' + nombre : 'f' + n(previo.facturaId) };
}
/** Antes de guardar: un pago puede cubrir varias facturas con un solo recibo. Si una no lo admite, no se aplica ninguna. */
async function revisarCobros(tx: any, s: Sesion, ops: P[], cerrado: string): Promise<Map<string, P>> {
  const cobros = new Map<string, P>();
  for (const o of ops) {
    if (o?.col !== 'cuentasPorCobrar' || o.op === 'delete' || !Array.isArray(o.doc?.abonos) || !o.doc.abonos.some((a: P) => a?.uid)) continue;
    const id = n(o.doc.id || o.id);
    const [d] = await tx`select doc from sarfact.documentos where empresa_id = ${s.empresaId} and col = 'cuentasPorCobrar' and id = ${id} and not deleted`;
    const nuevos = abonosNuevosCpc(d ? d.doc : null, o.doc).conRecibo;
    for (const a of nuevos) {
      const uid = String(a.cobro || a.uid).slice(0, 40), c = cobros.get(uid) || { motivo: '', cliente: '', cuentas: 0, metodo: '', ref: '', seq: 0 };
      if (!cobros.has(uid)) {
        cobros.set(uid, c);
        c.metodo = METODOS_PAGO.includes(String(a.metodo)) ? String(a.metodo) : 'efectivo'; c.ref = String(a.ref || '').trim().slice(0, 80);
        const [ya] = await tx`select 1 from sarfact.documentos d, jsonb_array_elements(coalesce(d.doc->'abonos', '[]'::jsonb)) x
                               where d.empresa_id = ${s.empresaId} and d.col = 'cuentasPorCobrar' and x->>'cobro' = ${uid} limit 1`;
        if (ya) c.motivo = 'Ese recibo ya se emitió: vuelve a abrir el cobro.';
        else if (cerrado && hoy().slice(0, 7) <= cerrado) c.motivo = 'El período hasta ' + cerrado + ' está cerrado: no se pueden registrar abonos.';
      }
      if (c.motivo) continue;
      if (!d) { c.motivo = 'La cuenta por cobrar no existe.'; continue; }
      if (nuevos.length > 1) { c.motivo = 'Solo se admite un abono por factura en cada recibo.'; continue; }
      if (++c.cuentas > 60) { c.motivo = 'Demasiadas facturas en un solo recibo.'; continue; }
      const r = await revisarAbonoCpc(tx, s, d.doc, a);
      if (r.motivo) c.motivo = r.motivo;
      else if (c.cliente && c.cliente !== r.cliente) c.motivo = 'Las facturas de un recibo deben ser del mismo cliente.';
      c.cliente = r.cliente;
    }
  }
  return cobros;
}
/** Guarda los abonos de una cuenta: parte de lo que tiene el servidor y solo agrega lo nuevo. */
async function aplicarAbonosCpc(tx: any, s: Sesion, previo: P | null, doc: P, docIn: P, id: number, cobros: Map<string, P>): Promise<{ motivo: string; nuevos: P[] }> {
  const sinRecibo = ({ uid: _u, cobro: _c, recibo: _r, reciboSeq: _q, ...a }: P) => a;
  const { conRecibo, simples } = abonosNuevosCpc(previo, docIn);
  if (!conRecibo.length && !(previo?.abonos || []).some((a: P) => a.recibo)) {
    if (Array.isArray(doc.abonos)) doc.abonos = doc.abonos.filter((a: P) => a && typeof a === 'object').map(sinRecibo);
    return { motivo: '', nuevos: [] };
  }
  if (!previo) return { motivo: 'La cuenta por cobrar no existe.', nuevos: [] };
  const contrato = { contratoId: doc.contratoId ?? previo.contratoId, contratoNumero: doc.contratoNumero ?? previo.contratoNumero };
  Object.keys(doc).forEach(k => delete doc[k]); Object.assign(doc, previo, { id });
  for (const [k, v] of Object.entries(contrato)) if (v !== undefined) doc[k] = v;
  doc.abonos = [...(previo.abonos || []), ...simples.map(sinRecibo)];
  doc.saldo = Math.max(0, r2c(n(previo.saldo) - simples.reduce((x, a) => x + n(a.monto), 0)));
  const nuevos: P[] = [];
  for (const a of conRecibo) {
    const uid = String(a.cobro || a.uid).slice(0, 40), c = cobros.get(uid);
    if (!c || c.motivo) return { motivo: c?.motivo || 'El recibo no se pudo registrar.', nuevos: [] };
    const monto = r2c(n(a.monto));
    if (monto > doc.saldo + 0.004) return { motivo: 'El abono supera el saldo de la factura ' + (doc.numero || '') + '.', nuevos: [] };
    if (!c.seq) {
      const [{ m }] = await tx`select coalesce(max((x->>'reciboSeq')::int), 0)::int as m from sarfact.documentos d, jsonb_array_elements(coalesce(d.doc->'abonos', '[]'::jsonb)) x
                                where d.empresa_id = ${s.empresaId} and d.col = 'cuentasPorCobrar'`;
      c.seq = n(m) + 1; c.hora = new Date().toLocaleTimeString('es-HN', { timeZone: ZONA });
    }
    const saldoAntes = doc.saldo; doc.saldo = Math.max(0, r2c(saldoAntes - monto));
    const ab = { uid: String(a.uid).slice(0, 40), cobro: uid, reciboSeq: c.seq, recibo: 'RA-' + String(c.seq).padStart(6, '0'), fecha: hoy(), hora: c.hora,
                 monto, metodo: c.metodo, ref: c.ref, saldoAntes, saldoDespues: doc.saldo, usuario: s.usuario };
    doc.abonos.push(ab); nuevos.push(ab);
  }
  return { motivo: '', nuevos };
}
// ------------------------------------------------------------- apartados
const pctEmp = (v: unknown, def: number, max: number) => { const x = parseFloat(String(v ?? '')); return isNaN(x) ? def : Math.max(0, Math.min(max, x)); };
async function siguienteReciboApartado(tx: any, s: Sesion) {
  const [{ m }] = await tx`select coalesce(max((a->>'reciboSeq')::int), 0)::int as m
                             from sarfact.documentos d, jsonb_array_elements(coalesce(d.doc->'abonos', '[]'::jsonb)) a
                            where d.empresa_id = ${s.empresaId} and d.col = 'apartados'`;
  return n(m);
}
function abonoNuevo(x: P, seq: number, s: Sesion, monto: number) {
  return { uid: String(x.uid).slice(0, 40), reciboSeq: seq, recibo: 'AB-' + String(seq).padStart(6, '0'), fecha: hoy(), hora: new Date().toLocaleTimeString('es-HN', { timeZone: ZONA }),
           monto, metodo: METODOS_PAGO_PROV.includes(String(x.metodo)) ? String(x.metodo) : 'efectivo', ref: String(x.ref || '').slice(0, 80), usuario: s.usuario };
}
/** Revisa y completa un apartado (nuevo, abono, factura, cancelación o ampliación). */
async function validarApartado(tx: any, s: Sesion, previo: P | null, doc: P, id: number, docIn: P, datos: P): Promise<{ motivo: string; accion: string }> {
  const no = (motivo: string) => ({ motivo, accion: '' });
  if (!previo) {
    const nombre = String(doc.clienteNombre || '').trim().slice(0, 120), tel = String(doc.clienteTel || '').trim().slice(0, 30);
    if (!nombre) return no('El apartado necesita el nombre del cliente.');
    if (tel.replace(/\D/g, '').length < 8) return no('El apartado necesita el teléfono del cliente.');
    const entrada = Array.isArray(doc.items) ? doc.items : [];
    if (!entrada.length || entrada.length > 50) return no('El apartado necesita al menos un producto.');
    const items: P[] = [];
    for (const it of entrada) {
      const qty = Math.round(n(it?.qty));
      const [px] = await tx`select doc from sarfact.documentos where empresa_id = ${s.empresaId} and col = 'productos' and id = ${n(it?.prodId)} and not deleted`;
      if (!px || qty < 1) return no('Un producto del apartado no existe o tiene cantidad inválida.');
      const [{ r }] = await tx`select coalesce(sum((i->>'qty')::numeric), 0) as r
                                from sarfact.documentos d, jsonb_array_elements(coalesce(d.doc->'items', '[]'::jsonb)) i
                               where d.empresa_id = ${s.empresaId} and d.col = 'apartados' and not d.deleted
                                 and coalesce(d.doc->>'estado','') in ('vigente', 'pagado') and (i->>'prodId')::bigint = ${n(it.prodId)}`;
      const ya = items.filter(x => x.prodId === n(it.prodId)).reduce((a, x) => a + x.qty, 0);
      if (n(px.doc.stock) - n(r) - ya < qty) return no('No hay suficientes unidades disponibles de ' + (px.doc.nombre || '') + ' (existencia ' + n(px.doc.stock) + ', ya apartadas ' + n(r) + ').');
      items.push({ prodId: n(it.prodId), codigo: String(px.doc.codigo || ''), nombre: String(px.doc.nombre || ''), qty, precio: r2c(n(px.doc.precio)), isv: [0, 15, 18].includes(n(px.doc.isv)) ? n(px.doc.isv) : 15 });
    }
    let sub = 0, iv = 0; for (const it of items) { const m = it.qty * it.precio; sub += m; iv += m * it.isv / 100; }
    const total = r2c(sub + iv);
    const lim = String(doc.fechaLimite || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(lim) || lim <= hoy() || lim > sumarDiasUTC(hoy(), 365)) return no('La fecha límite debe ser posterior a hoy y como máximo dentro de un año.');
    const ab = Array.isArray(docIn.abonos) ? docIn.abonos : [];
    if (ab.length !== 1 || typeof ab[0]?.uid !== 'string') return no('El apartado necesita su prima.');
    const prima = r2c(n(ab[0].monto)), minimo = r2c(total * pctEmp(datos.apartadoPrima, 20, 100) / 100);
    if (prima < minimo - 0.005) return no('La prima mínima es L ' + minimo.toFixed(2) + '.');
    if (prima > total + 0.005) return no('La prima no puede ser mayor que el total.');
    const [{ m }] = await tx`select coalesce(max((doc->>'seq')::int), 0)::int as m from sarfact.documentos where empresa_id = ${s.empresaId} and col = 'apartados'`;
    const seq = await siguienteReciboApartado(tx, s) + 1;
    Object.keys(doc).forEach(k => delete doc[k]);
    Object.assign(doc, {
      id, seq: m + 1, numero: 'AP-' + String(m + 1).padStart(6, '0'), fecha: hoy(), clienteId: n(docIn.clienteId), clienteNombre: nombre, clienteTel: tel,
      clienteRtn: /^\d{13,14}$/.test(String(docIn.clienteRtn || '')) ? String(docIn.clienteRtn) : '', items, subtotal: r2c(sub), isv: r2c(iv), total,
      fechaLimite: lim, plazos: [], abonos: [abonoNuevo(ab[0], seq, s, prima)], obs: String(docIn.obs || '').slice(0, 200),
      estado: prima >= total - 0.005 ? 'pagado' : 'vigente', facturaId: 0, facturaNumero: '', devolucion: 0, motivoCancelacion: '', canceladoPor: '', canceladoEl: '', usuario: s.usuario,
    });
    return { motivo: '', accion: 'CREA_APARTADO' };
  }
  // Existente: el servidor parte de lo guardado y solo acepta un cambio a la vez
  const pedido = doc, pagado = () => r2c((doc.abonos || []).reduce((x: number, a: P) => x + n(a.monto), 0));
  const yaEstan = new Set((previo.abonos || []).map((a: P) => String(a.uid || '')));
  const nuevos = (Array.isArray(docIn.abonos) ? docIn.abonos : []).filter((a: P) => a && typeof a.uid === 'string' && a.uid && !yaEstan.has(a.uid));
  const quiere = { estado: String(pedido.estado || ''), lim: String(pedido.fechaLimite || ''), facturaId: n(pedido.facturaId), facturaNumero: String(pedido.facturaNumero || ''),
                   dev: r2c(n(pedido.devolucion)), motivo: String(pedido.motivoCancelacion || '').trim().slice(0, 200) };
  Object.keys(doc).forEach(k => delete doc[k]); Object.assign(doc, previo, { id });
  const activo = previo.estado === 'vigente' || previo.estado === 'pagado';
  if (nuevos.length) {
    if (previo.estado !== 'vigente') return no('El apartado ' + previo.numero + ' ya no recibe abonos.');
    if (nuevos.length > 3) return no('Demasiados abonos en una sola operación.');
    let seq = await siguienteReciboApartado(tx, s);
    for (const a of nuevos) {
      const monto = r2c(n(a.monto)), saldo = r2c(n(doc.total) - pagado());
      if (!(monto > 0)) return no('El abono debe ser mayor que cero.');
      if (monto > saldo + 0.005) return no('El abono supera el saldo del apartado (L ' + saldo.toFixed(2) + ').');
      doc.abonos = [...(doc.abonos || []), abonoNuevo(a, ++seq, s, monto)];
    }
    if (pagado() >= r2c(n(doc.total)) - 0.005) doc.estado = 'pagado';
    return { motivo: '', accion: 'ABONO_APARTADO' };
  }
  if (quiere.estado === 'cancelado' && activo) {
    if (!quiere.motivo) return no('Escribe el motivo de la cancelación.');
    if (quiere.dev < 0 || quiere.dev > pagado() + 0.005) return no('La devolución no puede ser mayor que lo abonado (L ' + pagado().toFixed(2) + ').');
    Object.assign(doc, { estado: 'cancelado', devolucion: quiere.dev, motivoCancelacion: quiere.motivo, canceladoPor: s.usuario, canceladoEl: new Date().toISOString() });
    return { motivo: '', accion: 'CANCELA_APARTADO' };
  }
  if (quiere.estado === 'facturado' && previo.estado !== 'facturado') {
    if (previo.estado !== 'pagado') return no('El apartado ' + previo.numero + ' todavía tiene saldo pendiente.');
    const [fx] = await tx`select doc from sarfact.documentos where empresa_id = ${s.empresaId} and col = 'facturas' and id = ${quiere.facturaId} and not deleted`;
    if (fx && fx.doc.estado === 'cancelada') return no('La factura del apartado está anulada.');
    Object.assign(doc, { estado: 'facturado', facturaId: quiere.facturaId, facturaNumero: fx ? String(fx.doc.numero || '') : quiere.facturaNumero.slice(0, 40) });
    return { motivo: '', accion: 'FACTURA_APARTADO' };
  }
  if (quiere.lim && quiere.lim !== previo.fechaLimite) {
    if (previo.estado !== 'vigente') return no('Solo se amplía el plazo de un apartado vigente.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(quiere.lim) || quiere.lim <= previo.fechaLimite || quiere.lim <= hoy() || quiere.lim > sumarDiasUTC(hoy(), 365)) return no('La nueva fecha límite no es válida.');
    doc.plazos = [...(previo.plazos || []), { de: previo.fechaLimite, a: quiere.lim, usuario: s.usuario, fecha: hoy() }];
    doc.fechaLimite = quiere.lim;
    return { motivo: '', accion: 'AMPLIA_APARTADO' };
  }
  return { motivo: '', accion: 'EDITA_APARTADOS' };   // sin cambios reales: se deja igual
}
// ---------------------------------------------------------------- bancos
const TIPOS_MOV_BANCO = ['deposito', 'nc', 'retiro', 'cheque', 'transferencia', 'nd', 'traspaso'];
const ENTRADAS_BANCO = ['deposito', 'nc'];
const METODOS_COBRO_BANCO = ['tarjeta', 'transferencia', 'cheque'];
const fechaOk = (v: unknown) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));
/** Efecto del movimiento sobre una cuenta (+ entra, − sale, 0 no la toca). */
function efectoMov(m: P, cuentaId: number) {
  if (m.estado === 'anulado') return 0;
  const monto = n(m.monto);
  if (m.tipo === 'traspaso') return n(m.cuentaDestinoId) === cuentaId ? monto : n(m.cuentaId) === cuentaId ? -monto : 0;
  if (n(m.cuentaId) !== cuentaId) return 0;
  return ENTRADAS_BANCO.includes(m.tipo) ? monto : -monto;
}
async function movsDeCuenta(tx: any, s: Sesion, cuentaId: number): Promise<P[]> {
  const r = await tx`select id, doc from sarfact.documentos where empresa_id = ${s.empresaId} and col = 'movBancos' and not deleted
                       and coalesce(doc->>'estado','') <> 'anulado'
                       and ((doc->>'cuentaId')::bigint = ${cuentaId} or (doc->>'cuentaDestinoId')::bigint = ${cuentaId})`;
  return r.map((x: P) => ({ ...x.doc, id: n(x.id) }));
}
async function cuentaBanco(tx: any, s: Sesion, id: number): Promise<P | null> {
  const [c] = await tx`select doc from sarfact.documentos where empresa_id = ${s.empresaId} and col = 'cuentasBanco' and id = ${id} and not deleted`;
  return c ? { ...c.doc, id } : null;
}
async function concsDeCuenta(tx: any, s: Sesion, cuentaId: number): Promise<P[]> {
  const r = await tx`select id, doc from sarfact.documentos where empresa_id = ${s.empresaId} and col = 'conciliaciones' and not deleted
                       and coalesce(doc->>'estado','') <> 'anulada' and (doc->>'cuentaId')::bigint = ${cuentaId}`;
  return r.map((x: P) => ({ ...x.doc, id: n(x.id) }));
}
const ultimoCorte = (concs: P[]) => concs.reduce((m, c) => (String(c.fechaCorte) > m ? String(c.fechaCorte) : m), '');
const saldoCuentaAl = (cta: P, movs: P[], hasta = '9999-12-31') =>
  r2c(n(cta.saldoInicial) + movs.filter(m => String(m.fecha) <= hasta).reduce((a, m) => a + efectoMov(m, n(cta.id)), 0));
async function siguienteMovBanco(tx: any, s: Sesion) {
  const [{ m }] = await tx`select coalesce(max((doc->>'seq')::int), 0)::int as m from sarfact.documentos where empresa_id = ${s.empresaId} and col = 'movBancos'`;
  return n(m) + 1;
}
async function siguienteCheque(tx: any, s: Sesion, cta: P) {
  const [{ m }] = await tx`select coalesce(max((doc->>'chequeNumero')::bigint), 0)::bigint as m from sarfact.documentos
                            where empresa_id = ${s.empresaId} and col = 'movBancos' and (doc->>'cuentaId')::bigint = ${n(cta.id)} and doc->>'tipo' = 'cheque'`;
  return Math.max(n(m) + 1, Math.max(1, Math.round(n(cta.chequeInicial)) || 1));
}
/** Revisa una cuenta bancaria nueva o editada. */
async function validarCuentaBanco(tx: any, s: Sesion, previo: P | null, doc: P, id: number): Promise<string> {
  const banco = String(doc.banco || '').trim().slice(0, 60), numero = String(doc.numero || '').trim().slice(0, 40);
  if (!banco || !numero) return 'La cuenta necesita el banco y el número de cuenta.';
  const fi = String(doc.fechaInicial || '');
  if (!fechaOk(fi) || fi > hoy()) return 'La fecha del saldo inicial no es válida.';
  const out: P = {
    id, banco, numero, alias: String(doc.alias || '').trim().slice(0, 60), tipo: doc.tipo === 'ahorro' ? 'ahorro' : 'cheques',
    moneda: doc.moneda === 'USD' ? 'USD' : 'HNL', saldoInicial: r2c(n(doc.saldoInicial)), fechaInicial: fi,
    chequeInicial: Math.max(1, Math.min(99_999_999, Math.round(n(doc.chequeInicial)) || 1)), sobregiro: !!doc.sobregiro,
    comisionTarjeta: Math.max(0, Math.min(20, r2c(n(doc.comisionTarjeta)))),
    metodos: (Array.isArray(doc.metodos) ? doc.metodos : []).filter((x: unknown) => METODOS_COBRO_BANCO.includes(String(x))),
    activa: doc.activa !== false, obs: String(doc.obs || '').slice(0, 200),
  };
  if (previo) {
    const movs = await movsDeCuenta(tx, s, id), concs = await concsDeCuenta(tx, s, id);
    if (movs.length && out.moneda !== previo.moneda) return 'La cuenta ya tiene movimientos: no se puede cambiar la moneda.';
    if (concs.length && (out.saldoInicial !== r2c(n(previo.saldoInicial)) || out.fechaInicial !== previo.fechaInicial))
      return 'La cuenta ya tiene conciliaciones: el saldo inicial y su fecha no se pueden cambiar.';
    if (movs.some(m => String(m.fecha) < out.fechaInicial)) return 'Hay movimientos anteriores a esa fecha de saldo inicial.';
  }
  Object.keys(doc).forEach(k => delete doc[k]); Object.assign(doc, out);
  return '';
}
/** Monto de un cobro con tarjeta, transferencia o cheque, leído de su documento. Clave: F|C|A|K|P:id[:índice o uid]. */
async function cobroBanco(tx: any, s: Sesion, clave: string): Promise<P | null> {
  const [t, idS, sub] = String(clave).split(':'), docId = n(idS);
  const col = ({ F: 'facturas', C: 'cuentasPorCobrar', A: 'apartados', K: 'contratos', P: 'contratos' } as P)[t];
  if (!col || !(docId > 0)) return null;
  const [x] = await tx`select doc from sarfact.documentos where empresa_id = ${s.empresaId} and col = ${col} and id = ${docId} and not deleted`;
  if (!x) return null;
  const d = x.doc, ok = (m: unknown) => METODOS_COBRO_BANCO.includes(String(m));
  if (t === 'F') {   // contado; si la factura tuvo cuenta por cobrar, sus cobros se toman de los abonos
    if (d.estado === 'cancelada' || d.estado === 'credito') return null;
    const [cx] = await tx`select 1 from sarfact.documentos where empresa_id = ${s.empresaId} and col = 'cuentasPorCobrar' and not deleted
                           and doc->>'facturaId' = ${String(docId)} limit 1`;
    if (cx) return null;
    const p = (Array.isArray(d.pagos) ? d.pagos : [])[n(sub)];
    return p && ok(p.metodo) ? { monto: r2c(n(p.monto)), metodo: p.metodo } : null;
  }
  if (t === 'C') { const a = (d.abonos || [])[n(sub)]; return a && ok(a.metodo) && !/^RC-\d{6}/.test(String(a.ref || '')) ? { monto: r2c(n(a.monto)), metodo: a.metodo } : null; }
  if (t === 'A') { const a = (d.abonos || []).find((z: P) => z.uid === sub); return a && ok(a.metodo) ? { monto: r2c(n(a.monto)), metodo: a.metodo } : null; }
  if (t === 'K') { const a = (d.pagos || []).find((z: P) => z.uid === sub); return a && ok(a.metodo) ? { monto: r2c(n(a.monto)), metodo: a.metodo } : null; }
  if (t === 'P') return d.estado !== 'anulado' && n(d.prima) > 0 && ok(d.primaMetodo) ? { monto: r2c(n(d.prima)), metodo: d.primaMetodo } : null;
  return null;
}
async function fechaMovValida(tx: any, s: Sesion, cta: P, fecha: string): Promise<string> {
  if (!fechaOk(fecha) || fecha > hoy()) return 'La fecha del movimiento no es válida.';
  if (fecha < String(cta.fechaInicial || '')) return 'La fecha es anterior al saldo inicial de la cuenta ' + (cta.alias || cta.numero) + '.';
  const corte = ultimoCorte(await concsDeCuenta(tx, s, n(cta.id)));
  if (corte && fecha <= corte) return 'La cuenta ' + (cta.alias || cta.numero) + ' ya está conciliada hasta el ' + corte + ': usa una fecha posterior.';
  return '';
}
async function sinFondos(tx: any, s: Sesion, cta: P, monto: number): Promise<string> {
  if (cta.sobregiro) return '';
  const saldo = saldoCuentaAl(cta, await movsDeCuenta(tx, s, n(cta.id)));
  return saldo - monto < -0.005 ? 'Fondos insuficientes en ' + (cta.alias || cta.numero) + ' (saldo L ' + saldo.toFixed(2) + '). Si la cuenta permite sobregiro, actívalo en su configuración.' : '';
}
async function estaConciliado(tx: any, s: Sesion, m: P) {
  const ctas = [n(m.cuentaId)]; if (m.tipo === 'traspaso') ctas.push(n(m.cuentaDestinoId));
  for (const c of ctas) if ((await concsDeCuenta(tx, s, c)).some(x => (x.movs || []).map(Number).includes(n(m.id)))) return true;
  return false;
}
/** Revisa un movimiento bancario nuevo o su anulación. */
async function validarMovBanco(tx: any, s: Sesion, previo: P | null, doc: P, id: number, docIn: P): Promise<{ motivo: string; accion: string }> {
  const no = (motivo: string) => ({ motivo, accion: '' });
  if (previo) {
    const anular = previo.estado !== 'anulado' && doc.estado === 'anulado', motivo = String(doc.motivoAnulacion || '').trim().slice(0, 200);
    Object.keys(doc).forEach(k => delete doc[k]); Object.assign(doc, previo, { id });
    if (!anular) return { motivo: '', accion: 'EDITA_MOVBANCOS' };
    if (previo.origen === 'gasto') return no('Este movimiento salió del gasto ' + (previo.origenNumero || '') + ': anúlalo en Gastos y caja chica.');
    if (previo.origen === 'compra') return no('Este movimiento salió de la compra ' + (previo.origenNumero || '') + ' y no se anula por separado.');
    if (previo.origen === 'pagoProveedor') return no('Este movimiento salió del pago ' + (previo.origenNumero || '') + ': anula el pago a proveedor.');
    if (!motivo) return no('Escribe el motivo de la anulación.');
    if (await estaConciliado(tx, s, previo)) return no('El movimiento ya está en una conciliación: anula primero la conciliación.');
    Object.assign(doc, { estado: 'anulado', anuladoPor: s.usuario, anuladoEl: new Date().toISOString(), motivoAnulacion: motivo });
    return { motivo: '', accion: 'ANULA_MOV_BANCO' };
  }
  const tipo = String(doc.tipo || '');
  if (!TIPOS_MOV_BANCO.includes(tipo)) return no('Tipo de movimiento no válido.');
  const cta = await cuentaBanco(tx, s, n(doc.cuentaId));
  if (!cta || cta.activa === false) return no('La cuenta bancaria no existe o está inactiva.');
  const fecha = String(doc.fecha || '');
  let m = await fechaMovValida(tx, s, cta, fecha); if (m) return no(m);
  const origen = ['caja', 'cobros'].includes(String(doc.origen)) ? String(doc.origen) : 'manual';
  let monto = r2c(n(doc.monto)), bruto = 0, comision = 0, cobros: P[] = [];
  if (origen === 'cobros') {
    if (tipo !== 'deposito') return no('Los cobros se acreditan con un depósito.');
    const entrada = Array.isArray(docIn.cobros) ? docIn.cobros : [];
    if (!entrada.length || entrada.length > 400) return no('Marca al menos un cobro para acreditar.');
    const vistos = new Set<string>();
    for (const c of entrada) {
      const clave = String(c?.clave || '').slice(0, 80);
      if (vistos.has(clave)) return no('Un cobro aparece dos veces.');
      vistos.add(clave);
      const x = await cobroBanco(tx, s, clave);
      if (!x) return no('Un cobro ya no existe o no es con tarjeta, transferencia o cheque. Recarga e inténtalo de nuevo.');
      const [ya] = await tx`select d.doc->>'numero' as numero from sarfact.documentos d, jsonb_array_elements(coalesce(d.doc->'cobros', '[]'::jsonb)) z
                             where d.empresa_id = ${s.empresaId} and d.col = 'movBancos' and not d.deleted and coalesce(d.doc->>'estado','') <> 'anulado'
                               and z->>'clave' = ${clave} limit 1`;
      if (ya) return no('Un cobro ya fue acreditado en ' + ya.numero + '.');
      cobros.push({ clave, monto: x.monto, metodo: x.metodo, desc: String(c?.desc || '').slice(0, 120) });
      bruto += x.monto;
    }
    bruto = r2c(bruto); comision = r2c(n(doc.comision));
    if (comision < 0 || comision >= bruto) return no('La comisión no es válida.');
    monto = r2c(bruto - comision);
  }
  if (!(monto > 0) || monto > 999_999_999) return no('El monto debe ser mayor que cero.');
  const beneficiario = String(doc.beneficiario || '').trim().slice(0, 120), concepto = String(doc.concepto || '').trim().slice(0, 200);
  if (tipo === 'cheque' && !beneficiario) return no('El cheque necesita el nombre del beneficiario.');
  if (!concepto && origen === 'manual') return no('Escribe el concepto del movimiento.');
  let destino: P | null = null;
  if (tipo === 'traspaso') {
    destino = await cuentaBanco(tx, s, n(doc.cuentaDestinoId));
    if (!destino || destino.activa === false || n(destino.id) === n(cta.id)) return no('Elige una cuenta de destino distinta y activa.');
    if (destino.moneda !== cta.moneda) return no('Las dos cuentas del traspaso deben ser de la misma moneda.');
    m = await fechaMovValida(tx, s, destino, fecha); if (m) return no(m);
  }
  if (!ENTRADAS_BANCO.includes(tipo)) { m = await sinFondos(tx, s, cta, monto); if (m) return no(m); }
  const seq = await siguienteMovBanco(tx, s);
  Object.keys(doc).forEach(k => delete doc[k]);
  Object.assign(doc, {
    id, seq, numero: 'MB-' + String(seq).padStart(6, '0'), cuentaId: n(cta.id), cuentaDestinoId: destino ? n(destino.id) : 0, fecha, tipo, monto,
    beneficiario, concepto, categoria: String(docIn.categoria || '').slice(0, 40), categoriaNombre: String(docIn.categoriaNombre || '').slice(0, 80),
    ref: String(docIn.ref || '').trim().slice(0, 60), chequeNumero: tipo === 'cheque' ? await siguienteCheque(tx, s, cta) : 0,
    cobros, bruto: origen === 'cobros' ? bruto : 0, comision, origen, origenId: 0, origenNumero: '',
    estado: 'vigente', usuario: s.usuario, anuladoPor: '', anuladoEl: '', motivoAnulacion: '',
  });
  return { motivo: '', accion: tipo === 'cheque' ? 'CHEQUE_BANCO' : tipo === 'traspaso' ? 'TRASPASO_BANCO' : origen === 'cobros' ? 'ACREDITA_COBROS' : 'MOV_BANCO' };
}
/** Pago a proveedor desde una cuenta: prepara el cheque o la transferencia que se guarda junto con el pago. */
async function prepararMovPago(tx: any, s: Sesion, pp: P, ppId: number, extra: P = {}): Promise<{ motivo: string; mov: P | null }> {
  const cta = await cuentaBanco(tx, s, n(pp.cuentaId));
  if (!cta || cta.activa === false) return { motivo: 'Elige una cuenta bancaria activa para el pago.', mov: null };
  if (cta.moneda !== 'HNL') return { motivo: 'Los pagos salen de una cuenta en lempiras.', mov: null };
  if (!['cheque', 'transferencia'].includes(String(pp.metodo))) return { motivo: 'Desde una cuenta bancaria se paga con cheque o transferencia.', mov: null };
  let m = await fechaMovValida(tx, s, cta, String(pp.fecha)); if (m) return { motivo: m, mov: null };
  m = await sinFondos(tx, s, cta, n(pp.monto)); if (m) return { motivo: m, mov: null };
  const seq = await siguienteMovBanco(tx, s), cheque = pp.metodo === 'cheque' ? await siguienteCheque(tx, s, cta) : 0;
  const mov = {
    id: 8_000_000_000_000 + seq, seq, numero: 'MB-' + String(seq).padStart(6, '0'), cuentaId: n(cta.id), cuentaDestinoId: 0, fecha: pp.fecha,
    tipo: pp.metodo, monto: r2c(n(pp.monto)), beneficiario: pp.proveedorNombre, concepto: 'Pago ' + pp.numero + ' · facturas ' + (pp.aplicaciones || []).map((a: P) => a.facturaProveedor).join(', '),
    categoria: 'pago_proveedores', categoriaNombre: 'Pago a proveedores', ref: pp.metodo === 'cheque' ? '' : String(pp.ref || ''), chequeNumero: cheque,
    cobros: [], bruto: 0, comision: 0, origen: 'pagoProveedor', origenId: ppId, origenNumero: pp.numero,
    estado: 'vigente', usuario: s.usuario, anuladoPor: '', anuladoEl: '', motivoAnulacion: '', ...extra,
  };
  pp.cuentaId = n(cta.id); pp.movId = mov.id; pp.movNumero = mov.numero;
  if (cheque) pp.ref = 'Cheque #' + cheque;
  return { motivo: '', mov };
}
/** Al anular un pago a proveedor se anula su movimiento bancario (si no está conciliado). */
async function anularMovDePago(tx: any, s: Sesion, pp: P, rev: number): Promise<string> {
  const [x] = await tx`select doc from sarfact.documentos where empresa_id = ${s.empresaId} and col = 'movBancos' and id = ${n(pp.movId)} and not deleted`;
  if (!x || x.doc.estado === 'anulado') return '';
  const mov = { ...x.doc, id: n(pp.movId) };
  if (await estaConciliado(tx, s, mov)) return 'El ' + (mov.tipo === 'cheque' ? 'cheque' : 'movimiento') + ' de este pago ya está conciliado en el banco: registra la devolución como un depósito.';
  Object.assign(mov, { estado: 'anulado', anuladoPor: s.usuario, anuladoEl: new Date().toISOString(), motivoAnulacion: (mov.origen === 'gasto' ? 'Anulación del gasto ' : 'Anulación del pago ') + pp.numero });
  await tx`update sarfact.documentos set doc = ${sql.json(mov)}, rev = ${rev}, updated_at = now(), updated_by = ${s.usuario}
            where empresa_id = ${s.empresaId} and col = 'movBancos' and id = ${mov.id}`;
  await bitacora(tx, s, s.empresaId, 'ANULA_MOV_BANCO', 'movBancos', mov.id, resumenDoc('movBancos', mov));
  return '';
}
// ------------------------------------------------------ gastos y caja chica
const ORIGEN_GASTO: Record<string, string> = { cajachica: 'caja chica', turno: 'caja del turno', banco: 'cuenta bancaria', aparte: 'fuera de caja' };
/** Efectivo de la caja chica: lo que se le repuso menos lo que se pagó con ella. */
async function disponibleCajaChica(tx: any, s: Sesion): Promise<number> {
  const [{ d }] = await tx`select coalesce(sum(case when doc->>'tipo' = 'reposicion' then (doc->>'monto')::numeric
                                                    when doc->>'origen' = 'cajachica' then -(doc->>'monto')::numeric else 0 end), 0) as d
                             from sarfact.documentos where empresa_id = ${s.empresaId} and col = 'gastos' and not deleted and coalesce(doc->>'estado','') <> 'anulado'`;
  return r2c(n(d));
}
/** Revisa un gasto o una reposición de caja chica. Ya guardado solo admite agregar el recibo o anularse. */
async function validarGasto(tx: any, s: Sesion, previo: P | null, doc: P, id: number, rev: number): Promise<{ motivo: string; mov: P | null; accion: string }> {
  const no = (motivo: string) => ({ motivo, mov: null, accion: '' });
  const uidRecibo = String(doc.recibo?.uid || '').slice(0, 60);
  const leerRecibo = async () => {
    if (!uidRecibo) return null;
    const [a] = await tx`select uid, mime, nombre from sarfact.adjuntos where uid = ${uidRecibo} and empresa_id = ${s.empresaId}`;
    return a ? { uid: a.uid, mime: a.mime, nombre: a.nombre } : null;
  };
  if (previo) {
    const anular = previo.estado !== 'anulado' && doc.estado === 'anulado', motivo = String(doc.motivoAnulacion || '').trim().slice(0, 200);
    const recibo = !anular && previo.estado !== 'anulado' && !previo.recibo?.uid ? await leerRecibo() : null;
    Object.keys(doc).forEach(k => delete doc[k]); Object.assign(doc, previo, { id });
    if (anular) {
      if (!motivo) return no('Escribe el motivo de la anulación.');
      if (previo.tipo === 'reposicion' && await disponibleCajaChica(tx, s) - n(previo.monto) < -0.004) return no('Ese dinero de la caja chica ya se gastó: anula primero los gastos que salieron de ella.');
      if (previo.movId) { const m = await anularMovDePago(tx, s, previo, rev); if (m) return no(m); }
      Object.assign(doc, { estado: 'anulado', anuladoPor: s.usuario, anuladoEl: new Date().toISOString(), motivoAnulacion: motivo });
      return { motivo: '', mov: null, accion: previo.tipo === 'reposicion' ? 'ANULA_REPOSICION' : 'ANULA_GASTO' };
    }
    if (recibo) { doc.recibo = recibo; return { motivo: '', mov: null, accion: 'RECIBO_GASTO' }; }
    return { motivo: '', mov: null, accion: 'EDITA_GASTOS' };
  }
  const tipo = doc.tipo === 'reposicion' ? 'reposicion' : 'gasto', origen = String(doc.origen || ''), monto = r2c(n(doc.monto));
  const fecha = origen === 'turno' ? hoy() : String(doc.fecha || '');   // lo que sale del turno abierto lleva la fecha de hoy
  if (!fechaOk(fecha) || fecha > hoy()) return no('La fecha del gasto no es válida.');
  if (!(monto > 0) || monto > 99_999_999) return no('El monto debe ser mayor que cero.');
  if (!ORIGEN_GASTO[origen] || (tipo === 'reposicion' && origen === 'cajachica')) return no('Indica de dónde salió el dinero.');
  const concepto = String(doc.concepto || '').trim().slice(0, 160) || (tipo === 'reposicion' ? 'Reposición de caja chica' : '');
  if (!concepto) return no('Escribe el concepto del gasto.');
  const categoria = tipo === 'reposicion' ? '' : String(doc.categoria || '');
  if (tipo === 'gasto' && !/^[a-z]{2,20}$/.test(categoria)) return no('Elige la categoría del gasto.');
  if (tipo === 'gasto' && origen === 'cajachica') {
    const disp = await disponibleCajaChica(tx, s);
    if (monto > disp + 0.004) return no('La caja chica solo tiene L ' + disp.toFixed(2) + '. Repónla o paga de otro lado.');
  }
  // Factura del proveedor: el desglose se revisa aquí y cada factura se registra una sola vez
  const f: P = { conFactura: false, proveedorNombre: String(doc.proveedorNombre || '').trim().slice(0, 120), proveedorRtn: '', factura: '', cai: '', exento: 0, grav15: 0, grav18: 0, isv15: 0, isv18: 0, creditoFiscal: false };
  if (tipo === 'gasto' && doc.conFactura) {
    f.conFactura = true; f.creditoFiscal = !!doc.creditoFiscal;
    f.proveedorRtn = String(doc.proveedorRtn || '').replace(/\D/g, '').slice(0, 14); f.factura = String(doc.factura || '').trim().slice(0, 40); f.cai = String(doc.cai || '').trim().toUpperCase().slice(0, 60);
    if (!f.proveedorNombre || !f.factura) return no('La factura necesita el nombre del proveedor y su número.');
    if (f.proveedorRtn && !/^\d{13,14}$/.test(f.proveedorRtn)) return no('El RTN del proveedor debe tener 14 dígitos.');
    if (f.creditoFiscal && !/^\d{14}$/.test(f.proveedorRtn)) return no('Para sumar el ISV como crédito fiscal hace falta el RTN de 14 dígitos del proveedor.');
    for (const k of ['exento', 'grav15', 'grav18', 'isv15', 'isv18']) { f[k] = r2c(n(doc[k])); if (!(f[k] >= 0)) return no('El desglose de la factura no es válido.'); }
    if (Math.abs(f.grav15 * 0.15 - f.isv15) > 0.02 || Math.abs(f.grav18 * 0.18 - f.isv18) > 0.02) return no('El ISV de la factura no corresponde con lo gravado.');
    if (Math.abs(f.exento + f.grav15 + f.grav18 + f.isv15 + f.isv18 - monto) > 0.02) return no('El desglose de la factura no suma el total del gasto.');
    if (f.creditoFiscal && !(f.isv15 + f.isv18 > 0)) f.creditoFiscal = false;
    if (f.proveedorRtn) {
      const [ya] = await tx`select doc->>'numero' as numero from sarfact.documentos where empresa_id = ${s.empresaId} and col = 'gastos' and not deleted
                             and coalesce(doc->>'estado','') <> 'anulado' and doc->>'proveedorRtn' = ${f.proveedorRtn} and doc->>'factura' = ${f.factura} limit 1`;
      if (ya) return no('La factura ' + f.factura + ' de ese proveedor ya está registrada en ' + ya.numero + '.');
      const [oc] = await tx`select d.doc->>'numero' as numero from sarfact.documentos d, jsonb_array_elements(coalesce(d.doc->'recepciones', '[]'::jsonb)) x
                             where d.empresa_id = ${s.empresaId} and d.col = 'ordenesCompra' and not d.deleted
                               and d.doc->>'proveedorRtn' = ${f.proveedorRtn} and x->>'facturaProveedor' = ${f.factura} limit 1`;
      if (oc) return no('La factura ' + f.factura + ' de ese proveedor ya entró con la orden ' + oc.numero + '.');
    }
  }
  const recibo = await leerRecibo();
  if (uidRecibo && !recibo) return no('No se encontró el recibo adjunto: vuelve a subirlo.');
  const metodo = origen === 'banco' ? (doc.metodo === 'cheque' ? 'cheque' : 'transferencia') : 'efectivo';
  const [{ m }] = await tx`select coalesce(max((doc->>'seq')::int), 0)::int as m from sarfact.documentos where empresa_id = ${s.empresaId} and col = 'gastos'`;
  const datos: P = {
    id, seq: n(m) + 1, numero: 'GA-' + String(n(m) + 1).padStart(6, '0'), tipo, fecha, hora: new Date().toLocaleTimeString('es-HN', { timeZone: ZONA }), concepto,
    categoria, categoriaNombre: tipo === 'reposicion' ? '' : String(doc.categoriaNombre || '').trim().slice(0, 60), monto, origen, metodo, ref: String(doc.ref || '').trim().slice(0, 60),
    cuentaId: origen === 'banco' ? n(doc.cuentaId) : 0, movId: 0, movNumero: '', ...f, recibo, obs: String(doc.obs || '').trim().slice(0, 200),
    estado: 'vigente', usuario: s.usuario, anuladoPor: '', anuladoEl: '', motivoAnulacion: '',
  };
  let mov: P | null = null;
  if (origen === 'banco') {
    const x = await prepararMovPago(tx, s, datos, id, {
      beneficiario: f.proveedorNombre || (tipo === 'reposicion' ? 'Caja chica' : concepto.slice(0, 120)), concepto: (tipo === 'reposicion' ? '' : 'Gasto ' + datos.numero + ' · ') + concepto,
      categoria: tipo === 'reposicion' ? 'cajachica' : 'gasto', categoriaNombre: tipo === 'reposicion' ? 'Caja chica' : datos.categoriaNombre, origen: 'gasto',
    });
    if (x.motivo) return no(x.motivo);
    mov = x.mov;
  }
  Object.keys(doc).forEach(k => delete doc[k]); Object.assign(doc, datos);
  return { motivo: '', mov, accion: tipo === 'reposicion' ? 'REPOSICION_CAJA_CHICA' : 'REGISTRA_GASTO' };
}
/** Guarda la foto o el PDF de un recibo. El tipo se comprueba por su contenido, no por lo que diga el navegador. */
async function accionSubirRecibo(p: P, s: Sesion) {
  const datos = String(p.datos || '');
  if (!datos || !/^[A-Za-z0-9+/]+={0,2}$/.test(datos)) return err('DATOS', 'El archivo del recibo no se pudo leer.');
  if (datos.length > 2_700_000) return err('TAMANO', 'El recibo pesa más de 2 MB.');
  let ini = ''; try { ini = atob(datos.slice(0, 24)); } catch (_e) { return err('DATOS', 'El archivo del recibo no se pudo leer.'); }
  const mime = ini.startsWith('%PDF-') ? 'application/pdf' : ini.startsWith('\xFF\xD8\xFF') ? 'image/jpeg' : ini.startsWith('\x89PNG') ? 'image/png'
    : ini.startsWith('RIFF') && ini.slice(8, 12) === 'WEBP' ? 'image/webp' : '';
  if (!mime) return err('DATOS', 'El recibo debe ser una foto (JPG, PNG o WebP) o un PDF.');
  const uid = crypto.randomUUID(), nombre = String(p.nombre || '').slice(0, 100);
  await sql`insert into sarfact.adjuntos (uid, empresa_id, mime, nombre, datos, usuario) values (${uid}, ${s.empresaId}, ${mime}, ${nombre}, ${datos}, ${s.usuario})`;
  return { ok: true, recibo: { uid, mime, nombre } };
}
async function accionVerRecibo(p: P, s: Sesion) {
  const [a] = await sql`select mime, nombre, datos from sarfact.adjuntos where uid = ${String(p.uid || '')} and empresa_id = ${s.empresaId}`;
  return a ? { ok: true, mime: a.mime, nombre: a.nombre, datos: a.datos } : err('DATOS', 'El recibo ya no está disponible.');
}
/** Revisa una conciliación nueva (los cálculos los hace el servidor) o la anulación de la última. */
async function validarConciliacion(tx: any, s: Sesion, previo: P | null, doc: P, id: number, docIn: P): Promise<{ motivo: string; accion: string }> {
  const no = (motivo: string) => ({ motivo, accion: '' });
  if (previo) {
    const anular = previo.estado !== 'anulada' && doc.estado === 'anulada';
    Object.keys(doc).forEach(k => delete doc[k]); Object.assign(doc, previo, { id });
    if (!anular) return { motivo: '', accion: 'EDITA_CONCILIACIONES' };
    if (ultimoCorte(await concsDeCuenta(tx, s, n(previo.cuentaId))) !== previo.fechaCorte) return no('Solo se anula la última conciliación de la cuenta.');
    Object.assign(doc, { estado: 'anulada', anuladaPor: s.usuario, anuladaEl: new Date().toISOString() });
    return { motivo: '', accion: 'ANULA_CONCILIACION' };
  }
  const cta = await cuentaBanco(tx, s, n(doc.cuentaId));
  if (!cta) return no('La cuenta bancaria no existe.');
  const concs = await concsDeCuenta(tx, s, n(cta.id)), corteAnt = ultimoCorte(concs), corte = String(doc.fechaCorte || '');
  if (!fechaOk(corte) || corte > hoy() || corte < String(cta.fechaInicial || '')) return no('La fecha de corte no es válida.');
  if (corteAnt && corte <= corteAnt) return no('La cuenta ya está conciliada hasta el ' + corteAnt + ': la nueva fecha de corte debe ser posterior.');
  const movs = await movsDeCuenta(tx, s, n(cta.id)), yaConc = new Set<number>();
  concs.forEach(c => (c.movs || []).forEach((x: unknown) => yaConc.add(n(x))));
  const marcados = [...new Set((Array.isArray(docIn.movs) ? docIn.movs : []).map((x: unknown) => n(x)))].slice(0, 5000);
  for (const mid of marcados) {
    const mv = movs.find(z => n(z.id) === mid);
    if (!mv || String(mv.fecha) > corte) return no('Un movimiento marcado no pertenece a la cuenta o es posterior al corte.');
    if (yaConc.has(mid)) return no('El movimiento ' + mv.numero + ' ya estaba conciliado.');
  }
  const conc = new Set<number>([...yaConc, ...marcados]);
  const pend = movs.filter(z => String(z.fecha) <= corte && !conc.has(n(z.id)));
  const circulacion = r2c(pend.reduce((a, z) => a + Math.max(0, -efectoMov(z, n(cta.id))), 0));
  const transito = r2c(pend.reduce((a, z) => a + Math.max(0, efectoMov(z, n(cta.id))), 0));
  const saldoLibros = saldoCuentaAl(cta, movs, corte), saldoBanco = r2c(n(doc.saldoBanco)), ajustado = r2c(saldoLibros + circulacion - transito);
  const diferencia = r2c(saldoBanco - ajustado), obs = String(doc.obs || '').trim().slice(0, 300);
  if (Math.abs(diferencia) > 0.005 && !obs) return no('Hay una diferencia de L ' + diferencia.toFixed(2) + ': escribe la explicación para cerrar así.');
  const [{ m }] = await tx`select coalesce(max((doc->>'seq')::int), 0)::int as m from sarfact.documentos where empresa_id = ${s.empresaId} and col = 'conciliaciones'`;
  Object.keys(doc).forEach(k => delete doc[k]);
  Object.assign(doc, { id, seq: n(m) + 1, numero: 'CB-' + String(n(m) + 1).padStart(6, '0'), cuentaId: n(cta.id), fechaCorte: corte, saldoBanco, saldoLibros,
    movs: marcados, circulacion, transito, ajustado, diferencia, obs, estado: 'cerrada', usuario: s.usuario, anuladaPor: '', anuladaEl: '' });
  return { motivo: '', accion: 'CONCILIACION_BANCO' };
}
// ------------------------------------------------------- contabilidad
const TIPOS_CUENTA = ['activo', 'pasivo', 'patrimonio', 'ingreso', 'costo', 'gasto'];
const NATURALEZA_TIPO: Record<string, string> = { activo: 'deudora', pasivo: 'acreedora', patrimonio: 'acreedora', ingreso: 'acreedora', costo: 'deudora', gasto: 'deudora' };
async function cuentaPorCodigo(tx: any, s: Sesion, codigo: string): Promise<P | null> {
  const [c] = await tx`select id, doc from sarfact.documentos where empresa_id = ${s.empresaId} and col = 'cuentasContables' and not deleted and doc->>'codigo' = ${codigo} limit 1`;
  return c ? { ...c.doc, id: n(c.id) } : null;
}
/** Revisa una cuenta del catálogo nueva o editada. Devuelve el motivo del rechazo o '' si está bien. */
async function validarCuentaContable(tx: any, s: Sesion, previo: P | null, doc: P, id: number): Promise<string> {
  const codigo = String(doc.codigo || '').trim(), nombre = String(doc.nombre || '').trim().slice(0, 120);
  if (!/^\d{1,6}(\.\d{1,6}){0,7}$/.test(codigo)) return 'El código debe tener números separados por puntos, por ejemplo 1.1.01.001.';
  if (!nombre) return 'La cuenta ' + codigo + ' necesita un nombre.';
  const otra = await cuentaPorCodigo(tx, s, codigo);
  if (otra && otra.id !== id) return 'Ya existe la cuenta ' + codigo + ' (' + otra.nombre + ').';
  const partes = codigo.split('.'), nivel = partes.length, padre = nivel > 1 ? partes.slice(0, -1).join('.') : '';
  let tipo = String(doc.tipo || ''), naturaleza = String(doc.naturaleza || '');
  if (padre) {
    const p = await cuentaPorCodigo(tx, s, padre);
    if (!p) return 'Primero crea la cuenta de grupo ' + padre + '.';
    if (p.movimiento) return 'La cuenta ' + padre + ' recibe movimientos: márcala como cuenta de grupo antes de agregarle subcuentas.';
    tipo = p.tipo;
    if (!['deudora', 'acreedora'].includes(naturaleza)) naturaleza = p.naturaleza;
  } else if (!TIPOS_CUENTA.includes(tipo)) return 'Elige el tipo de la cuenta ' + codigo + ' (activo, pasivo, patrimonio, ingreso, costo o gasto).';
  if (!['deudora', 'acreedora'].includes(naturaleza)) naturaleza = NATURALEZA_TIPO[tipo];
  const [hijo] = previo ? await tx`select doc->>'codigo' as c from sarfact.documentos where empresa_id = ${s.empresaId} and col = 'cuentasContables' and not deleted
                                    and doc->>'padre' = ${String(previo.codigo || '')} and (doc->>'activa')::boolean is distinct from false limit 1` : [];
  const [algunHijo] = previo ? await tx`select 1 from sarfact.documentos where empresa_id = ${s.empresaId} and col = 'cuentasContables' and not deleted
                                    and doc->>'padre' = ${String(previo.codigo || '')} limit 1` : [];
  if (previo && algunHijo && previo.codigo !== codigo) return 'La cuenta ' + previo.codigo + ' tiene subcuentas: no se puede cambiar su código.';
  if (previo && algunHijo && previo.tipo !== tipo) return 'La cuenta ' + previo.codigo + ' tiene subcuentas: no se puede cambiar su tipo.';
  const movimiento = !!doc.movimiento;
  if (movimiento && algunHijo) return 'La cuenta ' + codigo + ' tiene subcuentas: solo puede ser de grupo.';
  const activa = doc.activa !== false, descripcion = String(doc.descripcion || '').slice(0, 300);
  if (!activa && hijo) return 'La cuenta ' + codigo + ' tiene subcuentas activas: desactívalas primero.';
  Object.keys(doc).forEach(k => delete doc[k]);
  Object.assign(doc, { id, codigo, nombre, tipo, naturaleza, nivel, padre, movimiento, activa, descripcion,
                       usuario: previo ? previo.usuario : s.usuario });
  return '';
}
const ORIGENES_PARTIDA = ['ventas', 'nc', 'cobros', 'apartados', 'plazos', 'compras', 'pagos', 'ret', 'bancos', 'caja', 'inv', 'gastos', 'manual'];
/** Revisa una partida nueva (manual o automática) o su anulación. Las partidas no se editan: se anulan y se hacen de nuevo. */
async function validarPartida(tx: any, s: Sesion, previo: P | null, doc: P, id: number, docIn: P): Promise<{ motivo: string; accion: string }> {
  const no = (motivo: string) => ({ motivo, accion: '' });
  if (previo) {
    const anular = previo.estado !== 'anulada' && doc.estado === 'anulada', motivo = String(doc.motivoAnulacion || '').trim().slice(0, 200);
    Object.keys(doc).forEach(k => delete doc[k]); Object.assign(doc, previo, { id });
    if (!anular) return { motivo: '', accion: 'EDITA_PARTIDAS' };
    if (!motivo) return no('Escribe el motivo de la anulación.');
    Object.assign(doc, { estado: 'anulada', anuladaPor: s.usuario, anuladaEl: new Date().toISOString(), motivoAnulacion: motivo });
    return { motivo: '', accion: 'ANULA_PARTIDA' };
  }
  const fecha = String(doc.fecha || '');
  const esCierre = doc.tipo === 'cierre';
  if (esCierre && (!/^\d{4}-12-31$/.test(fecha) || fecha.slice(0, 4) > hoy().slice(0, 4))) return no('La partida de cierre va con fecha 31 de diciembre de un año que ya empezó.');
  if (!fechaOk(fecha) || (!esCierre && fecha > hoy())) return no('La fecha de la partida no es válida.');
  if (esCierre) {
    const [ya] = await tx`select doc->>'numero' as numero from sarfact.documentos where empresa_id = ${s.empresaId} and col = 'partidas' and not deleted
                           and doc->>'tipo' = 'cierre' and doc->>'fecha' = ${fecha} and coalesce(doc->>'estado','') <> 'anulada' limit 1`;
    if (ya) return no('Ese año ya tiene partida de cierre (' + ya.numero + '). Anúlala primero si necesitas rehacerla.');
  }
  const concepto = String(doc.concepto || '').trim().slice(0, 200);
  if (!concepto) return no('Escribe el concepto de la partida.');
  const tipo = doc.tipo === 'auto' ? 'auto' : esCierre ? 'cierre' : 'manual';
  const entrada = Array.isArray(docIn.lineas) ? docIn.lineas : [];
  if (entrada.length < 2 || entrada.length > 400) return no('La partida necesita al menos dos líneas (y como máximo 400).');
  const cat = await tx`select doc->>'codigo' as c, doc->>'nombre' as nm, doc->'movimiento' as m, doc->'activa' as a
                         from sarfact.documentos where empresa_id = ${s.empresaId} and col = 'cuentasContables' and not deleted`;
  const mapa = new Map<string, P>(cat.map((x: P) => [String(x.c), x]));
  const lineas: P[] = []; let td = 0, th = 0;
  for (const l of entrada) {
    const cod = String(l?.cuenta || '').trim(), c = mapa.get(cod);
    if (!c) return no('La cuenta ' + (cod || '(vacía)') + ' no existe en el catálogo.');
    if (c.m !== true) return no('La cuenta ' + cod + ' es de grupo: usa una cuenta de detalle.');
    if (c.a === false) return no('La cuenta ' + cod + ' está inactiva.');
    const debe = r2c(n(l.debe)), haber = r2c(n(l.haber));
    if (debe < 0 || haber < 0 || (debe > 0) === (haber > 0)) return no('Cada línea lleva un valor en el debe o en el haber, no en los dos.');
    if (debe > 999_999_999 || haber > 999_999_999) return no('Un valor de la partida es demasiado grande.');
    td += debe; th += haber;
    lineas.push({ cuenta: cod, nombre: String(c.nm || ''), debe, haber, detalle: String(l.detalle || '').trim().slice(0, 120) });
  }
  td = r2c(td); th = r2c(th);
  if (Math.abs(td - th) > 0.005) return no('La partida no cuadra: debe L ' + td.toFixed(2) + ' y haber L ' + th.toFixed(2) + '.');
  let claves: string[] = [];
  if (tipo === 'auto') {
    claves = [...new Set((Array.isArray(docIn.claves) ? docIn.claves : []).map((x: unknown) => String(x).slice(0, 80)))] as string[];
    if (!claves.length || claves.length > 2000) return no('La partida automática no indica su documento de origen.');
    const [ya] = await tx`select doc->>'numero' as numero from sarfact.documentos where empresa_id = ${s.empresaId} and col = 'partidas' and not deleted
                           and coalesce(doc->>'estado','') <> 'anulada'
                           and doc->'claves' ?| array(select jsonb_array_elements_text(${sql.json(claves)}::jsonb)) limit 1`;
    if (ya) return no('Un documento de esta partida ya está contabilizado en ' + ya.numero + '. Recarga para ver lo pendiente.');
  }
  const [{ m }] = await tx`select coalesce(max((doc->>'seq')::int), 0)::int as m from sarfact.documentos where empresa_id = ${s.empresaId} and col = 'partidas'`;
  const seq = n(m) + 1;
  Object.keys(doc).forEach(k => delete doc[k]);
  Object.assign(doc, {
    id, seq, numero: 'PD-' + String(seq).padStart(6, '0'), fecha, periodo: fecha.slice(0, 7), tipo, claves,
    origen: tipo === 'auto' && ORIGENES_PARTIDA.includes(String(docIn.origen)) ? String(docIn.origen) : 'manual',
    origenNumero: String(docIn.origenNumero || '').slice(0, 80), concepto, lineas, totalDebe: td, totalHaber: th,
    estado: 'vigente', usuario: s.usuario, anuladaPor: '', anuladaEl: '', motivoAnulacion: '',
  });
  return { motivo: '', accion: tipo === 'auto' ? 'PARTIDA_AUTOMATICA' : tipo === 'cierre' ? 'PARTIDA_CIERRE' : 'PARTIDA_CONTABLE' };
}
const METODOS_PAGO_PROV = ['transferencia', 'cheque', 'efectivo', 'tarjeta'];
/** Revisa y completa un pago a proveedor nuevo. Devuelve el motivo del rechazo o '' si está bien. */
/** Código para un producto que aún no tiene. Vacío, o uno automático (PRD-001) que otra caja tomó antes: se da el siguiente libre. */
async function codigoProductoNuevo(tx: any, s: Sesion, codigo: string, id: number): Promise<{ codigo: string; motivo: string }> {
  if (codigo) {
    const [otro] = await tx`select doc->>'nombre' as nombre from sarfact.documentos where empresa_id = ${s.empresaId} and col = 'productos' and not deleted
                             and id <> ${id} and upper(btrim(coalesce(doc->>'codigo', ''))) = ${codigo.toUpperCase()} limit 1`;
    if (!otro) return { codigo, motivo: '' };
    if (!/^PRD-\d{1,9}$/i.test(codigo)) return { codigo, motivo: 'El código ' + codigo + ' ya lo tiene «' + (otro.nombre || 'otro producto') + '».' };
  }
  const [{ m }] = await tx`select coalesce(max(substring(upper(btrim(doc->>'codigo')) from '^PRD-([0-9]{1,9})$')::bigint), 0)::bigint as m
                             from sarfact.documentos where empresa_id = ${s.empresaId} and col = 'productos' and not deleted`;
  return { codigo: 'PRD-' + String(n(m) + 1).padStart(3, '0'), motivo: '' };
}
/** Revisa una compra nueva de uno o varios productos. Ya guardada no cambia. Las de versiones anteriores (un producto, sin items) pasan como venían. */
async function validarCompra(tx: any, s: Sesion, previo: P | null, doc: P, id: number, empresa: P): Promise<{ motivo: string; mov: P | null; ret?: P | null }> {
  const no = (motivo: string) => ({ motivo, mov: null });
  if (previo) { Object.keys(doc).forEach(k => delete doc[k]); Object.assign(doc, previo, { id }); return { motivo: '', mov: null }; }
  if (!Array.isArray(doc.items)) {
    for (const k of ['proveedorId', 'proveedorRtn', 'vence', 'cuentaId', 'movId', 'movNumero', 'seq', 'numero', 'caiProveedor', 'retBase', 'retTipos', 'retenido', 'retencionId', 'retencionNumero']) delete doc[k];
    if (doc.pago !== 'caja') doc.pago = 'independiente';
    doc.usuario = s.usuario; return { motivo: '', mov: null };
  }
  if (!doc.items.length || doc.items.length > 200) return no('La compra necesita entre 1 y 200 productos.');
  const fecha = String(doc.fecha || ''), pago = String(doc.pago || '');
  if (!fechaOk(fecha) || fecha > hoy()) return no('La fecha de la compra no es válida.');
  if (!['caja', 'credito', 'transferencia'].includes(pago)) return no('Elige la forma de pago de la compra.');
  const items: P[] = [], vistos = new Set<number>();
  for (const it of doc.items) {
    const pid = n(it?.prodId), qty = Math.round(n(it?.qty) * 1000) / 1000, costo = r2c(n(it?.costo));
    if (vistos.has(pid)) return no('Un producto aparece dos veces en la compra.');
    vistos.add(pid);
    const [px] = await tx`select doc from sarfact.documentos where empresa_id = ${s.empresaId} and col = 'productos' and id = ${pid} and not deleted`;
    if (!px) return no('Un producto de la compra ya no existe.');
    if (!(qty > 0) || !(costo > 0)) return no('Revisa la cantidad y el costo de ' + (px.doc.nombre || 'un producto') + '.');
    items.push({ prodId: pid, codigo: String(px.doc.codigo || ''), nombre: String(px.doc.nombre || ''), qty, costo, total: r2c(qty * costo) });
  }
  let proveedorId = n(doc.proveedorId), proveedor = String(doc.proveedor || '').trim().slice(0, 120), proveedorRtn = '', dias = 0;
  if (proveedorId) {
    const [pv] = await tx`select doc from sarfact.documentos where empresa_id = ${s.empresaId} and col = 'proveedores' and id = ${proveedorId} and not deleted`;
    if (!pv) return no('El proveedor de la compra no existe.');
    proveedor = String(pv.doc.nombre || ''); proveedorRtn = String(pv.doc.rtn || ''); dias = n(pv.doc.diasCredito);
  }
  if (!proveedor) return no('Escribe el proveedor de la compra.');
  if (pago === 'credito' && !proveedorId) return no('Para comprar al crédito elige un proveedor registrado.');
  const vence = pago !== 'credito' ? '' : fechaOk(doc.vence) ? String(doc.vence) : sumarDiasUTC(fecha, dias);
  if (vence && vence < fecha) return no('El vencimiento no puede ser anterior a la compra.');
  const [{ m }] = await tx`select coalesce(max((doc->>'seq')::int), 0)::int as m from sarfact.documentos where empresa_id = ${s.empresaId} and col = 'compras'`;
  const total = r2c(items.reduce((a, x) => a + x.total, 0)), uno = items.length === 1;
  const datos: P = {
    id, seq: n(m) + 1, numero: 'CP-' + String(n(m) + 1).padStart(6, '0'), fecha, items, total,
    prodId: uno ? items[0].prodId : 0, prodCodigo: uno ? items[0].codigo : '', prodNombre: uno ? items[0].nombre : items.length + ' productos',
    qty: Math.round(items.reduce((a, x) => a + x.qty, 0) * 1000) / 1000, costo: uno ? items[0].costo : 0,
    proveedorId, proveedor, proveedorRtn, ref: String(doc.ref || '').trim().slice(0, 60), obs: String(doc.obs || '').trim().slice(0, 200),
    pago, vence, cuentaId: pago === 'transferencia' ? n(doc.cuentaId) : 0, movId: 0, movNumero: '', usuario: s.usuario,
  };
  // Retención: el comprobante se numera aquí y al proveedor se le paga el neto
  let mov: P | null = null, ret: P | null = null;
  if (Array.isArray(doc.retTipos) && doc.retTipos.length) {
    const rid = n(doc.retencionId), base = r2c(n(doc.retBase));
    if (!proveedorId) return no('Para hacer la retención elige un proveedor registrado.');
    if (!/^\d{14}$/.test(proveedorRtn)) return no('Para hacer la retención falta el RTN de 14 dígitos del proveedor.');
    if (!(base > 0) || base > total + 0.004) return no('El valor sin ISV de la retención debe ser mayor que cero y no pasar del total de la compra.');
    if (!Number.isSafeInteger(rid) || rid <= 0) return no('No se pudo preparar el comprobante de retención. Recarga y vuelve a intentarlo.');
    const [ocupado] = await tx`select 1 from sarfact.documentos where empresa_id = ${s.empresaId} and col = 'retenciones' and id = ${rid}`;
    if (ocupado) return no('El registro del comprobante de retención ya está ocupado. Vuelve a intentarlo.');
    ret = { id: rid, proveedorId, lineas: doc.retTipos.map((t: any) => ({ tipoId: String(t), facturaProveedor: datos.ref, caiProveedor: doc.caiProveedor, fechaFactura: fecha, base })) };
    const motivo = await validarRetencion(tx, s, empresa, ret);
    if (motivo) return no(motivo);
    if (ret.total >= total) return no('La retención no puede ser igual o mayor que la compra.');
    Object.assign(datos, { caiProveedor: ret.lineas[0].caiProveedor, retBase: base, retTipos: ret.lineas.map((l: P) => l.tipoId), retenido: ret.total, retencionId: rid, retencionNumero: ret.numero });
  }
  if (datos.cuentaId) {
    const pp: P = { cuentaId: datos.cuentaId, metodo: 'transferencia', fecha, monto: r2c(total - n(datos.retenido)), proveedorNombre: proveedor, numero: datos.numero, ref: String(doc.movNumero || '').trim().slice(0, 60) };
    const x = await prepararMovPago(tx, s, pp, id, { concepto: 'Compra ' + datos.numero + (datos.ref ? ' · factura ' + datos.ref : ''), origen: 'compra' });
    if (x.motivo) return no(x.motivo);
    mov = x.mov; datos.movId = pp.movId; datos.movNumero = pp.movNumero;
  }
  Object.keys(doc).forEach(k => delete doc[k]); Object.assign(doc, datos);
  return { motivo: '', mov, ret };
}
async function validarPagoProveedor(tx: any, s: Sesion, doc: P): Promise<string> {
  const pid = n(doc.proveedorId);
  const [pv] = await tx`select doc from sarfact.documentos where empresa_id = ${s.empresaId} and col = 'proveedores' and id = ${pid} and not deleted`;
  if (!pv) return 'El proveedor del pago no existe.';
  const entrada = Array.isArray(doc.aplicaciones) ? doc.aplicaciones : [];
  if (!entrada.length || entrada.length > 100) return 'El pago necesita al menos una factura.';
  const apps: P[] = [], vistos = new Set<string>();
  for (const a of entrada) {
    const deCompra = /^CP:(\d+)$/.exec(String(a?.recUid || ''));   // factura de «Registrar Compra»; las demás vienen de una orden
    const [ox] = deCompra ? await tx`select doc from sarfact.documentos where empresa_id = ${s.empresaId} and col = 'compras' and id = ${n(deCompra[1])} and not deleted`
      : await tx`select doc from sarfact.documentos where empresa_id = ${s.empresaId} and col = 'ordenesCompra' and id = ${n(a?.ocId)} and not deleted`;
    const rec = ox && (deCompra ? { uid: deCompra[0], facturaProveedor: ox.doc.ref || ox.doc.numero, pago: ox.doc.pago, total: ox.doc.total, fechaFactura: ox.doc.fecha }
      : (ox.doc.recepciones || []).find((r: P) => r.uid === String(a?.recUid || '')));
    if (!rec || n(ox.doc.proveedorId) !== pid) return 'Una factura del pago no pertenece a este proveedor.';
    const fac = String(rec.facturaProveedor);
    if (rec.pago !== 'credito') return 'La factura ' + fac + ' no se recibió al crédito: no tiene saldo por pagar.';
    if (vistos.has(rec.uid)) return 'La factura ' + fac + ' aparece dos veces en el pago.';
    vistos.add(rec.uid);
    const monto = r2c(n(a?.monto));
    if (!(monto > 0)) return 'El monto aplicado a la factura ' + fac + ' debe ser mayor que cero.';
    const [{ ret }] = await tx`select coalesce(sum((x->>'importe')::numeric), 0) as ret
                                 from sarfact.documentos d, jsonb_array_elements(coalesce(d.doc->'lineas', '[]'::jsonb)) x
                                where d.empresa_id = ${s.empresaId} and d.col = 'retenciones' and not d.deleted and coalesce(d.doc->>'estado','') <> 'anulada'
                                  and (d.doc->>'proveedorId')::bigint = ${pid} and x->>'facturaProveedor' = ${fac}`;
    const [{ pag }] = await tx`select coalesce(sum((x->>'monto')::numeric), 0) as pag
                                 from sarfact.documentos d, jsonb_array_elements(coalesce(d.doc->'aplicaciones', '[]'::jsonb)) x
                                where d.empresa_id = ${s.empresaId} and d.col = 'pagosProveedor' and not d.deleted and coalesce(d.doc->>'estado','') <> 'anulado'
                                  and (d.doc->>'proveedorId')::bigint = ${pid} and x->>'recUid' = ${String(rec.uid)}`;
    const saldo = Math.max(0, r2c(n(rec.total) - n(ret) - n(pag)));
    if (monto > saldo + 0.005) return 'El pago a la factura ' + fac + ' (L ' + monto.toFixed(2) + ') supera su saldo de L ' + saldo.toFixed(2) + '.';
    apps.push({ ocId: n(a.ocId), ocNumero: String(ox.doc.numero || ''), recUid: String(rec.uid), facturaProveedor: fac, fechaFactura: rec.fechaFactura, monto });
  }
  const [{ m }] = await tx`select coalesce(max((doc->>'seq')::int), 0)::int as m from sarfact.documentos where empresa_id = ${s.empresaId} and col = 'pagosProveedor'`;
  Object.assign(doc, {
    seq: m + 1, numero: 'PP-' + String(m + 1).padStart(6, '0'), fecha: hoy(), hora: new Date().toLocaleTimeString('es-HN', { timeZone: ZONA }),
    proveedorId: pid, proveedorNombre: pv.doc.nombre || '', proveedorRtn: pv.doc.rtn || '', aplicaciones: apps,
    monto: r2c(apps.reduce((x, a) => x + a.monto, 0)), metodo: METODOS_PAGO_PROV.includes(String(doc.metodo)) ? String(doc.metodo) : 'transferencia',
    ref: String(doc.ref || '').slice(0, 80), obs: String(doc.obs || '').slice(0, 200), origen: doc.origen === 'caja' ? 'caja' : doc.origen === 'banco' ? 'banco' : 'aparte',
    estado: 'emitido', usuario: s.usuario, anuladoPor: '', anuladoEl: '',
  });
  return '';
}
/** Revisa y completa una orden de compra. Devuelve el motivo del rechazo o '' si está bien. */
async function validarOrdenCompra(tx: any, s: Sesion, previo: P | null, doc: P, id: number, docIn: P, datos: P): Promise<string> {
  if (previo && ((previo.recepciones || []).length || previo.estado !== 'pendiente')) {
    // Ya recibió mercadería o está cerrada/anulada: solo se agregan recepciones o se cierra
    const yaEstan = new Set((previo.recepciones || []).map((r: P) => String(r.uid || '')));
    const nuevas = (Array.isArray(docIn.recepciones) ? docIn.recepciones : []).filter((r: P) => r && typeof r.uid === 'string' && r.uid && !yaEstan.has(r.uid));
    const cerrar = previo.estado === 'parcial' && doc.estado === 'cerrada';
    Object.keys(doc).forEach(k => delete doc[k]); Object.assign(doc, previo, { id });
    if (nuevas.length) return await registrarRecepciones(tx, s, datos, doc, nuevas);
    if (cerrar) { doc.estado = 'cerrada'; doc.cerradaPor = s.usuario; doc.cerradaEl = new Date().toISOString(); }
    return '';
  }
  if (previo) {
    const yaEstan = new Set((previo.recepciones || []).map((r: P) => String(r.uid || '')));
    const nuevas = (Array.isArray(docIn.recepciones) ? docIn.recepciones : []).filter((r: P) => r && typeof r.uid === 'string' && r.uid && !yaEstan.has(r.uid));
    if (nuevas.length) {   // primera recepción de una orden pendiente
      Object.keys(doc).forEach(k => delete doc[k]); Object.assign(doc, previo, { id });
      return await registrarRecepciones(tx, s, datos, doc, nuevas);
    }
  }
  if (previo && doc.estado === 'anulada') {
    Object.keys(doc).forEach(k => delete doc[k]); Object.assign(doc, previo, { id, estado: 'anulada', anuladaPor: s.usuario, anuladaEl: new Date().toISOString() });
    return '';
  }
  const items = itemsOrden(doc.items);
  if (!items) return 'La orden necesita productos con cantidad mayor que cero y costo válido.';
  const [pv] = await tx`select doc from sarfact.documentos where empresa_id = ${s.empresaId} and col = 'proveedores' and id = ${n(doc.proveedorId)} and not deleted`;
  if (!pv) return 'El proveedor de la orden no existe.';
  Object.assign(doc, totalesOrden(items), {
    items, proveedorId: n(doc.proveedorId), proveedorNombre: pv.doc.nombre || '', proveedorRtn: pv.doc.rtn || '',
    condicion: doc.condicion === 'credito' ? 'credito' : 'contado', obs: String(doc.obs || '').slice(0, 300),
    fechaEntrega: /^\d{4}-\d{2}-\d{2}$/.test(String(doc.fechaEntrega || '')) ? doc.fechaEntrega : '',
    estado: 'pendiente', recepciones: [], anuladaPor: '', anuladaEl: '',
  });
  if (previo) { doc.seq = previo.seq; doc.numero = previo.numero; doc.fecha = previo.fecha; doc.usuario = previo.usuario; }
  else {
    const [{ m }] = await tx`select coalesce(max((doc->>'seq')::int), 0)::int as m from sarfact.documentos where empresa_id = ${s.empresaId} and col = 'ordenesCompra'`;
    doc.seq = m + 1; doc.numero = 'OC-' + String(m + 1).padStart(6, '0'); doc.fecha = hoy(); doc.usuario = s.usuario;
  }
  return '';
}

// ------------------------------------------------------ ventas a plazos
const r2c = (v: number) => Math.round((Number(v) + Number.EPSILON) * 100) / 100;
const FREC_PLAZO: Record<string, number> = { mensual: 12, quincenal: 24, semanal: 52 };
function fechaCuota(primera: string, k: number, frec: string) {
  const [y, m, d] = String(primera).split('-').map(Number);
  if (frec === 'mensual') {
    const mm = m - 1 + k, yy = y + Math.floor(mm / 12), mo = ((mm % 12) + 12) % 12, ult = new Date(Date.UTC(yy, mo + 1, 0)).getUTCDate();
    return yy + '-' + String(mo + 1).padStart(2, '0') + '-' + String(Math.min(d, ult)).padStart(2, '0');
  }
  const dt = new Date(Date.UTC(y, m - 1, d)); dt.setUTCDate(dt.getUTCDate() + k * (frec === 'quincenal' ? 15 : 7)); return dt.toISOString().slice(0, 10);
}
/** Mismo cálculo que el navegador (planCuotas en index.html). */
function planCuotas(p: P) {
  const P0 = r2c(p.financiado), nc = Math.round(Number(p.nCuotas) || 0), ppa = FREC_PLAZO[p.frecuencia], tasa = Number(p.tasaMensual) || 0;
  if (!(P0 > 0) || !(nc >= 1 && nc <= 120) || !ppa || tasa < 0 || tasa > 20 || !/^\d{4}-\d{2}-\d{2}$/.test(p.primeraCuota || '')) return null;
  const i = tasa / 100 * 12 / ppa, cuotas: P[] = []; let saldo = P0;
  if (p.metodo === 'plano') {
    const totInt = r2c(P0 * i * nc), ik = r2c(totInt / nc), ck = r2c(P0 / nc);
    for (let k = 0; k < nc; k++) { const ult = k === nc - 1, cap = ult ? saldo : ck, int = ult ? r2c(totInt - ik * (nc - 1)) : ik; saldo = r2c(saldo - cap);
      cuotas.push({ n: k + 1, fecha: fechaCuota(p.primeraCuota, k, p.frecuencia), capital: r2c(cap), interes: int, cuota: r2c(cap + int), saldo }); }
  } else {
    const c = i > 0 ? r2c(P0 * i / (1 - Math.pow(1 + i, -nc))) : r2c(P0 / nc);
    for (let k = 0; k < nc; k++) { const int = r2c(saldo * i), ult = k === nc - 1, cap = ult ? saldo : r2c(c - int); saldo = r2c(saldo - cap);
      cuotas.push({ n: k + 1, fecha: fechaCuota(p.primeraCuota, k, p.frecuencia), capital: r2c(cap), interes: int, cuota: r2c(cap + int), saldo }); }
  }
  const u = cuotas[cuotas.length - 1]; if (cuotas.some(q => q.capital < 0 || q.interes < 0) || u.cuota > cuotas[0].cuota * 1.5 + 1) return null;
  const totalInteres = r2c(cuotas.reduce((a, c) => a + c.interes, 0));
  return { cuotas, totalInteres, totalPagar: r2c(P0 + totalInteres), cuota: cuotas[0].cuota };
}
function sumarDiasUTC(iso: string, dias: number) {
  const [y, m, d] = String(iso).split('-').map(Number), dt = new Date(Date.UTC(y, m - 1, d)); dt.setUTCDate(dt.getUTCDate() + dias); return dt.toISOString().slice(0, 10);
}
/** Mismo reparto que el navegador (aplicarPagoContrato en index.html): mora, interés y capital, de la cuota más antigua a la más nueva. */
function aplicarPagoContrato(c: P, monto: number, fecha: string, perdonar: boolean) {
  const pag: P = {};
  for (const p of (c.pagos || [])) for (const d of (p.detalle || [])) {
    const x = pag[d.n] ||= { capital: 0, interes: 0, mora: 0, moraPerdonada: 0 };
    x.capital += Number(d.capital) || 0; x.interes += Number(d.interes) || 0; x.mora += Number(d.mora) || 0; x.moraPerdonada += Number(d.moraPerdonada) || 0;
  }
  let resto = r2c(monto); const detalle: P[] = [], moraPct = Number(c.moraPct) || 0, gracia = Math.round(Number(c.diasGracia) || 0);
  for (const q of (c.cuotas || [])) {
    if (resto <= 0.004 && !perdonar) break;
    const x = pag[q.n] || { capital: 0, interes: 0, mora: 0, moraPerdonada: 0 }, capP = r2c(q.capital - x.capital), intP = r2c(q.interes - x.interes);
    if (capP + intP <= 0.004) continue;
    if (resto <= 0.004) break;
    const moraP = (moraPct > 0 && sumarDiasUTC(q.fecha, gracia) < fecha) ? Math.max(0, r2c(r2c(q.cuota * moraPct / 100) - x.mora - x.moraPerdonada)) : 0;
    const d = { n: q.n, capital: 0, interes: 0, mora: 0, moraPerdonada: 0 };
    if (moraP > 0) { if (perdonar) d.moraPerdonada = moraP; else { d.mora = r2c(Math.min(resto, moraP)); resto = r2c(resto - d.mora); } }
    d.interes = r2c(Math.min(resto, intP)); resto = r2c(resto - d.interes);
    d.capital = r2c(Math.min(resto, capP)); resto = r2c(resto - d.capital);
    if (d.capital || d.interes || d.mora || d.moraPerdonada) detalle.push(d);
  }
  const t = (k: string) => r2c(detalle.reduce((a, d: P) => a + d[k], 0));
  return { detalle, capital: t('capital'), interes: t('interes'), mora: t('mora'), moraPerdonada: t('moraPerdonada'), sobrante: Math.max(0, resto) };
}
const METODOS_PAGO = ['efectivo', 'tarjeta', 'transferencia', 'cheque'];
/** Agrega al contrato los pagos nuevos, repartidos y numerados aquí (RC-000001). */
async function registrarPagosContrato(tx: any, s: Sesion, doc: P, nuevos: P[]): Promise<{ motivo: string; pagos: P[] }> {
  if (doc.estado !== 'vigente') return { motivo: 'El contrato ' + (doc.numero || '') + ' no está vigente: no admite pagos.', pagos: [] };
  if (nuevos.length > 5) return { motivo: 'Demasiados pagos en una sola operación.', pagos: [] };
  const [{ m }] = await tx`select coalesce(max((p->>'reciboSeq')::int), 0)::int as m
                             from sarfact.documentos d, jsonb_array_elements(coalesce(d.doc->'pagos', '[]'::jsonb)) p
                            where d.empresa_id = ${s.empresaId} and d.col = 'contratos'`;
  let seq = n(m); const hechos: P[] = [];
  for (const np of nuevos) {
    const perdonar = !!np.perdonarMora, monto = r2c(n(np.monto));
    if (perdonar && !tienePermiso(s.rol, 'factura.anular')) return { motivo: 'Perdonar la mora requiere permiso para anular facturas.', pagos: [] };
    if (!(monto > 0)) return { motivo: 'El monto del pago debe ser mayor que cero.', pagos: [] };
    const r = aplicarPagoContrato(doc, monto, hoy(), perdonar);
    if (r.sobrante > 0.004) return { motivo: 'El pago supera lo pendiente del contrato por L ' + r.sobrante.toFixed(2) + '.', pagos: [] };
    seq++;
    const pago = {
      uid: String(np.uid).slice(0, 40), reciboSeq: seq, recibo: 'RC-' + String(seq).padStart(6, '0'), fecha: hoy(),
      hora: new Date().toLocaleTimeString('es-HN', { timeZone: ZONA }), monto,
      metodo: METODOS_PAGO.includes(String(np.metodo)) ? String(np.metodo) : 'efectivo', ref: String(np.ref || '').slice(0, 80),
      perdonarMora: perdonar, capital: r.capital, interes: r.interes, mora: r.mora, moraPerdonada: r.moraPerdonada, detalle: r.detalle, usuario: s.usuario,
    };
    doc.pagos = [...(doc.pagos || []), pago]; hechos.push(pago);
  }
  // ¿Quedó todo pagado?
  const pagado: P = {};
  for (const p of doc.pagos) for (const d of (p.detalle || [])) pagado[d.n] = (pagado[d.n] || 0) + n(d.capital) + n(d.interes);
  if ((doc.cuotas || []).every((q: P) => r2c(q.cuota - (pagado[q.n] || 0)) <= 0.004)) doc.estado = 'cancelado';
  return { motivo: '', pagos: hechos };
}
/** Revisa y completa un contrato nuevo. Devuelve el motivo del rechazo o '' si está bien. */
async function validarContrato(tx: any, s: Sesion, doc: P): Promise<string> {
  const [fx] = await tx`select doc from sarfact.documentos where empresa_id = ${s.empresaId} and col = 'facturas' and id = ${n(doc.facturaId)} and not deleted`;
  if (!fx) return 'La factura del contrato no existe.';
  const f = fx.doc;
  if (f.estado !== 'credito') return 'Solo una factura al crédito con saldo pendiente puede pasar a venta a plazos.';
  const otros = await tx`select 1 from sarfact.documentos where empresa_id = ${s.empresaId} and col = 'contratos' and not deleted
                           and (doc->>'facturaId')::bigint = ${n(doc.facturaId)} and coalesce(doc->>'estado','') <> 'anulado' limit 1`;
  if (otros.length) return 'La factura ' + f.numero + ' ya tiene un contrato a plazos vigente.';
  const [cx] = await tx`select doc from sarfact.documentos where empresa_id = ${s.empresaId} and col = 'cuentasPorCobrar' and not deleted
                          and (doc->>'facturaId')::bigint = ${n(doc.facturaId)} limit 1`;
  const saldo = cx ? n(cx.doc.saldo) : 0, prima = r2c(n(doc.prima)), financiado = r2c(n(doc.financiado));
  if (prima < 0 || financiado <= 0) return 'El monto a financiar debe ser mayor que cero.';
  if (r2c(prima + financiado) > r2c(saldo) + 0.01) return 'La prima más lo financiado supera el saldo al crédito de la factura (L ' + saldo.toFixed(2) + ').';
  const moraPct = n(doc.moraPct), diasGracia = Math.round(n(doc.diasGracia));
  if (moraPct < 0 || moraPct > 50 || diasGracia < 0 || diasGracia > 60) return 'La mora o los días de gracia no son válidos.';
  if (String(doc.primeraCuota || '') < hoy()) return 'La primera cuota no puede ser antes de hoy.';
  const params = { financiado, tasaMensual: n(doc.tasaMensual), metodo: doc.metodo === 'plano' ? 'plano' : 'saldo', frecuencia: String(doc.frecuencia || ''),
                   nCuotas: Math.round(n(doc.nCuotas)), primeraCuota: String(doc.primeraCuota || '') };
  const plan = planCuotas(params);
  if (!plan) return 'Los datos del plan de pagos no son válidos (tasa 0–20% mensual, 1–120 cuotas).';
  const [{ m }] = await tx`select coalesce(max((doc->>'seq')::int), 0)::int as m from sarfact.documentos where empresa_id = ${s.empresaId} and col = 'contratos'`;
  Object.assign(doc, params, plan, {
    seq: m + 1, numero: 'CTR-' + String(m + 1).padStart(6, '0'), fecha: hoy(), prima, moraPct, diasGracia,
    facturaNumero: f.numero, facturaFecha: f.fecha, clienteId: f.clienteId || 0, precioContado: r2c(n(f.total) || n(doc.precioContado)),
    pagos: [], estado: 'vigente', usuario: s.usuario, anuladoPor: '', anuladoEl: '',
  });
  if (!doc.clienteNombre) doc.clienteNombre = f.clienteNombre || '';
  return '';
}

async function accionCambios(p: P, s: Sesion) {
  const desde = n(p.rev);
  const [e] = await sql`select rev, correlativo_siguiente from sarfact.empresas where id = ${s.empresaId}`;
  const filas = await sql`select col, id, doc, rev, updated_at, updated_by, deleted from sarfact.documentos
                           where empresa_id = ${s.empresaId} and rev > ${desde} order by rev, id`;
  const cambios: P = {};
  for (const f of filas) {
    (cambios[f.col] ||= []).push({
      ...f.doc, id: n(f.id), _rev: n(f.rev), _updatedAt: new Date(f.updated_at).toISOString(), _updatedBy: f.updated_by, _deleted: f.deleted,
    });
  }
  for (const col of Object.keys(cambios)) {
    cambios[col] = filtrarPorRol(col, cambios[col], s);
    if (!cambios[col].length) delete cambios[col];
  }
  return { ok: true, rev: n(e.rev), cambios, correlativoSiguiente: n(e.correlativo_siguiente) || 1 };
}

// ---------------------------------------------------- correlativos fiscales
async function accionReservarCorrelativo(_p: P, s: Sesion) {
  return await sql.begin(async (tx: any) => {
    const [e] = await tx`select correlativo_prefijo, correlativo_siguiente, correlativo_hasta, datos
                           from sarfact.empresas where id = ${s.empresaId} for update`;
    // Modo «sin SAR»: recibo interno con numeración propia (sin CAI, no usa el rango autorizado)
    if (e.datos?.modoFacturacion === 'interno') {
      const [r] = await tx`update sarfact.empresas set recibo_siguiente = recibo_siguiente + 1 where id = ${s.empresaId} returning recibo_siguiente - 1 as num`;
      const num = n(r.num);
      return { ok: true, numero: num, correlativo: 'REC-' + pad8(num), restantes: null, tipo: 'recibo' };
    }
    const prefijo = String(e.correlativo_prefijo), hasta = n(e.correlativo_hasta);
    const limite = String(e.datos?.fechaLimite || '');
    if (/^\d{4}-\d{2}-\d{2}$/.test(limite) && hoy() > limite) {
      return err('CAI', 'La fecha límite de emisión del CAI (' + limite + ') ya pasó. Registra el nuevo CAI en Empresa antes de facturar.');
    }
    const resp = (num: number) => ({ ok: true, numero: num, correlativo: prefijo + pad8(num), restantes: hasta ? Math.max(0, hasta - num) : null });

    // 1) Reutilizar un número liberado (evita huecos en la secuencia)
    const lib = await tx`select numero from sarfact.correlativos where empresa_id = ${s.empresaId} and estado = 'liberado'
                          and correlativo like ${prefijo + '%'} order by numero limit 1 for update`;
    if (lib.length) {
      const num = n(lib[0].numero);
      await tx`update sarfact.correlativos set estado = 'reservado', usuario = ${s.usuario}, terminal = ${s.terminal},
                 reservado_el = now(), usado_el = null, factura_id = null where empresa_id = ${s.empresaId} and numero = ${num}`;
      return resp(num);
    }
    // 2) Tomar el siguiente del rango autorizado
    const num = n(e.correlativo_siguiente) || 1;
    if (hasta && num > hasta) return err('RANGO', 'El rango autorizado por el SAR se agotó (' + hasta + '). Solicita un nuevo CAI.');
    await tx`update sarfact.empresas set correlativo_siguiente = ${num + 1} where id = ${s.empresaId}`;
    await tx`insert into sarfact.correlativos (empresa_id, numero, correlativo, estado, usuario, terminal, reservado_el)
             values (${s.empresaId}, ${num}, ${prefijo + pad8(num)}, 'reservado', ${s.usuario}, ${s.terminal}, now())
             on conflict (empresa_id, numero) do update set correlativo = excluded.correlativo, estado = 'reservado',
               usuario = excluded.usuario, terminal = excluded.terminal, reservado_el = now(), usado_el = null, factura_id = null`;
    return resp(num);
  });
}

async function accionLiberarCorrelativo(p: P, s: Sesion) {
  const num = n(p.numero), usado = !!p.usado;
  if (p.tipo === 'recibo') return { ok: true };   // los recibos internos no usan el control de correlativos fiscales
  if (usado) {
    await sql`update sarfact.correlativos set estado = 'usado', usado_el = now(), factura_id = ${n(p.facturaId) || null}
               where empresa_id = ${s.empresaId} and numero = ${num} and estado = 'reservado'`;
  } else {
    await sql`update sarfact.correlativos set estado = 'liberado'
               where empresa_id = ${s.empresaId} and numero = ${num} and estado = 'reservado' and usuario = ${s.usuario}`;
  }
  return { ok: true };
}

async function accionEstadoCorrelativos(_p: P, s: Sesion) {
  const [e] = await sql`select correlativo_prefijo, correlativo_siguiente, correlativo_hasta from sarfact.empresas where id = ${s.empresaId}`;
  const c = await sql`select estado, count(*)::int as c from sarfact.correlativos where empresa_id = ${s.empresaId} group by estado`;
  const k: P = {}; for (const r of c) k[r.estado] = r.c;
  const hasta = n(e.correlativo_hasta), sig = n(e.correlativo_siguiente) || 1;
  return { ok: true, usados: k.usado || 0, reservados: k.reservado || 0, liberados: k.liberado || 0, siguiente: sig, hasta,
           restantes: hasta ? Math.max(0, hasta - sig + 1) : null, prefijo: e.correlativo_prefijo };
}

// ------------------------------------------------------------------ empresa
async function guardarDatosEmpresa(emp: P, s: Sesion) {
  const limpio: P = {};
  for (const [k, v] of Object.entries(emp)) {
    if (typeof k !== 'string' || k.length > 40) continue;
    if (k === 'periodoCerradoHasta' || k === 'periodoCerradoPor' || k === 'periodoCerradoEl') continue;   // solo con cerrarPeriodo
    if (v !== null && typeof v === 'object') continue;
    limpio[k] = typeof v === 'string' ? v.slice(0, k === 'logo' ? 300_000 : k === 'contratoClausulas' ? 6000 : k === 'tiposRetencion' || k === 'categoriasBanco' || k === 'listasPrecios' ? 4000 : k === 'contaEnlaces' ? 8000 : k === 'apartadoCondiciones' ? 3000 : 500) : v;
  }
  await sql`update sarfact.empresas set datos = datos || ${sql.json(limpio)},
              nombre = coalesce(nullif(${String(limpio.nombre || '')}, ''), nombre) where id = ${s.empresaId}`;
  await bitacora(sql, s, s.empresaId, 'EDITA_EMPRESA', 'empresa', limpio.rtn || '', limpio.nombre || '');
}

async function accionGuardarEmpresa(p: P, s: Sesion) {
  if (p.empresa && typeof p.empresa === 'object') await guardarDatosEmpresa(p.empresa, s);
  if (p.fiscal && typeof p.fiscal === 'object') {
    const f = p.fiscal;
    const [e] = await sql`select correlativo_prefijo, correlativo_siguiente from sarfact.empresas where id = ${s.empresaId}`;
    const prefijo = f.prefijo ? String(f.prefijo) : e.correlativo_prefijo;
    if (!/^\d{3}-\d{3}-\d{2}-$/.test(prefijo)) return err('DATOS', 'El prefijo debe tener el formato 000-000-00-');
    const siguiente = f.siguiente ? n(f.siguiente) : n(e.correlativo_siguiente);
    if (!Number.isSafeInteger(siguiente) || siguiente < 1) return err('DATOS', 'El correlativo siguiente no es válido.');
    const [{ max }] = await sql`select coalesce(max(numero), 0)::bigint as max from sarfact.correlativos
                                 where empresa_id = ${s.empresaId} and correlativo like ${prefijo + '%'} and estado <> 'liberado'`;
    if (siguiente <= n(max)) return err('DATOS', 'El correlativo siguiente no puede ser menor o igual a uno ya emitido (' + max + ').');
    const hasta = f.hasta !== undefined && f.hasta !== '' ? n(f.hasta) : null;
    await sql`update sarfact.empresas set correlativo_prefijo = ${prefijo}, correlativo_siguiente = ${siguiente},
                correlativo_hasta = coalesce(${hasta}, correlativo_hasta) where id = ${s.empresaId}`;
    await bitacora(sql, s, s.empresaId, 'EDITA_PARAMETROS_FISCALES', 'sistema', '', JSON.stringify({ prefijo, siguiente, hasta }));
  }
  return { ok: true };
}

// ----------------------------------------------------------------- usuarios
async function accionListarUsuarios(_p: P, s: Sesion) {
  const r = await sql`select id, usuario, nombre, rol, terminal, activo, creado_el, ultimo_acceso_el, pin
                        from sarfact.usuarios where empresa_id = ${s.empresaId} order by id`;
  const verPin = tienePermiso(s.rol, 'usuario.editar');
  return {
    ok: true, roles: ROLES_INFO,
    usuarios: r.map((u: P) => ({
      id: n(u.id), usuario: u.usuario, nombre: u.nombre, rol: u.rol, terminal: n(u.terminal), activo: u.activo,
      creadoEl: u.creado_el ? new Date(u.creado_el).toISOString() : '', ultimoAccesoEl: u.ultimo_acceso_el ? new Date(u.ultimo_acceso_el).toISOString() : '',
      pin: verPin ? String(u.pin || '') : '••••',
    })),
  };
}

async function accionGuardarUsuario(p: P, s: Sesion) {
  const d = p.usuario_data || {};
  const usuario = String(d.usuario || '').trim().toLowerCase();
  if (!/^[a-z0-9._-]{3,30}$/.test(usuario)) return err('DATOS', 'El usuario debe tener de 3 a 30 letras o números, sin espacios.');
  if (!ROLES_INFO[d.rol]) return err('DATOS', 'Rol no válido: ' + d.rol);
  const id = n(d.id);
  const pin = String(d.pin || '').slice(0, 8);
  const activo = d.activo !== false;

  return await sql.begin(async (tx: any) => {
    await tx`select id from sarfact.empresas where id = ${s.empresaId} for update`;
    const mismo = await tx`select id from sarfact.usuarios where empresa_id = ${s.empresaId} and lower(usuario) = ${usuario}`;
    if (mismo.length && n(mismo[0].id) !== id) return err('DATOS', 'Ya existe un usuario con ese nombre.');

    const usadas = await tx`select id, terminal from sarfact.usuarios where empresa_id = ${s.empresaId} and activo`;
    let terminal = n(d.terminal);
    if (!terminal) { terminal = 1; while (usadas.some((u: P) => n(u.terminal) === terminal && n(u.id) !== id)) terminal++; }
    if (terminal < 1 || terminal > 999) return err('DATOS', 'La terminal debe estar entre 1 y 999.');
    if (activo && usadas.some((u: P) => n(u.terminal) === terminal && n(u.id) !== id)) {
      return err('DATOS', 'La terminal ' + terminal + ' ya la usa otro usuario activo. Cada usuario necesita su propia terminal.');
    }

    if (id) {
      const [u] = await tx`select id, rol from sarfact.usuarios where id = ${id} and empresa_id = ${s.empresaId}`;
      if (!u) return err('DATOS', 'Usuario no encontrado.');
      if (u.rol === 'administrador' && (d.rol !== 'administrador' || !activo)) {
        const [{ c }] = await tx`select count(*)::int as c from sarfact.usuarios where empresa_id = ${s.empresaId} and rol = 'administrador' and activo and id <> ${id}`;
        if (!c) return err('DATOS', 'Debe existir al menos un administrador activo.');
      }
      if (d.password && String(d.password).length < 6) return err('DATOS', 'La contraseña debe tener al menos 6 caracteres.');
      await tx`update sarfact.usuarios set usuario = ${usuario}, nombre = ${String(d.nombre || usuario).slice(0, 80)}, rol = ${d.rol},
                 terminal = ${terminal}, pin = ${pin}, activo = ${activo} where id = ${id}`;
      if (d.password) await tx`update sarfact.usuarios set hash = sarfact.sf_hash(${String(d.password)}), intentos = 0, bloqueado_hasta = null where id = ${id}`;
      await bitacora(tx, s, s.empresaId, 'USUARIO_EDITADO', 'usuario', usuario, 'Rol: ' + d.rol);
      return { ok: true, id };
    }
    if (!d.password || String(d.password).length < 6) return err('DATOS', 'La contraseña debe tener al menos 6 caracteres.');
    const [nuevo] = await tx`insert into sarfact.usuarios (empresa_id, usuario, nombre, rol, terminal, hash, pin, activo)
                             values (${s.empresaId}, ${usuario}, ${String(d.nombre || usuario).slice(0, 80)}, ${d.rol}, ${terminal},
                                     sarfact.sf_hash(${String(d.password)}), ${pin}, ${activo}) returning id`;
    await bitacora(tx, s, s.empresaId, 'USUARIO_CREADO', 'usuario', usuario, 'Rol: ' + d.rol);
    return { ok: true, id: n(nuevo.id) };
  });
}

async function accionEliminarUsuario(p: P, s: Sesion) {
  const id = n(p.id);
  if (id === s.usuarioId) return err('DATOS', 'No puedes desactivar tu propia cuenta.');
  const [u] = await sql`select id, usuario, rol from sarfact.usuarios where id = ${id} and empresa_id = ${s.empresaId}`;
  if (!u) return err('DATOS', 'Usuario no encontrado.');
  if (u.rol === 'administrador') {
    const [{ c }] = await sql`select count(*)::int as c from sarfact.usuarios where empresa_id = ${s.empresaId} and rol = 'administrador' and activo and id <> ${id}`;
    if (!c) return err('DATOS', 'Debe existir al menos un administrador activo.');
  }
  await sql`update sarfact.usuarios set activo = false where id = ${id}`;
  await sql`update sarfact.sesiones set activa = false where usuario_id = ${id}`;
  await bitacora(sql, s, s.empresaId, 'USUARIO_DESACTIVADO', 'usuario', u.usuario);
  return { ok: true };
}

// ----------------------------------------------------------------- bitácora
async function accionBitacora(p: P, s: Sesion) {
  const limite = Math.min(n(p.limite) || 500, APP.bitacoraMax);
  const desde = /^\d{4}-\d{2}-\d{2}$/.test(String(p.desde || '')) ? p.desde + 'T00:00:00-06:00' : null;
  const hasta = /^\d{4}-\d{2}-\d{2}$/.test(String(p.hasta || '')) ? p.hasta + 'T23:59:59-06:00' : null;
  const fu = String(p.usuario || '').toLowerCase(), fa = String(p.filtroAccion || '').toUpperCase(), ft = String(p.texto || '').toLowerCase();
  const oc = !!p.ocultarTecnico;   // sin la actividad automática (carga de datos, descuento de stock por venta…)
  const r = await sql`
    select fecha, usuario, rol, terminal, accion, entidad, entidad_id, detalle from sarfact.bitacora
     where empresa_id = ${s.empresaId}
       and (${desde}::timestamptz is null or fecha >= ${desde}::timestamptz)
       and (${hasta}::timestamptz is null or fecha <= ${hasta}::timestamptz)
       and (${fu} = '' or lower(usuario) like '%' || ${fu} || '%')
       and (${fa} = '' or upper(accion) like '%' || ${fa} || '%')
       and (${ft} = '' or lower(accion || ' ' || coalesce(entidad,'') || ' ' || coalesce(entidad_id,'') || ' ' || coalesce(detalle,'')) like '%' || ${ft} || '%')
       and (not ${oc} or accion not in ('CARGA_DATOS', 'CONSULTA_BITACORA', 'STOCK_PRODUCTO'))
     order by id desc limit ${limite}`;
  // Resumen de control del período (sin los demás filtros)
  const [res] = await sql`
    select count(*) filter (where accion in ('ANULA_FACTURA', 'ANULA_COTIZACION'))::int as anulaciones,
           count(*) filter (where accion like 'ELIMINA_%' or accion = 'PURGA_TOTAL')::int as eliminaciones,
           count(*) filter (where accion = 'AJUSTE_INVENTARIO')::int as ajustes,
           count(*) filter (where accion = 'CAMBIA_PRECIO')::int as precios,
           count(*) filter (where accion in ('LOGIN_FALLIDO', 'PERMISO_DENEGADO', 'RECHAZO_PERMISO'))::int as accesos
      from sarfact.bitacora
     where empresa_id = ${s.empresaId}
       and (${desde}::timestamptz is null or fecha >= ${desde}::timestamptz)
       and (${hasta}::timestamptz is null or fecha <= ${hasta}::timestamptz)`;
  const usuarios = (await sql`select distinct usuario from sarfact.bitacora where empresa_id = ${s.empresaId} and usuario <> '—' order by usuario limit 60`).map((x: P) => x.usuario);
  const [{ total }] = await sql`select count(*)::int as total from sarfact.bitacora where empresa_id = ${s.empresaId}`;
  await bitacora(sql, s, s.empresaId, 'CONSULTA_BITACORA', 'bitacora', '', r.length + ' registros');
  return {
    ok: true, total, resumen: res, usuarios,
    registros: r.map((x: P) => ({ fecha: new Date(x.fecha).toISOString(), usuario: x.usuario, rol: x.rol, terminal: x.terminal,
                                 accion: x.accion, entidad: x.entidad, entidadId: x.entidad_id, detalle: x.detalle })),
  };
}

async function accionObservacion(p: P, s: Sesion) {
  const texto = String(p.texto || '').trim();
  if (!texto) return err('DATOS', 'Escribe la observación antes de guardarla.');
  await bitacora(sql, s, s.empresaId, 'OBSERVACION_AUDITORIA', String(p.entidad || 'general'), String(p.entidadId || ''), texto);
  return { ok: true };
}

// ----------------------------------------------------------------- respaldo
async function accionRespaldo(_p: P, s: Sesion) {
  const [e] = await sql`select * from sarfact.empresas where id = ${s.empresaId}`;
  const docs = await sql`select col, id, doc from sarfact.documentos where empresa_id = ${s.empresaId} and not deleted order by id`;
  const dump: P = {};
  for (const col of Object.keys(COLECCIONES)) dump[col] = [];
  for (const d of docs) dump[d.col].push({ ...d.doc, id: n(d.id) });
  dump.empresa = e.datos;
  dump.sistema = { correlativoPrefijo: e.correlativo_prefijo, correlativoSiguiente: n(e.correlativo_siguiente), correlativoHasta: n(e.correlativo_hasta) };
  dump.generadoEl = new Date().toISOString();
  dump.generadoPor = s.usuario;
  await bitacora(sql, s, s.empresaId, 'RESPALDO_DESCARGADO', 'sistema');
  await sql`update sarfact.empresas set datos = datos || jsonb_build_object('ultimoRespaldo', ${new Date().toISOString()}::text) where id = ${s.empresaId}`;
  return { ok: true, respaldo: dump };
}

/** Vacía los datos de la empresa. Los correlativos ya emitidos se conservan (salvo en la empresa demo). */
async function accionPurgar(p: P, s: Sesion) {
  if (String(p.confirmacion || '') !== 'BORRAR TODO') return err('DATOS', 'Escribe exactamente BORRAR TODO para confirmar.');
  return await sql.begin(async (tx: any) => {
    const [e] = await tx`select rev, es_demo from sarfact.empresas where id = ${s.empresaId} for update`;
    await tx`delete from sarfact.documentos where empresa_id = ${s.empresaId}`;
    await tx`delete from sarfact.turnos where empresa_id = ${s.empresaId}`;
    await tx`delete from sarfact.adjuntos where empresa_id = ${s.empresaId}`;
    await tx`delete from sarfact.autorizaciones_credito where empresa_id = ${s.empresaId}`;
    if (e.es_demo) {
      await tx`delete from sarfact.correlativos where empresa_id = ${s.empresaId}`;
      await tx`update sarfact.empresas set correlativo_siguiente = 1 where id = ${s.empresaId}`;
    } else {
      await tx`update sarfact.correlativos set estado = 'usado' where empresa_id = ${s.empresaId} and estado <> 'usado'`;
    }
    const rev = n(e.rev) + 1;
    await tx`update sarfact.empresas set rev = ${rev} where id = ${s.empresaId}`;
    await bitacora(tx, s, s.empresaId, 'PURGA_TOTAL', 'sistema', '', 'Datos transaccionales eliminados' + (e.es_demo ? ' (demo)' : '; numeración fiscal conservada'));
    return { ok: true, rev };
  });
}

/** Cierra (o reabre) la contabilidad hasta un mes: AAAA-MM, o '' para dejar todo abierto. */
async function accionCerrarPeriodo(p: P, s: Sesion) {
  const hasta = String(p.hasta || '');
  if (hasta && !/^\d{4}-(0[1-9]|1[0-2])$/.test(hasta)) return err('DATOS', 'Indica el mes con el formato AAAA-MM.');
  if (hasta && hasta >= hoy().slice(0, 7)) return err('DATOS', 'Solo se pueden cerrar meses que ya terminaron.');
  const [e] = await sql`select datos from sarfact.empresas where id = ${s.empresaId}`;
  const antes = String(e.datos?.periodoCerradoHasta || '');
  await sql`update sarfact.empresas set datos = datos || jsonb_build_object('periodoCerradoHasta', ${hasta}::text, 'periodoCerradoPor', ${s.usuario}::text,
              'periodoCerradoEl', ${new Date().toISOString()}::text) where id = ${s.empresaId}`;
  await bitacora(sql, s, s.empresaId, hasta && (!antes || hasta > antes) ? 'CIERRA_PERIODO' : 'REABRE_PERIODO', 'sistema', '',
                 'Cerrado hasta: ' + (antes || 'ninguno') + ' → ' + (hasta || 'ninguno'));
  return { ok: true, periodoCerradoHasta: hasta };
}

// -------------------------------------------------------------------- rutas
type Ruta = { publica?: boolean; perm?: string; fn: (p: P, s: Sesion) => Promise<P> };
const RUTAS: Record<string, Ruta> = {
  ping:                { publica: true, fn: async () => ({ ok: true, app: APP.nombre, version: APP.version, instalado: true, rev: 0 }) },
  login:               { publica: true, fn: (p) => accionLogin(p) },
  solicitarClave:      { publica: true, fn: (p) => accionSolicitarClave(p) },
  registroPrueba:      { publica: true, fn: (p) => accionRegistroPrueba(p) },
  sugerirCodigo:       { publica: true, fn: (p) => accionSugerirCodigo(p) },
  solicitudesClave:    { perm: 'usuario.editar', fn: accionSolicitudesClave },
  atenderSolicitud:    { perm: 'usuario.editar', fn: accionAtenderSolicitud },
  logout:              { fn: accionLogout },
  sesion:              { fn: async (_p, s) => ({ ok: true, sesion: sesionPublica(s) }) },
  cambiarPassword:     { fn: accionCambiarPassword },
  bootstrap:           { fn: accionBootstrap },
  sync:                { fn: accionSync },
  cambios:             { fn: accionCambios },
  reservarCorrelativo: { perm: 'factura.crear', fn: accionReservarCorrelativo },
  liberarCorrelativo:  { perm: 'factura.crear', fn: accionLiberarCorrelativo },
  verificarCredito:    { perm: 'factura.crear', fn: accionVerificarCredito },
  subirRecibo:         { perm: 'gasto.crear', fn: accionSubirRecibo },
  verRecibo:           { perm: 'ver.gastos', fn: accionVerRecibo },
  estadoCorrelativos:  { perm: 'ver.facturas', fn: accionEstadoCorrelativos },
  guardarEmpresa:      { perm: 'empresa.editar', fn: accionGuardarEmpresa },
  listarUsuarios:      { perm: 'ver.usuarios', fn: accionListarUsuarios },
  guardarUsuario:      { perm: 'usuario.editar', fn: accionGuardarUsuario },
  eliminarUsuario:     { perm: 'usuario.eliminar', fn: accionEliminarUsuario },
  bitacora:            { perm: 'bitacora.ver', fn: accionBitacora },
  observacion:         { perm: 'auditoria.observar', fn: accionObservacion },
  respaldo:            { perm: 'datos.backup', fn: accionRespaldo },
  purgar:              { perm: 'datos.borrar', fn: accionPurgar },
  cerrarPeriodo:       { perm: 'conta.config', fn: accionCerrarPeriodo },
};

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
  'Access-Control-Allow-Headers': 'content-type, authorization, apikey, x-client-info',
  'Access-Control-Max-Age': '86400',
};
const responder = (obj: P, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8' } });

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  let payload: P = {};
  try {
    if (req.method === 'POST') {
      const texto = await req.text();
      if (texto.length > MAX_CUERPO) return responder(err('TAMANO', 'La petición es demasiado grande.'), 413);
      payload = texto ? JSON.parse(texto) : {};
    } else {
      const u = new URL(req.url);
      payload = u.searchParams.get('payload') ? JSON.parse(u.searchParams.get('payload')!) : Object.fromEntries(u.searchParams);
    }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error('cuerpo');
  } catch (_e) {
    return responder(err('JSON', 'Cuerpo de la petición ilegible.'));
  }

  const accion = String(payload.accion || 'ping');
  delete payload._ip;
  if (accion === 'registroPrueba') {   // la IP solo se usa (cifrada) para limitar registros de prueba
    payload._ip = req.headers.get('cf-connecting-ip') || (req.headers.get('x-forwarded-for') || '').split(',')[0].trim() || req.headers.get('x-real-ip') || '';
  }

  // Administración desde el Panel Molina: acceso propio, separado de las empresas
  if (accion.startsWith('molina')) {
    try {
      const res = await molina(sql, accion, payload, { hoy, n, err, bitacora });
      res.servidorTs = new Date().toISOString();
      return responder(res);
    } catch (e) {
      console.error('Error en', accion, e);
      return responder(err('SERVIDOR', 'Ocurrió un error en el servidor. Intenta de nuevo.'));
    }
  }
  const ruta = RUTAS[accion];
  if (!ruta) return responder(err('ACCION', 'Acción no reconocida: ' + accion));

  let sesion: Sesion | null = null;
  try {
    if (!ruta.publica) {
      const v = await validarToken(payload.token);
      if (!v) return responder(err('SESION', 'Sesión expirada. Vuelve a iniciar sesión.'));
      if ('licencia' in v) return responder(err('LICENCIA', MSG_LICENCIA));
      sesion = v;
      // Con clave temporal solo puede cambiarla (o salir) antes de usar el sistema
      if (sesion.debeCambiar && !['cambiarPassword', 'logout', 'sesion'].includes(accion)) {
        return responder(err('CAMBIAR_CLAVE', 'Debes crear tu contraseña nueva antes de continuar.'));
      }
      if (ruta.perm && !tienePermiso(sesion.rol, ruta.perm)) {
        await bitacora(sql, sesion, sesion.empresaId, 'PERMISO_DENEGADO', accion, '', 'Permiso requerido: ' + ruta.perm);
        return responder(err('PERMISO', 'Tu rol (' + (ROLES_INFO[sesion.rol]?.label || sesion.rol) + ') no tiene autorización para esta operación.'));
      }
    }
    const res = (await ruta.fn(payload, sesion as Sesion)) || {};
    if (res.ok === undefined) res.ok = true;
    res.servidorTs = new Date().toISOString();
    return responder(res);
  } catch (e) {
    console.error('Error en', accion, e);
    if (sesion) await bitacora(sql, sesion, sesion.empresaId, 'ERROR', accion, '', String((e as Error)?.message || e).slice(0, 500));
    return responder(err('SERVIDOR', 'Ocurrió un error en el servidor. Intenta de nuevo.'));
  }
});
