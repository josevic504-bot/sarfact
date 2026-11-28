-- SarFact-VM · Recuperación de contraseña por solicitud al administrador
-- El usuario pide restablecer su clave desde la pantalla de entrada; el administrador
-- de su empresa (o Molina desde el Panel) genera una clave temporal que se cambia al entrar.

create table if not exists public.solicitudes_clave (
  id           bigserial primary key,
  empresa_id   bigint not null references public.empresas(id) on delete cascade,
  usuario_id   bigint not null references public.usuarios(id) on delete cascade,
  creado_el    timestamptz not null default now(),
  estado       text not null default 'pendiente' check (estado in ('pendiente', 'atendida', 'descartada')),
  atendida_por text,
  atendida_el  timestamptz
);
create index if not exists solicitudes_clave_empresa_estado on public.solicitudes_clave (empresa_id, estado);

alter table public.usuarios add column if not exists debe_cambiar boolean not null default false;

alter table public.solicitudes_clave enable row level security;
revoke all on public.solicitudes_clave from anon, authenticated;
revoke all on sequence public.solicitudes_clave_id_seq from anon, authenticated;
