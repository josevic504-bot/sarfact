-- Apartados (reservas con prima y abonos)
alter table public.documentos drop constraint if exists documentos_col_check;
alter table public.documentos add constraint documentos_col_check
  check (col in ('productos','clientes','facturas','compras','cuentasPorCobrar','historialArqueos','cotizaciones','ajustesInventario',
                 'notasCredito','contratos','proveedores','ordenesCompra','retenciones','pagosProveedor','apartados'));
