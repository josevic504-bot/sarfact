-- SarFact-VM dentro del proyecto de Negocio VM: todo en el esquema «sarfact», sin tocar «public».

create schema sarfact;
revoke all on schema sarfact from public, anon, authenticated;

-- ===== 0001_base.sql
-- ============================================================================
-- SarFact-VM · Base de datos multiempresa
-- Todo vive en tablas con empresa_id. RLS activo SIN políticas: la clave pública
-- (anon) no ve nada; solo el servidor (Edge Function con service_role) accede.
-- ============================================================================

create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------- Empresas
create table sarfact.empresas (
  id                     bigserial primary key,
  codigo                 text not null unique check (codigo = upper(codigo) and codigo ~ '^[A-Z0-9-]{3,30}$'),
  nombre                 text not null,
  datos                  jsonb not null default '{}'::jsonb,   -- nombre, rtn, cai, rangos, dirección… (lo que edita el admin)
  correlativo_prefijo    text not null default '001-001-01-',
  correlativo_siguiente  bigint not null default 1 check (correlativo_siguiente >= 1),
  correlativo_hasta      bigint not null default 0,            -- 0 = sin límite configurado
  rev                    bigint not null default 0,            -- revisión para sincronización incremental
  licencia_estado        text not null default 'prueba' check (licencia_estado in ('prueba','activa','suspendida')),
  licencia_vence         date,
  licencia_plan          text,
  contacto               text,
  telefono               text,
  notas                  text,
  es_demo                boolean not null default false,
  creado_el              timestamptz not null default now()
);

-- ---------------------------------------------------------------- Usuarios
create table sarfact.usuarios (
  id               bigserial primary key,
  empresa_id       bigint not null references sarfact.empresas(id) on delete cascade,
  usuario          text not null,
  nombre           text not null,
  rol              text not null check (rol in ('administrador','auditor','facturador2','facturador')),
  terminal         int  not null default 1 check (terminal between 1 and 999),
  hash             text not null,                 -- bcrypt (pgcrypto)
  pin              text not null default '',
  activo           boolean not null default true,
  creado_el        timestamptz not null default now(),
  ultimo_acceso_el timestamptz,
  intentos         int not null default 0,
  bloqueado_hasta  timestamptz
);
create unique index usuarios_empresa_usuario on sarfact.usuarios (empresa_id, lower(usuario));

-- ---------------------------------------------------------------- Sesiones
create table sarfact.sesiones (
  token       text primary key,
  empresa_id  bigint not null references sarfact.empresas(id) on delete cascade,
  usuario_id  bigint not null references sarfact.usuarios(id) on delete cascade,
  creado_el   timestamptz not null default now(),
  expira_el   timestamptz not null,
  agente      text,
  activa      boolean not null default true
);
create index sesiones_expira on sarfact.sesiones (expira_el);

-- ------------------------------------------------- Documentos sincronizables
-- Una fila por documento (producto, cliente, factura, compra, CxC, arqueo).
create table sarfact.documentos (
  empresa_id  bigint not null references sarfact.empresas(id) on delete cascade,
  col         text   not null check (col in ('productos','clientes','facturas','compras','cuentasPorCobrar','historialArqueos')),
  id          bigint not null,
  doc         jsonb  not null,
  rev         bigint not null,
  updated_at  timestamptz not null default now(),
  updated_by  text,
  deleted     boolean not null default false,
  primary key (empresa_id, col, id)
);
create index documentos_rev on sarfact.documentos (empresa_id, rev);

-- ---------------------------------------------------- Correlativos fiscales
create table sarfact.correlativos (
  empresa_id    bigint not null references sarfact.empresas(id) on delete cascade,
  numero        bigint not null,
  correlativo   text   not null,
  estado        text   not null check (estado in ('reservado','usado','liberado')),
  usuario       text,
  terminal      int,
  reservado_el  timestamptz,
  usado_el      timestamptz,
  factura_id    bigint,
  primary key (empresa_id, numero)
);

