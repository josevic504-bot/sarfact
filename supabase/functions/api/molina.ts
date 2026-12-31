// ============================================================================
// SarFact-VM · Administración desde el Panel Molina (súper administrador)
// Acciones «molina*». No usan la sesión de una empresa: tienen su propio acceso
// (la misma clave del Panel Molina, guardada aquí con bcrypt) y su propio token.
// ============================================================================
// deno-lint-ignore-file no-explicit-any
type P = Record<string, any>;
type Ayuda = {
  hoy: () => string;
  n: (v: unknown) => number;
  err: (codigo: string, error: string) => P;
  bitacora: (db: any, s: any, empresaId: number | null, accion: string, entidad?: string, entidadId?: unknown, detalle?: string) => Promise<void>;
};

const MAX_INTENTOS = 5, BLOQUEO_MIN = 15, SESION_DIAS = 30;
const YO = { usuario: 'molina', rol: 'Molina Soluciones' };
const ESTADOS = ['prueba', 'activa', 'suspendida'];
const ROLES = ['admin', 'auditor', 'facturador2', 'facturador'];

const MAY = 'ABCDEFGHJKLMNPQRSTUVWXYZ', MIN = 'abcdefghijkmnpqrstuvwxyz', CIFRAS = '23456789';
export function claveNueva() {
  // Ej.: Rk7d-Tm4p (9 caracteres, sin letras que se confunden como l/1 u O/0)
  const azar = (alf: string) => alf[crypto.getRandomValues(new Uint32Array(1))[0] % alf.length];
  const bloque = () => azar(MAY) + azar(MIN) + azar(CIFRAS) + azar(MIN);
  return bloque() + '-' + bloque();
}
const tokenNuevo = () => 'm' + crypto.randomUUID().replace(/-/g, '') + crypto.randomUUID().replace(/-/g, '');
const fecha = (v: unknown) => (v instanceof Date ? v.toISOString() : v ? String(v) : null);
const dia = (v: unknown) => (v ? (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10) : null);

async function bloqueo(sql: any, a: Ayuda) {
  const [r] = await sql`select hash, activacion_hash, intentos, bloqueado_hasta from sarfact.molina_acceso where id = 1`;
  if (r.bloqueado_hasta && new Date(r.bloqueado_hasta).getTime() > Date.now()) {
    const min = Math.ceil((new Date(r.bloqueado_hasta).getTime() - Date.now()) / 60000);
    return { r, error: a.err('BLOQUEADO', 'Demasiados intentos. Prueba de nuevo en ' + min + ' min.') };
  }
  return { r, error: null };
}
async function fallo(sql: any) {
  await sql`update sarfact.molina_acceso set
              intentos = case when intentos + 1 >= ${MAX_INTENTOS} then 0 else intentos + 1 end,
              bloqueado_hasta = case when intentos + 1 >= ${MAX_INTENTOS} then now() + make_interval(mins => ${BLOQUEO_MIN}) else bloqueado_hasta end
            where id = 1`;
}
async function abrirSesion(sql: any, agente: unknown) {
  await sql`update sarfact.molina_acceso set intentos = 0, bloqueado_hasta = null where id = 1`;
  await sql`delete from sarfact.molina_sesiones where expira_el < now()`;
  const token = tokenNuevo();
  await sql`insert into sarfact.molina_sesiones (token, expira_el, agente)
            values (${token}, now() + make_interval(days => ${SESION_DIAS}), ${String(agente || '').slice(0, 120)})`;
  return token;
}

