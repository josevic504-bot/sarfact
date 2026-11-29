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

const APP = { nombre: 'SarFact-VM', version: '7.5.0', sesionHoras: 12, maxIntentos: 5, bloqueoMinutos: 15, bitacoraMax: 1500 };
const ZONA = 'America/Tegucigalpa';
const MAX_CUERPO = 3_000_000;      // bytes por petición
const MAX_DOC = 400_000;           // bytes por documento

const COLECCIONES: Record<string, string[]> = {
  productos: ['id','codigo','barras','nombre','categoria','costo','precio','isv','stock','stockMin','unidad','desc'],
  clientes: ['id','nombre','rtn','tipo','exento','email','tel','ciudad','depto','dir'],
  facturas: ['id','numero','fecha','clienteId','estado','metodoPago','refPago','montoPagado','vencimiento','clienteExentoSnap',
             'terceraEdad','subtotal','isv','total','usuario','terminal','items','pagos','obs','anuladaPor','anuladaEl','motivoAnulacion',
             'clienteNombre','clienteRtn','tipoDoc','exoOrden','exoConstancia','exoSag'],
  compras: ['id','fecha','prodId','prodCodigo','prodNombre','qty','costo','total','proveedor','ref','obs','pago','usuario'],
  cuentasPorCobrar: ['id','facturaId','numero','clienteId','clienteNombre','clienteRtn','fechaEmision','fechaVencimiento','totalOriginal','saldo','abonos'],
  historialArqueos: ['id','turno','fecha','apertura','cierre','cajero','usuario','terminal','fondoInicial','totalIngresos','totalEgresos',
                     'totalEfectivo','totalNoEfectivo','totalFisico','esperado','diferencia','estado','detalle'],
};