-- ------------------------------------------------- Turno abierto por usuario
create table sarfact.turnos (
  empresa_id      bigint not null references sarfact.empresas(id) on delete cascade,
  usuario         text not null,
  estado          text not null,
  actualizado_el  timestamptz not null default now(),
  datos           jsonb not null,
  primary key (empresa_id, usuario)
);

-- ---------------------------------------------------------------- Bitácora
-- Solo anexado: no se edita ni se borra (salvo al eliminar la empresa completa).
create table sarfact.bitacora (
  id          bigserial primary key,
  empresa_id  bigint references sarfact.empresas(id) on delete cascade,
  fecha       timestamptz not null default now(),
  usuario     text,
  rol         text,
  terminal    text,
  accion      text not null,
  entidad     text,
  entidad_id  text,
  detalle     text
);
create index bitacora_empresa_fecha on sarfact.bitacora (empresa_id, fecha desc);

create or replace function sarfact.sf_bitacora_inmutable() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    raise exception 'La bitácora no se puede modificar';
  end if;
  if coalesce(current_setting('sarfact.borrar_empresa', true), '') <> 'si' then
    raise exception 'La bitácora no se puede borrar';
  end if;
  return old;
end $$;
create trigger bitacora_inmutable before update or delete on sarfact.bitacora
  for each row execute function sarfact.sf_bitacora_inmutable();

-- ------------------------------------------------------------- Seguridad
alter table sarfact.empresas     enable row level security;
alter table sarfact.usuarios     enable row level security;
alter table sarfact.sesiones     enable row level security;
alter table sarfact.documentos   enable row level security;
alter table sarfact.correlativos enable row level security;
alter table sarfact.turnos       enable row level security;
alter table sarfact.bitacora     enable row level security;

revoke all on all tables    in schema sarfact from anon, authenticated;
revoke all on all sequences in schema sarfact from anon, authenticated;

-- ===== 0002_funciones.sql
-- ============================================================================
-- SarFact-VM · Funciones de administración (solo las usa el servidor / Molina)
-- ============================================================================

-- Las funciones nuevas no quedan ejecutables por la clave pública
alter default privileges in schema sarfact revoke execute on functions from public, anon, authenticated;

create or replace function sarfact.sf_hash(p_pass text) returns text
language sql volatile set search_path = '' as $$
  select extensions.crypt(p_pass, extensions.gen_salt('bf', 10));
$$;

create or replace function sarfact.sf_clave_ok(p_pass text, p_hash text) returns boolean
language sql stable set search_path = '' as $$
  select p_hash is not null and extensions.crypt(p_pass, p_hash) = p_hash;
$$;

-- Da de alta una empresa con sus 4 usuarios iniciales (uno por rol).
create or replace function sarfact.sf_alta_empresa(
  p_codigo text, p_nombre text,
  p_pass_admin text, p_pass_auditor text, p_pass_facturador2 text, p_pass_facturador text,
  p_estado text default 'prueba', p_vence date default (current_date + 15),
  p_demo boolean default false, p_datos jsonb default '{}'::jsonb
) returns bigint
language plpgsql set search_path = '' as $$
declare v_id bigint;
begin
  if length(coalesce(p_pass_admin,'')) < 8 or length(coalesce(p_pass_auditor,'')) < 8
     or length(coalesce(p_pass_facturador2,'')) < 8 or length(coalesce(p_pass_facturador,'')) < 8 then
    raise exception 'Las contraseñas iniciales deben tener al menos 8 caracteres';
  end if;

  insert into sarfact.empresas (codigo, nombre, datos, licencia_estado, licencia_vence, es_demo)
  values (upper(trim(p_codigo)), p_nombre,
          jsonb_build_object('nombre', p_nombre) || coalesce(p_datos, '{}'::jsonb),
          p_estado, p_vence, p_demo)
  returning id into v_id;

  insert into sarfact.usuarios (empresa_id, usuario, nombre, rol, terminal, hash, pin) values
    (v_id, 'admin',       'Administrador',      'administrador', 1, sarfact.sf_hash(p_pass_admin),       ''),
    (v_id, 'auditor',     'Auditoría Interna',  'auditor',       9, sarfact.sf_hash(p_pass_auditor),     ''),
    (v_id, 'facturador2', 'Supervisor de Caja', 'facturador2',   2, sarfact.sf_hash(p_pass_facturador2), ''),
    (v_id, 'facturador',  'Cajero 1',           'facturador',    3, sarfact.sf_hash(p_pass_facturador),  '');

  insert into sarfact.bitacora (empresa_id, usuario, rol, accion, entidad, detalle)
  values (v_id, 'molina', 'sistema', 'ALTA_EMPRESA', 'empresa', p_nombre);
  return v_id;
