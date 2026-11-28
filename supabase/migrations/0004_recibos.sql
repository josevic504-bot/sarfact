-- SarFact-VM · Serie propia para recibos internos (modo «sin SAR»)
alter table public.empresas add column if not exists recibo_siguiente bigint not null default 1 check (recibo_siguiente >= 1);
