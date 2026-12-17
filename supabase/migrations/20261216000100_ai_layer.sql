-- 3b bosqich: AI qatlami (limit, telemetriya, holat, signal).
-- Faqat qo'shuvchi (additive). Eski jadvallar/ustunlar o'chirilmaydi.
-- Eski migratsiyalar tahrirlanmagan.

-- ---------------------------------------------------------------------------
-- 1) ai_checks: ishonch ustuni va 'fail' statusi.
-- ---------------------------------------------------------------------------
alter table public.ai_checks add column if not exists confidence numeric(4, 3);

alter table public.ai_checks drop constraint if exists ai_checks_status_check;
alter table public.ai_checks
  add constraint ai_checks_status_check
  check (status in ('ok', 'error', 'fail', 'fallback', 'pending'));

-- ---------------------------------------------------------------------------
-- 2) submissions: limit hisobi va umumiy AI urinishlari.
--    ai_limit_charged = shu topshiriq uchun kunlik limit olinganmi.
--    ai_limit_day     = limit qaysi kunga (Asia/Tashkent) hisoblangan.
--    ai_total_attempts = barcha haqiqiy AI urinishlari (provayder chaqiruvlari).
-- ---------------------------------------------------------------------------
alter table public.submissions add column if not exists ai_limit_charged boolean not null default false;
alter table public.submissions add column if not exists ai_limit_day date;
alter table public.submissions add column if not exists ai_total_attempts integer not null default 0;

-- ---------------------------------------------------------------------------
-- 3) bot_settings: AI sozlamalari (narx jadvali, provayder tartibi, limitlar).
--    ai.enabled    = kill switch (app_settings.ai_enabled bilan birga ishlaydi).
--    ai.providers  = provayder tartibi.
--    ai_pricing    = 1 mln token narxi (USD): provayder yoki "provayder:model".
-- ---------------------------------------------------------------------------
update public.bot_settings
set value = value ||
  '{"providers": ["gemini", "groq"], "max_attempts_per_submission": 5, "queue_batch_per_tick": 3}'::jsonb,
    updated_at = now()
where key = 'ai'
  and not (value ? 'providers');

insert into public.bot_settings (key, value) values
  ('ai_pricing', '{
     "gemini": {"in": 0.30, "out": 2.50},
     "groq": {"in": 0.15, "out": 0.75},
     "default": {"in": 0, "out": 0}
   }'::jsonb)
on conflict (key) do nothing;

-- ---------------------------------------------------------------------------
-- 4) Atomik kunlik limit: ai_daily_consume / ai_daily_refund.
--    Bitta so'rovda "insert ... on conflict do update ... where count < limit
--    returning count". Asia/Tashkent kuni bo'yicha.
--    Faqat service_role chaqira oladi; search_path bo'sh.
-- ---------------------------------------------------------------------------
create or replace function public.ai_daily_consume(
  p_user_id bigint,
  p_limit integer,
  p_now timestamptz default now()
)
returns date
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_day date;
  v_count integer;
begin
  if p_user_id is null or p_limit is null or p_limit <= 0 then
    return null;
  end if;
  v_day := (coalesce(p_now, now()) at time zone 'Asia/Tashkent')::date;
  insert into public.ai_daily_usage (user_id, day, count, updated_at)
  values (p_user_id, v_day, 1, now())
  on conflict (user_id, day) do update
    set count = public.ai_daily_usage.count + 1,
        updated_at = now()
    where public.ai_daily_usage.count < p_limit
  returning count into v_count;
  if v_count is null then
    return null;
  end if;
  return v_day;
end;
$$;

revoke all on function public.ai_daily_consume(bigint, integer, timestamptz) from public, anon, authenticated;
grant execute on function public.ai_daily_consume(bigint, integer, timestamptz) to service_role;

create or replace function public.ai_daily_refund(p_user_id bigint, p_day date default null)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_day date;
  v_count integer;
begin
  if p_user_id is null then
    return false;
  end if;
  v_day := coalesce(p_day, (now() at time zone 'Asia/Tashkent')::date);
  update public.ai_daily_usage
  set count = greatest(count - 1, 0),
      updated_at = now()
  where user_id = p_user_id
    and day = v_day
    and count > 0
  returning count into v_count;
  return v_count is not null;
end;
$$;

revoke all on function public.ai_daily_refund(bigint, date) from public, anon, authenticated;
grant execute on function public.ai_daily_refund(bigint, date) to service_role;

-- ---------------------------------------------------------------------------
-- 5) Atomik admin signali (compare-and-set): bir vaqtda ikki worker
--    yubormasin. Kamida p_min_interval oralig'i (standart 30 daqiqa).
--    Holat bot_settings da: key = 'ai_alert:' || p_key.
-- ---------------------------------------------------------------------------
create or replace function public.ai_alert_claim(
  p_key text,
  p_min_interval interval default interval '30 minutes'
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rows integer;
begin
  insert into public.bot_settings (key, value, updated_at)
  values ('ai_alert:' || coalesce(p_key, 'admin'), jsonb_build_object('last_sent_at', now()), now())
  on conflict (key) do update
    set value = jsonb_set(
          public.bot_settings.value,
          '{last_sent_at}',
          to_jsonb(now()),
          true
        ),
        updated_at = now()
    where coalesce(
            (public.bot_settings.value ->> 'last_sent_at')::timestamptz,
            '-infinity'::timestamptz
          ) <= now() - p_min_interval;
  get diagnostics v_rows = row_count;
  return v_rows > 0;
end;
$$;

revoke all on function public.ai_alert_claim(text, interval) from public, anon, authenticated;
grant execute on function public.ai_alert_claim(text, interval) to service_role;

-- ---------------------------------------------------------------------------
-- 6) Huquqlar: service_role telemetriya jadvallariga yozadi (RLS unga tegmaydi).
-- ---------------------------------------------------------------------------
grant select, insert, update, delete on public.ai_checks, public.ai_usage, public.error_logs
  to service_role;
grant select, insert, update, delete on public.ai_daily_usage to service_role;
grant usage, select on sequence public.ai_checks_id_seq, public.ai_usage_id_seq,
  public.error_logs_id_seq to service_role;

-- ---------------------------------------------------------------------------
-- 7) ai_status view: haqiqiy holat.
--    - app_settings.ai_enabled = false yoki bot_settings.ai.enabled = false
--      => kill switch o'chiq: "muammo bor".
--    - Oxirgi 20 tekshiruvda kamida 3 ta bo'lsa va xato (fail/error) ulushi
--      50%+ bo'lsa => "muammo bor".
--    Faqat 2 ustun; faqat admin/ustoz ko'radi.
-- ---------------------------------------------------------------------------
create or replace view public.ai_status
with (security_barrier = true) as
select
  case
    when not coalesce(
      (select s.ai_enabled from public.app_settings s where s.id = true),
      true
    ) then 'muammo bor'
    when not coalesce(
      (select (b.value ->> 'enabled')::boolean from public.bot_settings b where b.key = 'ai'),
      true
    ) then 'muammo bor'
    when coalesce((
      select count(*) >= 3
         and (count(*) filter (where c.status in ('fail', 'error')))::numeric / count(*) >= 0.5
      from (
        select x.status
        from public.ai_checks x
        order by x.created_at desc
        limit 20
      ) c
    ), false) then 'muammo bor'
    else 'ishlayapti'
  end::text as status,
  (select c.created_at from public.ai_checks c order by c.created_at desc limit 1) as last_checked_at
where exists (
  select 1 from public.profiles p where p.id = auth.uid() and p.role in ('admin', 'teacher')
);

notify pgrst, 'reload schema';