end $$;

-- Borra una empresa con todo su historial (uso exclusivo de Molina Soluciones).
create or replace function sarfact.sf_borrar_empresa(p_codigo text) returns void
language plpgsql set search_path = '' as $$
begin
  perform set_config('sarfact.borrar_empresa', 'si', true);
  delete from sarfact.empresas where codigo = upper(trim(p_codigo));
end $$;

revoke execute on function sarfact.sf_hash(text), sarfact.sf_clave_ok(text, text),
  sarfact.sf_alta_empresa(text, text, text, text, text, text, text, date, boolean, jsonb),
  sarfact.sf_borrar_empresa(text), sarfact.sf_bitacora_inmutable()
  from public, anon, authenticated;

-- ===== 0003_panel_molina.sql
-- ============================================================================
-- SarFact-VM · Acceso del Panel Molina (súper administrador)
-- Una sola fila: la clave (bcrypt) y, mientras no se active, el código de activación.
-- ============================================================================
create table sarfact.molina_acceso (
  id               int primary key default 1 check (id = 1),
  hash             text,                 -- clave del Panel (bcrypt)
  activacion_hash  text,                 -- código de un solo uso para fijar la clave
  intentos         int not null default 0,
  bloqueado_hasta  timestamptz,
  actualizado_el   timestamptz not null default now()
);
insert into sarfact.molina_acceso (id) values (1);

create table sarfact.molina_sesiones (
  token      text primary key,
  creado_el  timestamptz not null default now(),
  expira_el  timestamptz not null,
  agente     text
);

alter table sarfact.molina_acceso   enable row level security;
alter table sarfact.molina_sesiones enable row level security;
revoke all on sarfact.molina_acceso, sarfact.molina_sesiones from anon, authenticated;

-- ===== 0004_recibos.sql
-- SarFact-VM · Serie propia para recibos internos (modo «sin SAR»)
alter table sarfact.empresas add column if not exists recibo_siguiente bigint not null default 1 check (recibo_siguiente >= 1);

-- ===== 0005_solicitudes_clave.sql
-- SarFact-VM · Recuperación de contraseña por solicitud al administrador
-- El usuario pide restablecer su clave desde la pantalla de entrada; el administrador
-- de su empresa (o Molina desde el Panel) genera una clave temporal que se cambia al entrar.

create table if not exists sarfact.solicitudes_clave (
  id           bigserial primary key,
  empresa_id   bigint not null references sarfact.empresas(id) on delete cascade,
  usuario_id   bigint not null references sarfact.usuarios(id) on delete cascade,
  creado_el    timestamptz not null default now(),
  estado       text not null default 'pendiente' check (estado in ('pendiente', 'atendida', 'descartada')),
  atendida_por text,
  atendida_el  timestamptz
);
create index if not exists solicitudes_clave_empresa_estado on sarfact.solicitudes_clave (empresa_id, estado);

alter table sarfact.usuarios add column if not exists debe_cambiar boolean not null default false;

alter table sarfact.solicitudes_clave enable row level security;
revoke all on sarfact.solicitudes_clave from anon, authenticated;
revoke all on sequence sarfact.solicitudes_clave_id_seq from anon, authenticated;

