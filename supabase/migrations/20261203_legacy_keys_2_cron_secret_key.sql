-- Legacy-Keys-2 · 3 Dec 2026 · step 1: the rail-signal cron off the legacy anon key.
-- pg_net now sends the secret key named "cron" (Vault: refueler_secret_key_for_cron)
-- in the apikey header. New secret keys are not JWTs, so no Authorization: Bearer.
-- rail-signal-poll (verify_jwt = false) checks that header itself.
-- CREATE OR REPLACE keeps the existing grants (postgres, service_role; RIO-Jobs-1 revokes stand).
--
-- Rollback: re-run the previous body: read 'refueler_anon_key_for_cron' and send
-- headers 'Authorization', 'Bearer ' || anon_key (kept in Vault until step 8),
-- together with the previous rail-signal-poll (v10, verify_jwt = true).

create or replace function public.trigger_rail_signal_poll()
 returns void
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  cron_key text;
  request_id bigint;
begin
  select decrypted_secret into cron_key
  from vault.decrypted_secrets
  where name = 'refueler_secret_key_for_cron';

  if cron_key is null then
    raise log 'refueler.trigger_rail_signal_poll: cron secret key not found, skipping';
    return;
  end if;

  select net.http_post(
    url := 'https://tihgvdokeofnjxjkenmm.supabase.co/functions/v1/rail-signal-poll',
    headers := jsonb_build_object(
      'apikey', cron_key,
      'Content-Type', 'application/json'
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 15000
  ) into request_id;

  raise log 'refueler.trigger_rail_signal_poll: dispatched request_id=% at %', request_id, now();
end;
$function$;