export async function molina(sql: any, accion: string, p: P, a: Ayuda): Promise<P> {
  // ---------------------------------------------------------- sin sesión
  if (accion === 'molinaEstado') {
    const [r] = await sql`select hash is not null as activado from sarfact.molina_acceso where id = 1`;
    return { ok: true, activado: !!r.activado };
  }
  if (accion === 'molinaActivar') {
    const codigo = String(p.codigo || '').trim(), clave = String(p.clave || '');
    const { r, error } = await bloqueo(sql, a);
    if (error) return error;
    if (!r.activacion_hash) return a.err('ACTIVACION', 'No hay una activación pendiente. Entra con la clave del Panel.');
    if (clave.length < 6) return a.err('DATOS', 'La clave debe tener al menos 6 caracteres.');
    const [{ ok }] = await sql`select sarfact.sf_clave_ok(${codigo}, ${r.activacion_hash}) as ok`;
    if (!ok) { await fallo(sql); return a.err('CREDENCIALES', 'El código de activación no es correcto.'); }
    await sql`update sarfact.molina_acceso set hash = sarfact.sf_hash(${clave}), activacion_hash = null, actualizado_el = now() where id = 1`;
    await a.bitacora(sql, YO, null, 'MOLINA_ACTIVADO', 'panel');
    return { ok: true, token: await abrirSesion(sql, p.agente) };
  }
  if (accion === 'molinaLogin') {
    const clave = String(p.clave || '');
    const { r, error } = await bloqueo(sql, a);
    if (error) return error;
    if (!r.hash) return a.err('NO_ACTIVADO', 'SarFact todavía no está conectado al Panel.');
    const [{ ok }] = await sql`select sarfact.sf_clave_ok(${clave}, ${r.hash}) as ok`;
    if (!ok) { await fallo(sql); return a.err('CREDENCIALES', 'La clave no coincide con la de SarFact.'); }
    return { ok: true, token: await abrirSesion(sql, p.agente) };
  }

  // ---------------------------------------------------------- con sesión
  const tok = String(p.mtok || '');
  const ses = tok && tok.length < 100 ? await sql`select token from sarfact.molina_sesiones where token = ${tok} and expira_el > now()` : [];
  if (!ses.length) return a.err('MOLINA_SESION', 'La sesión de SarFact en el Panel venció. Entra de nuevo.');

  if (accion === 'molinaSalir') {
    await sql`delete from sarfact.molina_sesiones where token = ${tok}`;
    return { ok: true };
  }

  if (accion === 'molinaResumen') {
    const mes = a.hoy().slice(0, 7);
    const r = await sql`
      select e.codigo, e.nombre, e.licencia_estado, e.licencia_vence, e.licencia_plan, e.contacto, e.telefono, e.notas,
             e.es_demo, e.creado_el, e.correlativo_siguiente,
             (select count(*) from sarfact.usuarios u where u.empresa_id = e.id and u.activo)::int as usuarios,
             (select max(u.ultimo_acceso_el) from sarfact.usuarios u where u.empresa_id = e.id) as ultimo_acceso,
             (select count(*) from sarfact.documentos d where d.empresa_id = e.id and d.col = 'facturas' and not d.deleted
                 and d.doc->>'fecha' like ${mes + '%'})::int as facturas_mes,
             (select count(*) from sarfact.documentos d where d.empresa_id = e.id and d.col = 'facturas' and not d.deleted)::int as facturas_total,
             (select count(*) from sarfact.solicitudes_clave sc where sc.empresa_id = e.id and sc.estado = 'pendiente')::int as solicitudes
        from sarfact.empresas e order by e.creado_el desc`;
    return {
      ok: true, hoy: a.hoy(),
      empresas: r.map((e: P) => ({
        codigo: e.codigo, nombre: e.nombre, estado: e.licencia_estado, vence: dia(e.licencia_vence), plan: e.licencia_plan || '',
        contacto: e.contacto || '', telefono: e.telefono || '', notas: e.notas || '', demo: e.es_demo, creado: fecha(e.creado_el),
        correlativo: a.n(e.correlativo_siguiente), usuarios: e.usuarios, ultimoAcceso: fecha(e.ultimo_acceso),
        facturasMes: e.facturas_mes, facturasTotal: e.facturas_total, solicitudes: e.solicitudes,
      })),
    };
  }

  const codigo = String(p.codigo || '').trim().toUpperCase();

  if (accion === 'molinaEmpresa') {
    const [e] = await sql`select id, codigo, nombre from sarfact.empresas where codigo = ${codigo}`;
    if (!e) return a.err('DATOS', 'No existe la empresa ' + codigo + '.');
    const us = await sql`select u.usuario, u.nombre, u.rol, u.terminal, u.activo, u.ultimo_acceso_el, u.bloqueado_hasta,
                                exists (select 1 from sarfact.solicitudes_clave sc where sc.usuario_id = u.id and sc.estado = 'pendiente') as solicito
                           from sarfact.usuarios u where u.empresa_id = ${e.id} order by u.terminal`;
    return {
      ok: true,
      usuarios: us.map((u: P) => ({
        usuario: u.usuario, nombre: u.nombre, rol: u.rol, terminal: a.n(u.terminal), activo: u.activo,
        ultimoAcceso: fecha(u.ultimo_acceso_el), bloqueado: !!(u.bloqueado_hasta && new Date(u.bloqueado_hasta).getTime() > Date.now()),
        solicito: !!u.solicito,
      })),
    };
  }

  if (accion === 'molinaGuardar') {
    const [e] = await sql`select id from sarfact.empresas where codigo = ${codigo}`;
    if (!e) return a.err('DATOS', 'No existe la empresa ' + codigo + '.');
    const estado = String(p.estado || '');
    if (!ESTADOS.includes(estado)) return a.err('DATOS', 'Estado de licencia no válido.');
    const vence = p.vence ? String(p.vence) : null;
    if (vence && !/^\d{4}-\d{2}-\d{2}$/.test(vence)) return a.err('DATOS', 'La fecha de vencimiento no es válida.');
    const nombre = String(p.nombre || '').trim().slice(0, 120);
    await sql`update sarfact.empresas set licencia_estado = ${estado}, licencia_vence = ${vence},
                licencia_plan = ${String(p.plan || '').slice(0, 80)}, contacto = ${String(p.contacto || '').slice(0, 80)},
                telefono = ${String(p.telefono || '').slice(0, 30)}, notas = ${String(p.notas || '').slice(0, 1000)},
                nombre = coalesce(nullif(${nombre}, ''), nombre)
              where id = ${e.id}`;
    await a.bitacora(sql, YO, a.n(e.id), 'MOLINA_LICENCIA', 'empresa', codigo, estado + (vence ? ' · vence ' + vence : ' · sin vencimiento'));
    return { ok: true };
  }

  if (accion === 'molinaAlta') {
    if (!/^[A-Z0-9-]{3,30}$/.test(codigo)) return a.err('DATOS', 'El código debe tener de 3 a 30 letras, números o guiones (ej.: FERRE-ROBLE).');
    const nombre = String(p.nombre || '').trim().slice(0, 120);
    if (!nombre) return a.err('DATOS', 'Escribe el nombre de la empresa.');
    const existe = await sql`select 1 from sarfact.empresas where codigo = ${codigo}`;
    if (existe.length) return a.err('DATOS', 'Ya existe una empresa con el código ' + codigo + '.');
    const estado = ESTADOS.includes(String(p.estado)) ? String(p.estado) : 'prueba';
    const vence = p.vence && /^\d{4}-\d{2}-\d{2}$/.test(String(p.vence)) ? String(p.vence) : null;
    const claves: P = {}; for (const r of ROLES) claves[r] = claveNueva();
    const [{ id }] = await sql`select sarfact.sf_alta_empresa(${codigo}, ${nombre}, ${claves.admin}, ${claves.auditor},
                                 ${claves.facturador2}, ${claves.facturador}, ${estado}, ${vence}::date, false, '{}'::jsonb) as id`;
    await sql`update sarfact.empresas set contacto = ${String(p.contacto || '').slice(0, 80)}, telefono = ${String(p.telefono || '').slice(0, 30)},
                licencia_plan = ${String(p.plan || '').slice(0, 80)} where id = ${id}`;
    return { ok: true, codigo, claves };
  }

  if (accion === 'molinaNuevaClave') {
    const usuario = String(p.usuario || '').trim().toLowerCase();
    const [u] = await sql`select u.id, u.empresa_id from sarfact.usuarios u join sarfact.empresas e on e.id = u.empresa_id
                           where e.codigo = ${codigo} and lower(u.usuario) = ${usuario}`;
    if (!u) return a.err('DATOS', 'No existe el usuario ' + usuario + ' en ' + codigo + '.');
    const clave = claveNueva();
    await sql`update sarfact.usuarios set hash = sarfact.sf_hash(${clave}), intentos = 0, bloqueado_hasta = null, debe_cambiar = true where id = ${u.id}`;
    await sql`update sarfact.sesiones set activa = false where usuario_id = ${u.id}`;
    await sql`update sarfact.solicitudes_clave set estado = 'atendida', atendida_por = 'molina', atendida_el = now()
               where usuario_id = ${u.id} and estado = 'pendiente'`;
    await a.bitacora(sql, YO, a.n(u.empresa_id), 'MOLINA_NUEVA_CLAVE', 'usuario', usuario);
    return { ok: true, clave };
  }

  return a.err('ACCION', 'Acción no reconocida: ' + accion);
}
