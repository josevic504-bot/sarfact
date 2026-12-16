-- Guías de remisión: nueva colección de documentos (número de su propio rango autorizado, asignado por la Edge Function)
alter table public.documentos drop constraint documentos_col_check;
alter table public.documentos add constraint documentos_col_check check (col = any (array[
  'productos','clientes','facturas','compras','cuentasPorCobrar','historialArqueos','cotizaciones','ajustesInventario',
  'notasCredito','contratos','proveedores','ordenesCompra','retenciones','pagosProveedor','apartados',
  'cuentasBanco','movBancos','conciliaciones','cuentasContables','partidas','guiasRemision']));
