-- Registro de empresas de prueba desde la página de entrada (autoservicio)
create table if not exists public.registros_prueba (
  id          bigserial primary key,
  creado_el   timestamptz not null default now(),
  ip_hash     text not null,
  whatsapp    text not null,
  correo      text,
  empresa_id  bigint references public.empresas(id) on delete set null,
  codigo      text
);
create index if not exists registros_prueba_ip on public.registros_prueba (ip_hash, creado_el);
create index if not exists registros_prueba_wa on public.registros_prueba (whatsapp);
alter table public.registros_prueba enable row level security;
revoke all on public.registros_prueba from anon, authenticated;
revoke all on sequence public.registros_prueba_id_seq from anon, authenticated;
