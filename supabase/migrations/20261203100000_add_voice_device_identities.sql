-- Factory/staging voice device Ed25519 identity registry for short-lived HMAC voice token issuance.
-- Supplements `public.devices` / `get_robot_ingress_context` so robots enrolled on the assembly line
-- can authenticate to `voice-token` before end-user app binding.
create schema if not exists private;

create table if not exists private.voice_device_identities (
  device_id text primary key,
  public_key_pem text not null,
  enabled boolean not null default true,
  lifecycle text not null default 'enrolled',
  rpm integer,
  daily_token_limit integer,
  daily_audio_sec_limit integer,
  allow_realtime boolean,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create or replace function public.get_voice_device_identity(p_device_id text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row private.voice_device_identities;
begin
  if p_device_id is null or btrim(p_device_id) = '' then
    return jsonb_build_object('found', false);
  end if;

  select *
    into v_row
    from private.voice_device_identities
   where device_id = btrim(p_device_id);

  if not found then
    return jsonb_build_object('found', false);
  end if;

  return jsonb_build_object(
    'found', true,
    'device_id', v_row.device_id,
    'public_key_pem', v_row.public_key_pem,
    'enabled', v_row.enabled,
    'lifecycle', v_row.lifecycle,
    'rpm', v_row.rpm,
    'daily_token_limit', v_row.daily_token_limit,
    'daily_audio_sec_limit', v_row.daily_audio_sec_limit,
    'allow_realtime', v_row.allow_realtime
  );
end;
$$;

revoke all on table private.voice_device_identities from public, anon, authenticated;
grant select, insert, update, delete on table private.voice_device_identities to service_role;

revoke all on function public.get_voice_device_identity(text) from public, anon, authenticated, service_role;
grant execute on function public.get_voice_device_identity(text) to service_role;

notify pgrst, 'reload schema';
