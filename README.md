# SarFact-VM

Facturación, inventario y arqueo de caja para Honduras, multiempresa.
**Molina Soluciones Digitales** · molinasoluciones.com

## Estructura
- `index.html`, `manifest.webmanifest`, `assets/` — la aplicación (GitHub Pages).
- `assets/sf-config.js` — URL del servidor (pública; no contiene claves).
- `supabase/migrations/` — base de datos (proyecto Supabase `sarfact-vm`).
- `supabase/functions/api/` — servidor (Edge Function `api`).

## Seguridad
- Todas las tablas tienen RLS activo sin políticas: la clave pública no puede leer nada.
- Solo el servidor accede a los datos y filtra todo por empresa.
- Contraseñas guardadas con bcrypt. Ninguna clave va en este repositorio.

## Alta de una empresa (Molina)
En el editor SQL de Supabase:
```sql
select public.sf_alta_empresa('CODIGO-EMPRESA', 'Nombre comercial',
  'claveAdmin', 'claveAuditor', 'claveFacturador2', 'claveFacturador',
  'prueba', current_date + 15);
```
Licencia: `update empresas set licencia_estado = 'activa', licencia_vence = '2027-12-31' where codigo = 'CODIGO-EMPRESA';`