-- ===== 0006_cotizaciones.sql
alter table sarfact.documentos drop constraint if exists documentos_col_check;
alter table sarfact.documentos add constraint documentos_col_check
  check (col in ('productos','clientes','facturas','compras','cuentasPorCobrar','historialArqueos','cotizaciones'));

-- ===== 0007_ajustes_inventario.sql
alter table sarfact.documentos drop constraint if exists documentos_col_check;
alter table sarfact.documentos add constraint documentos_col_check
  check (col in ('productos','clientes','facturas','compras','cuentasPorCobrar','historialArqueos','cotizaciones','ajustesInventario'));

-- ===== 0008_notas_credito.sql
alter table sarfact.documentos drop constraint if exists documentos_col_check;
alter table sarfact.documentos add constraint documentos_col_check
  check (col in ('productos','clientes','facturas','compras','cuentasPorCobrar','historialArqueos','cotizaciones','ajustesInventario','notasCredito'));

-- ===== 0009_contratos.sql
alter table sarfact.documentos drop constraint if exists documentos_col_check;
alter table sarfact.documentos add constraint documentos_col_check
  check (col in ('productos','clientes','facturas','compras','cuentasPorCobrar','historialArqueos','cotizaciones','ajustesInventario','notasCredito','contratos'));

-- ===== 0010_ordenes_compra.sql
-- Proveedores y órdenes de compra
alter table sarfact.documentos drop constraint if exists documentos_col_check;
alter table sarfact.documentos add constraint documentos_col_check
  check (col in ('productos','clientes','facturas','compras','cuentasPorCobrar','historialArqueos','cotizaciones','ajustesInventario',
                 'notasCredito','contratos','proveedores','ordenesCompra','retenciones'));

-- ===== 0011_pagos_proveedor.sql
-- Pagos a proveedores (cuentas por pagar)
alter table sarfact.documentos drop constraint if exists documentos_col_check;
alter table sarfact.documentos add constraint documentos_col_check
  check (col in ('productos','clientes','facturas','compras','cuentasPorCobrar','historialArqueos','cotizaciones','ajustesInventario',
                 'notasCredito','contratos','proveedores','ordenesCompra','retenciones','pagosProveedor'));

-- ===== 0012_apartados.sql
-- Apartados (reservas con prima y abonos)
alter table sarfact.documentos drop constraint if exists documentos_col_check;
alter table sarfact.documentos add constraint documentos_col_check
  check (col in ('productos','clientes','facturas','compras','cuentasPorCobrar','historialArqueos','cotizaciones','ajustesInventario',
                 'notasCredito','contratos','proveedores','ordenesCompra','retenciones','pagosProveedor','apartados'));

-- ===== 0013_bancos.sql
alter table sarfact.documentos drop constraint documentos_col_check;
alter table sarfact.documentos add constraint documentos_col_check check (col = any (array[
  'productos','clientes','facturas','compras','cuentasPorCobrar','historialArqueos','cotizaciones','ajustesInventario',
  'notasCredito','contratos','proveedores','ordenesCompra','retenciones','pagosProveedor','apartados',
  'cuentasBanco','movBancos','conciliaciones']));

-- ===== 0014_catalogo_cuentas.sql
alter table sarfact.documentos drop constraint documentos_col_check;
alter table sarfact.documentos add constraint documentos_col_check check (col = any (array[
  'productos','clientes','facturas','compras','cuentasPorCobrar','historialArqueos','cotizaciones','ajustesInventario',
  'notasCredito','contratos','proveedores','ordenesCompra','retenciones','pagosProveedor','apartados',
  'cuentasBanco','movBancos','conciliaciones','cuentasContables']));

-- ===== 0015_partidas.sql
-- Contabilidad: partidas (libro diario)
alter table sarfact.documentos drop constraint documentos_col_check;
alter table sarfact.documentos add constraint documentos_col_check check (col = any (array[
  'productos','clientes','facturas','compras','cuentasPorCobrar','historialArqueos','cotizaciones','ajustesInventario',
  'notasCredito','contratos','proveedores','ordenesCompra','retenciones','pagosProveedor','apartados',
  'cuentasBanco','movBancos','conciliaciones','cuentasContables','partidas']));

