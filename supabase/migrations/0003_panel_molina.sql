-- ============================================================================
-- SarFact-VM · Acceso del Panel Molina (súper administrador)
-- Una sola fila: la clave (bcrypt) y, mientras no se active, el código de activación.
-- ============================================================================
create table public.molina_acceso (
  id               int primary key default 1 check (id = 1),
  hash             text,                 -- clave del Panel (bcrypt)
  activacion_hash  text,                 -- código de un solo uso para fijar la clave
  intentos         int not null default 0,
  bloqueado_hasta  timestamptz,
  actualizado_el   timestamptz not null default now()
);
insert into public.molina_acceso (id) values (1);

create table public.molina_sesiones (
  token      text primary key,
  creado_el  timestamptz not null default now(),
  expira_el  timestamptz not null,
  agente     text
);

alter table public.molina_acceso   enable row level security;
alter table public.molina_sesiones enable row level security;
revoke all on public.molina_acceso, public.molina_sesiones from anon, authenticated;
