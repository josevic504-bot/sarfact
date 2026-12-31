# SarFact-VM

Facturación, inventario y arqueo de caja para Honduras, multiempresa.
**Molina Soluciones Digitales** · molinasoluciones.com

## Estructura
- `index.html`, `manifest.webmanifest`, `assets/` — la aplicación (GitHub Pages).
- `assets/sf-config.js` — URL del servidor (pública; no contiene claves).
- `supabase/negocio-vm/` — base de datos: esquema `sarfact` del proyecto Supabase `negocio-vm` (compartido con Negocio VM). Las migraciones nuevas van aquí.
- `supabase/migrations/` — historial de la base anterior (proyecto `sarfact-vm`, esquema `public`).
- `supabase/functions/api/` — servidor (Edge Function `sarfact` del proyecto `negocio-vm`).
- `supabase/functions/puente/` — lo que queda en el proyecto anterior: pasa las peticiones al servidor nuevo.

## Seguridad
- Todas las tablas tienen RLS activo sin políticas: la clave pública no puede leer nada.
- Solo el servidor accede a los datos y filtra todo por empresa.
- Contraseñas guardadas con bcrypt. Ninguna clave va en este repositorio.

## Alta de una empresa (Molina)
En el editor SQL de Supabase:
```sql
select sarfact.sf_alta_empresa('CODIGO-EMPRESA', 'Nombre comercial',
  'claveAdmin', 'claveAuditor', 'claveFacturador2', 'claveFacturador',
  'prueba', current_date + 15);
```
Licencia: `update sarfact.empresas set licencia_estado = 'activa', licencia_vence = '2027-12-31' where codigo = 'CODIGO-EMPRESA';`