-- ===== 0016_registro_prueba.sql
-- Registro de empresas de prueba desde la página de entrada (autoservicio)
create table if not exists sarfact.registros_prueba (
  id          bigserial primary key,
  creado_el   timestamptz not null default now(),
  ip_hash     text not null,
  whatsapp    text not null,
  correo      text,
  empresa_id  bigint references sarfact.empresas(id) on delete set null,
  codigo      text
);
create index if not exists registros_prueba_ip on sarfact.registros_prueba (ip_hash, creado_el);
create index if not exists registros_prueba_wa on sarfact.registros_prueba (whatsapp);
alter table sarfact.registros_prueba enable row level security;
revoke all on sarfact.registros_prueba from anon, authenticated;
revoke all on sequence sarfact.registros_prueba_id_seq from anon, authenticated;

-- ===== 0017_guias_remision.sql
-- Guías de remisión: nueva colección de documentos (número de su propio rango autorizado, asignado por la Edge Function)
alter table sarfact.documentos drop constraint documentos_col_check;
alter table sarfact.documentos add constraint documentos_col_check check (col = any (array[
  'productos','clientes','facturas','compras','cuentasPorCobrar','historialArqueos','cotizaciones','ajustesInventario',
  'notasCredito','contratos','proveedores','ordenesCompra','retenciones','pagosProveedor','apartados',
  'cuentasBanco','movBancos','conciliaciones','cuentasContables','partidas','guiasRemision']));

-- ===== 0018_limite_credito_gastos.sql
-- Límite de crédito por cliente y gastos / caja chica
-- 1) Nueva colección «gastos» (número GA-000001 asignado por la Edge Function)
alter table sarfact.documentos drop constraint documentos_col_check;
alter table sarfact.documentos add constraint documentos_col_check check (col = any (array[
  'productos','clientes','facturas','compras','cuentasPorCobrar','historialArqueos','cotizaciones','ajustesInventario',
  'notasCredito','contratos','proveedores','ordenesCompra','retenciones','pagosProveedor','apartados',
  'cuentasBanco','movBancos','conciliaciones','cuentasContables','partidas','guiasRemision','gastos']));

-- 2) Cupos de crédito confirmados por el servidor: cada uno sirve para una sola factura.
--    autorizado_por queda vacío si la venta cabe en el límite; si lo pasa, dice qué administrador la autorizó.
create table if not exists sarfact.autorizaciones_credito (
  uid             text primary key,
  empresa_id      bigint not null references sarfact.empresas(id) on delete cascade,
  cliente_id      bigint not null,
  monto           numeric(14,2) not null check (monto > 0),
  usuario         text not null,
  autorizado_por  text not null default '',
  creado_el       timestamptz not null default now(),
  usada_el        timestamptz,
  factura_id      bigint
);
create index if not exists autorizaciones_credito_cliente on sarfact.autorizaciones_credito (empresa_id, cliente_id, creado_el desc);
alter table sarfact.autorizaciones_credito enable row level security;
revoke all on sarfact.autorizaciones_credito from anon, authenticated;

-- 3) Fotos y PDF de recibos, aparte de los documentos para que el programa no los cargue al entrar
create table if not exists sarfact.adjuntos (
  uid         text primary key,
  empresa_id  bigint not null references sarfact.empresas(id) on delete cascade,
  mime        text not null check (mime in ('image/jpeg','image/png','image/webp','application/pdf')),
  nombre      text not null default '',
  datos       text not null,           -- base64
  usuario     text not null,
  creado_el   timestamptz not null default now()
);
create index if not exists adjuntos_empresa on sarfact.adjuntos (empresa_id);
alter table sarfact.adjuntos enable row level security;
revoke all on sarfact.adjuntos from anon, authenticated;