const PERMISOS: Record<string, string[]> = {
  administrador: ['*'],
  auditor: ['ver.dashboard','ver.facturas','ver.inventario','ver.clientes','ver.arqueo','ver.reportes','ver.empresa','ver.usuarios',
            'ver.bitacora','ver.compras','ver.cpc','factura.ver.todas','producto.costo.ver','arqueo.ver.todos','reporte.dia',
            'reporte.financiero','reporte.exportar','bitacora.ver','bitacora.exportar','auditoria.observar','datos.backup'],
  facturador2: ['ver.dashboard','ver.facturas','ver.inventario','ver.clientes','ver.arqueo','ver.reportes','ver.compras','ver.cpc',
                'factura.crear','factura.ver.todas','factura.anular','factura.cobrar','factura.descuento','factura.tercera_edad',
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
    await db`insert into public.bitacora (empresa_id, usuario, rol, terminal, accion, entidad, entidad_id, detalle)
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
      from public.sesiones s
      join public.usuarios u on u.id = s.usuario_id
      join public.empresas e on e.id = s.empresa_id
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

  const emp = await sql`select id, codigo, nombre, licencia_estado, licencia_vence from public.empresas where codigo = ${codigo}`;
  if (!emp.length) return NO;
  const e = emp[0], empresaId = n(e.id);
  if (!licenciaVigente(e)) return err('LICENCIA', MSG_LICENCIA);

  const us = await sql`select * from public.usuarios where empresa_id = ${empresaId} and lower(usuario) = ${usuario}`;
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

  const [{ ok }] = await sql`select public.sf_clave_ok(${password}, ${u.hash}) as ok`;
  if (!ok) {
    const intentos = n(u.intentos) + 1;
    if (intentos >= APP.maxIntentos) {
      await sql`update public.usuarios set intentos = 0, bloqueado_hasta = now() + make_interval(mins => ${APP.bloqueoMinutos}) where id = ${u.id}`;
    } else {
      await sql`update public.usuarios set intentos = ${intentos} where id = ${u.id}`;
    }
    await bitacora(sql, { usuario: u.usuario, rol: u.rol }, empresaId, 'LOGIN_FALLIDO', 'usuario', u.usuario, 'Intento ' + intentos + ' de ' + APP.maxIntentos);
    return NO;
  }

  await sql`update public.usuarios set intentos = 0, bloqueado_hasta = null, ultimo_acceso_el = now() where id = ${u.id}`;
  await sql`delete from public.sesiones where empresa_id = ${empresaId} and expira_el < now() - interval '1 day'`;
  const token = tokenNuevo();
  const expira = new Date(Date.now() + APP.sesionHoras * 3600_000);
  await sql`insert into public.sesiones (token, empresa_id, usuario_id, expira_el, agente)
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
  const r = await sql`select u.id, u.usuario, u.rol, e.id as empresa_id from public.usuarios u join public.empresas e on e.id = u.empresa_id
                       where e.codigo = ${codigo} and lower(u.usuario) = ${usuario} and u.activo`;
  if (!r.length) return LISTO;
  const u = r[0], empresaId = n(u.empresa_id);
  const [{ c }] = await sql`select count(*)::int as c from public.solicitudes_clave where empresa_id = ${empresaId} and creado_el > now() - interval '1 hour'`;
  if (c >= 20) return LISTO;   // freno contra abusos
  const ya = await sql`select 1 from public.solicitudes_clave where usuario_id = ${u.id} and estado = 'pendiente'`;
  if (!ya.length) {
    await sql`insert into public.solicitudes_clave (empresa_id, usuario_id) values (${empresaId}, ${u.id})`;
    await bitacora(sql, { usuario: u.usuario, rol: u.rol }, empresaId, 'SOLICITUD_CLAVE', 'usuario', u.usuario, 'Pidió restablecer su contraseña');
  }
  return LISTO;
}

async function accionSolicitudesClave(_p: P, s: Sesion) {
  const r = await sql`select sc.id, sc.creado_el, u.usuario, u.nombre, u.rol from public.solicitudes_clave sc
                        join public.usuarios u on u.id = sc.usuario_id
                       where sc.empresa_id = ${s.empresaId} and sc.estado = 'pendiente' and sc.usuario_id <> ${s.usuarioId}
                       order by sc.creado_el`;
  return { ok: true, solicitudes: r.map((x: P) => ({ id: n(x.id), usuario: x.usuario, nombre: x.nombre, rol: x.rol,
    rolLabel: ROLES_INFO[x.rol]?.label || x.rol, fecha: new Date(x.creado_el).toISOString() })) };
}

async function accionAtenderSolicitud(p: P, s: Sesion) {
  const id = n(p.id);
  const [sc] = await sql`select sc.id, sc.usuario_id, u.usuario, u.nombre from public.solicitudes_clave sc join public.usuarios u on u.id = sc.usuario_id
                          where sc.id = ${id} and sc.empresa_id = ${s.empresaId} and sc.estado = 'pendiente'`;
  if (!sc) return err('DATOS', 'Esa solicitud ya fue atendida.');
  if (n(sc.usuario_id) === s.usuarioId) return err('DATOS', 'No puedes atender tu propia solicitud.');
  if (!p.generar) {
    await sql`update public.solicitudes_clave set estado = 'descartada', atendida_por = ${s.usuario}, atendida_el = now() where id = ${id}`;
    await bitacora(sql, s, s.empresaId, 'SOLICITUD_CLAVE_DESCARTADA', 'usuario', sc.usuario);
    return { ok: true };
  }
  const clave = claveNueva();
  await sql`update public.usuarios set hash = public.sf_hash(${clave}), intentos = 0, bloqueado_hasta = null, debe_cambiar = true where id = ${sc.usuario_id}`;
  await sql`update public.sesiones set activa = false where usuario_id = ${sc.usuario_id}`;
  await sql`update public.solicitudes_clave set estado = 'atendida', atendida_por = ${s.usuario}, atendida_el = now()
             where usuario_id = ${sc.usuario_id} and estado = 'pendiente'`;
  await bitacora(sql, s, s.empresaId, 'CLAVE_TEMPORAL', 'usuario', sc.usuario, 'Clave temporal generada por solicitud');
  return { ok: true, clave, usuario: sc.usuario, nombre: sc.nombre };
}

async function accionLogout(_p: P, s: Sesion) {
  await sql`update public.sesiones set activa = false where token = ${s.token}`;
  await bitacora(sql, s, s.empresaId, 'LOGOUT', 'usuario', s.usuario);
  return { ok: true };
}

async function accionCambiarPassword(p: P, s: Sesion) {
  const actual = String(p.actual || ''), nueva = String(p.nueva || '');
  if (nueva.length < 6) return err('DATOS', 'La nueva contraseña debe tener al menos 6 caracteres.');
  const [u] = await sql`select hash from public.usuarios where id = ${s.usuarioId} and empresa_id = ${s.empresaId}`;
  if (!u) return err('DATOS', 'Usuario no encontrado.');
  const [{ ok }] = await sql`select public.sf_clave_ok(${actual}, ${u.hash}) as ok`;
  if (!ok) return err('DATOS', 'La contraseña actual no coincide.');
  if (nueva === actual) return err('DATOS', 'La contraseña nueva debe ser distinta de la actual.');
  await sql`update public.usuarios set hash = public.sf_hash(${nueva}), debe_cambiar = false where id = ${s.usuarioId}`;
  await bitacora(sql, s, s.empresaId, 'PASSWORD_CAMBIADA', 'usuario', s.usuario);
  return { ok: true };
}

// -------------------------------------------------------------------- datos
function filtrarPorRol(col: string, filas: P[], s: Sesion) {
  if (col === 'facturas' && !tienePermiso(s.rol, 'factura.ver.todas')) filas = filas.filter(f => String(f.usuario) === String(s.usuario));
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
  const [e] = await sql`select * from public.empresas where id = ${s.empresaId}`;
  const docs = await sql`select col, id, doc from public.documentos where empresa_id = ${s.empresaId} and not deleted order by id`;
  const data: P = {};
  for (const col of Object.keys(COLECCIONES)) data[col] = [];
  for (const d of docs) data[d.col].push({ ...d.doc, id: n(d.id) });
  for (const col of Object.keys(COLECCIONES)) data[col] = filtrarPorRol(col, data[col], s);

  const t = s.terminal;
  data.nextProdId = siguienteId(data.productos, t);
  data.nextCliId = siguienteId(data.clientes, t);
  data.nextFacturaId = siguienteId(data.facturas, t);
  data.nextCompraId = siguienteId(data.compras, t);
  data.nextCPCId = siguienteId(data.cuentasPorCobrar, t);
  data.empresa = e.datos || {};
  const [yo] = await sql`select pin from public.usuarios where id = ${s.usuarioId}`;
  data.seguridad = { pin: yo ? String(yo.pin || '') : '', adminPass: '' };
  data.nextFacturaNum = n(e.correlativo_siguiente) || 1;
  const tur = await sql`select datos from public.turnos where empresa_id = ${s.empresaId} and usuario = ${s.usuario} and estado = 'abierto'`;
  data.arqueoActual = tur.length ? tur[0].datos : turnoVacio();

  let solicitudesClave = 0;
  if (tienePermiso(s.rol, 'usuario.editar')) {
    const [{ c }] = await sql`select count(*)::int as c from public.solicitudes_clave
                               where empresa_id = ${s.empresaId} and estado = 'pendiente' and usuario_id <> ${s.usuarioId}`;
    solicitudesClave = c;
  }
  await bitacora(sql, s, s.empresaId, 'CARGA_DATOS', 'sistema', '', 'rev ' + e.rev);
  return {
    solicitudesClave,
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
    String(previo[c] ?? '') === String(doc[c] ?? ''));
}

function permisoDeOperacion(col: string, op: string, previo: P | null, doc: P) {
  if (op === 'delete') {
    return ({ facturas: 'factura.eliminar', productos: 'producto.eliminar', clientes: 'cliente.eliminar', compras: 'compra.eliminar',
              cuentasPorCobrar: 'cpc.eliminar', historialArqueos: 'arqueo.eliminar' } as P)[col] || 'datos.borrar';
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
  }
  return 'datos.escribir';
}

function resumenDoc(col: string, d: P) {
  if (col === 'facturas') return (d.numero || '') + ' · ' + (d.estado || '') + ' · L ' + (d.total || 0);
  if (col === 'productos') return (d.codigo || '') + ' · ' + (d.nombre || '') + ' · stock ' + d.stock;
  if (col === 'clientes') return (d.nombre || '') + ' · RTN ' + (d.rtn || '');
  if (col === 'compras') return (d.prodNombre || '') + ' · L ' + (d.total || 0);
  if (col === 'cuentasPorCobrar') return (d.numero || '') + ' · saldo L ' + (d.saldo || 0);
  if (col === 'historialArqueos') return 'Turno ' + (d.turno || '') + ' · dif L ' + (d.diferencia || 0);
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

  if (ops.length) {
    await sql.begin(async (tx: any) => {
      const [e] = await tx`select rev from public.empresas where id = ${s.empresaId} for update`;   // serializa por empresa
      const rev = n(e.rev) + 1;
      for (const o of ops) {
        const col = String(o?.col || '');
        if (!COLECCIONES[col]) { rechazadas.push({ op: { col }, motivo: 'Colección desconocida' }); continue; }
        const docIn = (o.doc && typeof o.doc === 'object' && !Array.isArray(o.doc)) ? o.doc : {};
        const id = n(docIn.id || o.id);
        if (!Number.isSafeInteger(id) || id <= 0) { rechazadas.push({ op: { col }, motivo: 'Registro sin id' }); continue; }
        if (JSON.stringify(docIn).length > MAX_DOC) { rechazadas.push({ op: { col, id }, motivo: 'Documento demasiado grande' }); continue; }

        const prev = await tx`select doc, deleted from public.documentos where empresa_id = ${s.empresaId} and col = ${col} and id = ${id}`;
        const previo: P | null = prev.length && !prev[0].deleted ? prev[0].doc : null;
        const borrar = o.op === 'delete';
        if (borrar && !previo) { aplicadas.push({ col, id, op: 'delete' }); continue; }

        const doc = limpiar(col, docIn);
        doc.id = id;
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
          if (!previo) { doc.usuario = s.usuario; doc.terminal = s.terminal; doc.tipoDoc = String(doc.numero || '').startsWith('REC-') ? 'recibo' : 'factura'; }
          else {
            doc.usuario = previo.usuario; doc.terminal = previo.terminal;
            if (previo.estado !== 'cancelada' && doc.estado === 'cancelada') { doc.anuladaPor = s.usuario; doc.anuladaEl = new Date().toISOString(); }
            else { doc.anuladaPor = previo.anuladaPor ?? doc.anuladaPor; doc.anuladaEl = previo.anuladaEl ?? doc.anuladaEl; }
            if (previo.numero) doc.numero = previo.numero;   // el número fiscal no se cambia después de emitido
            doc.tipoDoc = previo.tipoDoc || 'factura';
          }
        }
        if (col === 'compras') doc.usuario = previo ? previo.usuario : s.usuario;
        if (col === 'historialArqueos') {
          doc.usuario = previo ? previo.usuario : s.usuario;
          doc.terminal = previo ? previo.terminal : s.terminal;
        }

        const guardar = borrar ? previo! : doc;
        await tx`insert into public.documentos (empresa_id, col, id, doc, rev, updated_at, updated_by, deleted)
                 values (${s.empresaId}, ${col}, ${id}, ${sql.json(guardar)}, ${rev}, now(), ${s.usuario}, ${borrar})
                 on conflict (empresa_id, col, id) do update
                   set doc = excluded.doc, rev = excluded.rev, updated_at = excluded.updated_at,
                       updated_by = excluded.updated_by, deleted = excluded.deleted`;

        // Una factura nueva marca su correlativo como usado
        if (col === 'facturas' && !previo && doc.numero && doc.tipoDoc !== 'recibo') {
          await tx`update public.correlativos set estado = 'usado', usado_el = now(), factura_id = ${id}
                    where empresa_id = ${s.empresaId} and correlativo = ${String(doc.numero)} and estado <> 'usado'`;
        }
        aplicadas.push({ col, id, op: borrar ? 'delete' : 'upsert' });
        await bitacora(tx, s, s.empresaId, (borrar ? 'ELIMINA_' : (previo ? 'EDITA_' : 'CREA_')) + col.toUpperCase(), col, id, resumenDoc(col, guardar));
      }
      if (aplicadas.length) await tx`update public.empresas set rev = ${rev} where id = ${s.empresaId}`;
    });
  }

  if (p.empresa && typeof p.empresa === 'object' && tienePermiso(s.rol, 'empresa.editar')) {
    await guardarDatosEmpresa(p.empresa, s);
  }
  if (p.arqueoActual && typeof p.arqueoActual === 'object' && tienePermiso(s.rol, 'arqueo.abrir')) {
    const estado = p.arqueoActual.turnoCerrado === false ? 'abierto' : 'cerrado';
    await sql`insert into public.turnos (empresa_id, usuario, estado, actualizado_el, datos)
              values (${s.empresaId}, ${s.usuario}, ${estado}, now(), ${sql.json(p.arqueoActual)})
              on conflict (empresa_id, usuario) do update set estado = excluded.estado, actualizado_el = now(), datos = excluded.datos`;
  }

  const res: P = await accionCambios({ rev: p.rev }, s);
  res.aplicadas = aplicadas;
  res.rechazadas = rechazadas;
  return res;
}

