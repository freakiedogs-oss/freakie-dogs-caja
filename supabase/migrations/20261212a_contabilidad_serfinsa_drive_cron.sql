-- 20261212a — Importación automática de DTEs Serfinsa desde Drive (día 4)
-- Por qué: Jose no quiere botón de subida. Los ZIP de Serfinsa se dejan en la carpeta de Drive
-- «Serfinsa DTEs Masivo» y el ERP los importa solo: el día 4 (pasada previa, solo importar) y otra vez
-- en el envío del día 5, antes de generar los anexos para Angel (idempotente: lo repetido se salta).
-- La lectura de Drive la hace el Apps Script del mailer del contador (acciones serfinsa_*), desde la
-- Edge Function anexos-contador-mensual con { solo_importar: true }.

create or replace function public.contabilidad_serfinsa_drive_cron()
returns bigint language plpgsql security definer
set search_path to 'public', 'pg_temp'
as $$
declare v_secret text; v_req bigint;
begin
  if not coalesce((select activo from public.contabilidad_config where id = 1), false) then return null; end if;
  select valor into v_secret from public.app_secretos where clave = 'contab_anexos_secret';
  if v_secret is null then raise exception 'Falta el secreto contab_anexos_secret'; end if;
  select net.http_post(
    url     := 'https://btboxlwfqcbrdfrlnwln.supabase.co/functions/v1/anexos-contador-mensual',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-contab-secret', v_secret),
    body    := jsonb_build_object('solo_importar', true, 'origen', 'cron'),
    timeout_milliseconds := 300000) into v_req;
  return v_req;
end $$;
revoke all on function public.contabilidad_serfinsa_drive_cron() from public, anon, authenticated;

-- Día 4, 14:07 UTC (08:07 SV): un día antes del envío del día 5.
select cron.unschedule('contabilidad-serfinsa-drive')
 where exists (select 1 from cron.job where jobname = 'contabilidad-serfinsa-drive');
select cron.schedule('contabilidad-serfinsa-drive', '7 14 4 * *', $$select public.contabilidad_serfinsa_drive_cron()$$);
