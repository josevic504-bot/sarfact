-- Límite de crédito por cliente y gastos / caja chica
-- 1) Nueva colección «gastos» (número GA-000001 asignado por la Edge Function)
alter table public.documentos drop constraint documentos_col_check;
alter table public.documentos add constraint documentos_col_check check (col = any (array[
  'productos','clientes','facturas','compras','cuentasPorCobrar','historialArqueos','cotizaciones','ajustesInventario',
  'notasCredito','contratos','proveedores','ordenesCompra','retenciones','pagosProveedor','apartados',
  'cuentasBanco','movBancos','conciliaciones','cuentasContables','partidas','guiasRemision','gastos']));

-- 2) Cupos de crédito confirmados por el servidor: cada uno sirve para una sola factura.
--    autorizado_por queda vacío si la venta cabe en el límite; si lo pasa, dice qué administrador la autorizó.
create table if not exists public.autorizaciones_credito (
  uid             text primary key,
  empresa_id      bigint not null references public.empresas(id) on delete cascade,
  cliente_id      bigint not null,
  monto           numeric(14,2) not null check (monto > 0),
  usuario         text not null,
  autorizado_por  text not null default '',
  creado_el       timestamptz not null default now(),
  usada_el        timestamptz,
  factura_id      bigint
);
create index if not exists autorizaciones_credito_cliente on public.autorizaciones_credito (empresa_id, cliente_id, creado_el desc);
alter table public.autorizaciones_credito enable row level security;
revoke all on public.autorizaciones_credito from anon, authenticated;

-- 3) Fotos y PDF de recibos, aparte de los documentos para que el programa no los cargue al entrar
create table if not exists public.adjuntos (
  uid         text primary key,
  empresa_id  bigint not null references public.empresas(id) on delete cascade,
  mime        text not null check (mime in ('image/jpeg','image/png','image/webp','application/pdf')),
  nombre      text not null default '',
  datos       text not null,           -- base64
  usuario     text not null,
  creado_el   timestamptz not null default now()
);
create index if not exists adjuntos_empresa on public.adjuntos (empresa_id);
alter table public.adjuntos enable row level security;
revoke all on public.adjuntos from anon, authenticated;
