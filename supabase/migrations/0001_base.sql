-- ============================================================================
-- SarFact-VM · Base de datos multiempresa
-- Todo vive en tablas con empresa_id. RLS activo SIN políticas: la clave pública
-- (anon) no ve nada; solo el servidor (Edge Function con service_role) accede.
-- ============================================================================

create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------- Empresas
create table public.empresas (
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
create table public.usuarios (
  id               bigserial primary key,
  empresa_id       bigint not null references public.empresas(id) on delete cascade,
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
create unique index usuarios_empresa_usuario on public.usuarios (empresa_id, lower(usuario));

-- ---------------------------------------------------------------- Sesiones
create table public.sesiones (
  token       text primary key,
  empresa_id  bigint not null references public.empresas(id) on delete cascade,
  usuario_id  bigint not null references public.usuarios(id) on delete cascade,
  creado_el   timestamptz not null default now(),
  expira_el   timestamptz not null,
  agente      text,
  activa      boolean not null default true
);
create index sesiones_expira on public.sesiones (expira_el);

-- ------------------------------------------------- Documentos sincronizables
-- Una fila por documento (producto, cliente, factura, compra, CxC, arqueo).
create table public.documentos (
  empresa_id  bigint not null references public.empresas(id) on delete cascade,
  col         text   not null check (col in ('productos','clientes','facturas','compras','cuentasPorCobrar','historialArqueos')),
  id          bigint not null,
  doc         jsonb  not null,
  rev         bigint not null,
  updated_at  timestamptz not null default now(),
  updated_by  text,
  deleted     boolean not null default false,
  primary key (empresa_id, col, id)
);
create index documentos_rev on public.documentos (empresa_id, rev);

-- ---------------------------------------------------- Correlativos fiscales
create table public.correlativos (
  empresa_id    bigint not null references public.empresas(id) on delete cascade,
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
create table public.turnos (
  empresa_id      bigint not null references public.empresas(id) on delete cascade,
  usuario         text not null,
  estado          text not null,
  actualizado_el  timestamptz not null default now(),
  datos           jsonb not null,
  primary key (empresa_id, usuario)
);

-- ---------------------------------------------------------------- Bitácora
-- Solo anexado: no se edita ni se borra (salvo al eliminar la empresa completa).
create table public.bitacora (
  id          bigserial primary key,
  empresa_id  bigint references public.empresas(id) on delete cascade,
  fecha       timestamptz not null default now(),
  usuario     text,
  rol         text,
  terminal    text,
  accion      text not null,
  entidad     text,
  entidad_id  text,
  detalle     text
);
create index bitacora_empresa_fecha on public.bitacora (empresa_id, fecha desc);

create or replace function public.sf_bitacora_inmutable() returns trigger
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
create trigger bitacora_inmutable before update or delete on public.bitacora
  for each row execute function public.sf_bitacora_inmutable();

-- ------------------------------------------------------------- Seguridad
alter table public.empresas     enable row level security;
alter table public.usuarios     enable row level security;
alter table public.sesiones     enable row level security;
alter table public.documentos   enable row level security;
alter table public.correlativos enable row level security;
alter table public.turnos       enable row level security;
alter table public.bitacora     enable row level security;

revoke all on all tables    in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