async function accionCambios(p: P, s: Sesion) {
  const desde = n(p.rev);
  const [e] = await sql`select rev, correlativo_siguiente from public.empresas where id = ${s.empresaId}`;
  const filas = await sql`select col, id, doc, rev, updated_at, updated_by, deleted from public.documentos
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
                           from public.empresas where id = ${s.empresaId} for update`;
    // Modo «sin SAR»: recibo interno con numeración propia (sin CAI, no usa el rango autorizado)
    if (e.datos?.modoFacturacion === 'interno') {
      const [r] = await tx`update public.empresas set recibo_siguiente = recibo_siguiente + 1 where id = ${s.empresaId} returning recibo_siguiente - 1 as num`;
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
    const lib = await tx`select numero from public.correlativos where empresa_id = ${s.empresaId} and estado = 'liberado'
                          and correlativo like ${prefijo + '%'} order by numero limit 1 for update`;
    if (lib.length) {
      const num = n(lib[0].numero);
      await tx`update public.correlativos set estado = 'reservado', usuario = ${s.usuario}, terminal = ${s.terminal},
                 reservado_el = now(), usado_el = null, factura_id = null where empresa_id = ${s.empresaId} and numero = ${num}`;
      return resp(num);
    }
    // 2) Tomar el siguiente del rango autorizado
    const num = n(e.correlativo_siguiente) || 1;
    if (hasta && num > hasta) return err('RANGO', 'El rango autorizado por el SAR se agotó (' + hasta + '). Solicita un nuevo CAI.');
    await tx`update public.empresas set correlativo_siguiente = ${num + 1} where id = ${s.empresaId}`;
    await tx`insert into public.correlativos (empresa_id, numero, correlativo, estado, usuario, terminal, reservado_el)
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
    await sql`update public.correlativos set estado = 'usado', usado_el = now(), factura_id = ${n(p.facturaId) || null}
               where empresa_id = ${s.empresaId} and numero = ${num} and estado = 'reservado'`;
  } else {
    await sql`update public.correlativos set estado = 'liberado'
               where empresa_id = ${s.empresaId} and numero = ${num} and estado = 'reservado' and usuario = ${s.usuario}`;
  }
  return { ok: true };
}

async function accionEstadoCorrelativos(_p: P, s: Sesion) {
  const [e] = await sql`select correlativo_prefijo, correlativo_siguiente, correlativo_hasta from public.empresas where id = ${s.empresaId}`;
  const c = await sql`select estado, count(*)::int as c from public.correlativos where empresa_id = ${s.empresaId} group by estado`;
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
    if (v !== null && typeof v === 'object') continue;
    limpio[k] = typeof v === 'string' ? v.slice(0, k === 'logo' ? 300_000 : 500) : v;
  }
  await sql`update public.empresas set datos = datos || ${sql.json(limpio)},
              nombre = coalesce(nullif(${String(limpio.nombre || '')}, ''), nombre) where id = ${s.empresaId}`;
  await bitacora(sql, s, s.empresaId, 'EDITA_EMPRESA', 'empresa', limpio.rtn || '', limpio.nombre || '');
}

async function accionGuardarEmpresa(p: P, s: Sesion) {
  if (p.empresa && typeof p.empresa === 'object') await guardarDatosEmpresa(p.empresa, s);
  if (p.fiscal && typeof p.fiscal === 'object') {
    const f = p.fiscal;
    const [e] = await sql`select correlativo_prefijo, correlativo_siguiente from public.empresas where id = ${s.empresaId}`;
    const prefijo = f.prefijo ? String(f.prefijo) : e.correlativo_prefijo;
    if (!/^\d{3}-\d{3}-\d{2}-$/.test(prefijo)) return err('DATOS', 'El prefijo debe tener el formato 000-000-00-');
    const siguiente = f.siguiente ? n(f.siguiente) : n(e.correlativo_siguiente);
    if (!Number.isSafeInteger(siguiente) || siguiente < 1) return err('DATOS', 'El correlativo siguiente no es válido.');
    const [{ max }] = await sql`select coalesce(max(numero), 0)::bigint as max from public.correlativos
                                 where empresa_id = ${s.empresaId} and correlativo like ${prefijo + '%'} and estado <> 'liberado'`;
    if (siguiente <= n(max)) return err('DATOS', 'El correlativo siguiente no puede ser menor o igual a uno ya emitido (' + max + ').');
    const hasta = f.hasta !== undefined && f.hasta !== '' ? n(f.hasta) : null;
    await sql`update public.empresas set correlativo_prefijo = ${prefijo}, correlativo_siguiente = ${siguiente},
                correlativo_hasta = coalesce(${hasta}, correlativo_hasta) where id = ${s.empresaId}`;
    await bitacora(sql, s, s.empresaId, 'EDITA_PARAMETROS_FISCALES', 'sistema', '', JSON.stringify({ prefijo, siguiente, hasta }));
  }
  return { ok: true };
}

// ----------------------------------------------------------------- usuarios
async function accionListarUsuarios(_p: P, s: Sesion) {
  const r = await sql`select id, usuario, nombre, rol, terminal, activo, creado_el, ultimo_acceso_el, pin
                        from public.usuarios where empresa_id = ${s.empresaId} order by id`;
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
    await tx`select id from public.empresas where id = ${s.empresaId} for update`;
    const mismo = await tx`select id from public.usuarios where empresa_id = ${s.empresaId} and lower(usuario) = ${usuario}`;
    if (mismo.length && n(mismo[0].id) !== id) return err('DATOS', 'Ya existe un usuario con ese nombre.');

    const usadas = await tx`select id, terminal from public.usuarios where empresa_id = ${s.empresaId} and activo`;
    let terminal = n(d.terminal);
    if (!terminal) { terminal = 1; while (usadas.some((u: P) => n(u.terminal) === terminal && n(u.id) !== id)) terminal++; }
    if (terminal < 1 || terminal > 999) return err('DATOS', 'La terminal debe estar entre 1 y 999.');
    if (activo && usadas.some((u: P) => n(u.terminal) === terminal && n(u.id) !== id)) {
      return err('DATOS', 'La terminal ' + terminal + ' ya la usa otro usuario activo. Cada usuario necesita su propia terminal.');
    }

    if (id) {
      const [u] = await tx`select id, rol from public.usuarios where id = ${id} and empresa_id = ${s.empresaId}`;
      if (!u) return err('DATOS', 'Usuario no encontrado.');
      if (u.rol === 'administrador' && (d.rol !== 'administrador' || !activo)) {
        const [{ c }] = await tx`select count(*)::int as c from public.usuarios where empresa_id = ${s.empresaId} and rol = 'administrador' and activo and id <> ${id}`;
        if (!c) return err('DATOS', 'Debe existir al menos un administrador activo.');
      }
      if (d.password && String(d.password).length < 6) return err('DATOS', 'La contraseña debe tener al menos 6 caracteres.');
      await tx`update public.usuarios set usuario = ${usuario}, nombre = ${String(d.nombre || usuario).slice(0, 80)}, rol = ${d.rol},
                 terminal = ${terminal}, pin = ${pin}, activo = ${activo} where id = ${id}`;
      if (d.password) await tx`update public.usuarios set hash = public.sf_hash(${String(d.password)}), intentos = 0, bloqueado_hasta = null where id = ${id}`;
      await bitacora(tx, s, s.empresaId, 'USUARIO_EDITADO', 'usuario', usuario, 'Rol: ' + d.rol);
      return { ok: true, id };
    }
    if (!d.password || String(d.password).length < 6) return err('DATOS', 'La contraseña debe tener al menos 6 caracteres.');
    const [nuevo] = await tx`insert into public.usuarios (empresa_id, usuario, nombre, rol, terminal, hash, pin, activo)
                             values (${s.empresaId}, ${usuario}, ${String(d.nombre || usuario).slice(0, 80)}, ${d.rol}, ${terminal},
                                     public.sf_hash(${String(d.password)}), ${pin}, ${activo}) returning id`;
    await bitacora(tx, s, s.empresaId, 'USUARIO_CREADO', 'usuario', usuario, 'Rol: ' + d.rol);
    return { ok: true, id: n(nuevo.id) };
  });
}

async function accionEliminarUsuario(p: P, s: Sesion) {
  const id = n(p.id);
  if (id === s.usuarioId) return err('DATOS', 'No puedes desactivar tu propia cuenta.');
  const [u] = await sql`select id, usuario, rol from public.usuarios where id = ${id} and empresa_id = ${s.empresaId}`;
  if (!u) return err('DATOS', 'Usuario no encontrado.');
  if (u.rol === 'administrador') {
    const [{ c }] = await sql`select count(*)::int as c from public.usuarios where empresa_id = ${s.empresaId} and rol = 'administrador' and activo and id <> ${id}`;
    if (!c) return err('DATOS', 'Debe existir al menos un administrador activo.');
  }
  await sql`update public.usuarios set activo = false where id = ${id}`;
  await sql`update public.sesiones set activa = false where usuario_id = ${id}`;
  await bitacora(sql, s, s.empresaId, 'USUARIO_DESACTIVADO', 'usuario', u.usuario);
  return { ok: true };
}

// ----------------------------------------------------------------- bitácora
async function accionBitacora(p: P, s: Sesion) {
  const limite = Math.min(n(p.limite) || 500, APP.bitacoraMax);
  const desde = /^\d{4}-\d{2}-\d{2}$/.test(String(p.desde || '')) ? p.desde + 'T00:00:00-06:00' : null;
  const hasta = /^\d{4}-\d{2}-\d{2}$/.test(String(p.hasta || '')) ? p.hasta + 'T23:59:59-06:00' : null;
  const fu = String(p.usuario || '').toLowerCase(), fa = String(p.filtroAccion || '').toUpperCase(), ft = String(p.texto || '').toLowerCase();
  const r = await sql`
    select fecha, usuario, rol, terminal, accion, entidad, entidad_id, detalle from public.bitacora
     where empresa_id = ${s.empresaId}
       and (${desde}::timestamptz is null or fecha >= ${desde}::timestamptz)
       and (${hasta}::timestamptz is null or fecha <= ${hasta}::timestamptz)
       and (${fu} = '' or lower(usuario) like '%' || ${fu} || '%')
       and (${fa} = '' or upper(accion) like '%' || ${fa} || '%')
       and (${ft} = '' or lower(accion || ' ' || coalesce(entidad,'') || ' ' || coalesce(entidad_id,'') || ' ' || coalesce(detalle,'')) like '%' || ${ft} || '%')
     order by id desc limit ${limite}`;
  const [{ total }] = await sql`select count(*)::int as total from public.bitacora where empresa_id = ${s.empresaId}`;
  await bitacora(sql, s, s.empresaId, 'CONSULTA_BITACORA', 'bitacora', '', r.length + ' registros');
  return {
    ok: true, total,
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
  const [e] = await sql`select * from public.empresas where id = ${s.empresaId}`;
  const docs = await sql`select col, id, doc from public.documentos where empresa_id = ${s.empresaId} and not deleted order by id`;
  const dump: P = {};
  for (const col of Object.keys(COLECCIONES)) dump[col] = [];
  for (const d of docs) dump[d.col].push({ ...d.doc, id: n(d.id) });
  dump.empresa = e.datos;
  dump.sistema = { correlativoPrefijo: e.correlativo_prefijo, correlativoSiguiente: n(e.correlativo_siguiente), correlativoHasta: n(e.correlativo_hasta) };
  dump.generadoEl = new Date().toISOString();
  dump.generadoPor = s.usuario;
  await bitacora(sql, s, s.empresaId, 'RESPALDO_DESCARGADO', 'sistema');
  return { ok: true, respaldo: dump };
}

/** Vacía los datos de la empresa. Los correlativos ya emitidos se conservan (salvo en la empresa demo). */
async function accionPurgar(p: P, s: Sesion) {
  if (String(p.confirmacion || '') !== 'BORRAR TODO') return err('DATOS', 'Escribe exactamente BORRAR TODO para confirmar.');
  return await sql.begin(async (tx: any) => {
    const [e] = await tx`select rev, es_demo from public.empresas where id = ${s.empresaId} for update`;
    await tx`delete from public.documentos where empresa_id = ${s.empresaId}`;
    await tx`delete from public.turnos where empresa_id = ${s.empresaId}`;
    if (e.es_demo) {
      await tx`delete from public.correlativos where empresa_id = ${s.empresaId}`;
      await tx`update public.empresas set correlativo_siguiente = 1 where id = ${s.empresaId}`;
    } else {
      await tx`update public.correlativos set estado = 'usado' where empresa_id = ${s.empresaId} and estado <> 'usado'`;
    }
    const rev = n(e.rev) + 1;
    await tx`update public.empresas set rev = ${rev} where id = ${s.empresaId}`;
    await bitacora(tx, s, s.empresaId, 'PURGA_TOTAL', 'sistema', '', 'Datos transaccionales eliminados' + (e.es_demo ? ' (demo)' : '; numeración fiscal conservada'));
    return { ok: true, rev };
  });
}

// -------------------------------------------------------------------- rutas
type Ruta = { publica?: boolean; perm?: string; fn: (p: P, s: Sesion) => Promise<P> };
const RUTAS: Record<string, Ruta> = {
  ping:                { publica: true, fn: async () => ({ ok: true, app: APP.nombre, version: APP.version, instalado: true, rev: 0 }) },
  login:               { publica: true, fn: (p) => accionLogin(p) },
  solicitarClave:      { publica: true, fn: (p) => accionSolicitarClave(p) },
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
  estadoCorrelativos:  { perm: 'ver.facturas', fn: accionEstadoCorrelativos },
  guardarEmpresa:      { perm: 'empresa.editar', fn: accionGuardarEmpresa },
  listarUsuarios:      { perm: 'ver.usuarios', fn: accionListarUsuarios },
  guardarUsuario:      { perm: 'usuario.editar', fn: accionGuardarUsuario },
  eliminarUsuario:     { perm: 'usuario.eliminar', fn: accionEliminarUsuario },
  bitacora:            { perm: 'bitacora.ver', fn: accionBitacora },
  observacion:         { perm: 'auditoria.observar', fn: accionObservacion },
  respaldo:            { perm: 'datos.backup', fn: accionRespaldo },
  purgar:              { perm: 'datos.borrar', fn: accionPurgar },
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
