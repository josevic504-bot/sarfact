-- ============================================================================
-- SarFact-VM · Funciones de administración (solo las usa el servidor / Molina)
-- ============================================================================

-- Las funciones nuevas no quedan ejecutables por la clave pública
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;

create or replace function public.sf_hash(p_pass text) returns text
language sql volatile set search_path = '' as $$
  select extensions.crypt(p_pass, extensions.gen_salt('bf', 10));
$$;

create or replace function public.sf_clave_ok(p_pass text, p_hash text) returns boolean
language sql stable set search_path = '' as $$
  select p_hash is not null and extensions.crypt(p_pass, p_hash) = p_hash;
$$;

-- Da de alta una empresa con sus 4 usuarios iniciales (uno por rol).
create or replace function public.sf_alta_empresa(
  p_codigo text, p_nombre text,
  p_pass_admin text, p_pass_auditor text, p_pass_facturador2 text, p_pass_facturador text,
  p_estado text default 'prueba', p_vence date default (current_date + 15),
  p_demo boolean default false, p_datos jsonb default '{}'::jsonb
) returns bigint
language plpgsql set search_path = '' as $$
declare v_id bigint;
begin
  if length(coalesce(p_pass_admin,'')) < 8 or length(coalesce(p_pass_auditor,'')) < 8
     or length(coalesce(p_pass_facturador2,'')) < 8 or length(coalesce(p_pass_facturador,'')) < 8 then
    raise exception 'Las contraseñas iniciales deben tener al menos 8 caracteres';
  end if;

  insert into public.empresas (codigo, nombre, datos, licencia_estado, licencia_vence, es_demo)
  values (upper(trim(p_codigo)), p_nombre,
          jsonb_build_object('nombre', p_nombre) || coalesce(p_datos, '{}'::jsonb),
          p_estado, p_vence, p_demo)
  returning id into v_id;

  insert into public.usuarios (empresa_id, usuario, nombre, rol, terminal, hash, pin) values
    (v_id, 'admin',       'Administrador',      'administrador', 1, public.sf_hash(p_pass_admin),       ''),
    (v_id, 'auditor',     'Auditoría Interna',  'auditor',       9, public.sf_hash(p_pass_auditor),     ''),
    (v_id, 'facturador2', 'Supervisor de Caja', 'facturador2',   2, public.sf_hash(p_pass_facturador2), ''),
    (v_id, 'facturador',  'Cajero 1',           'facturador',    3, public.sf_hash(p_pass_facturador),  '');

  insert into public.bitacora (empresa_id, usuario, rol, accion, entidad, detalle)
  values (v_id, 'molina', 'sistema', 'ALTA_EMPRESA', 'empresa', p_nombre);
  return v_id;
end $$;

-- Borra una empresa con todo su historial (uso exclusivo de Molina Soluciones).
create or replace function public.sf_borrar_empresa(p_codigo text) returns void
language plpgsql set search_path = '' as $$
begin
  perform set_config('sarfact.borrar_empresa', 'si', true);
  delete from public.empresas where codigo = upper(trim(p_codigo));
end $$;

revoke execute on function public.sf_hash(text), public.sf_clave_ok(text, text),
  public.sf_alta_empresa(text, text, text, text, text, text, text, date, boolean, jsonb),
  public.sf_borrar_empresa(text), public.sf_bitacora_inmutable()
  from public, anon, authenticated;
