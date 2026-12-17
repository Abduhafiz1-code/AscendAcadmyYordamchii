-- 3c bosqich: xabar shablonlari, outbox, rejalashtiruvchi, janjal aniqlash.
-- Faqat qo'shuvchi (additive). Eski jadvallar/ustunlar/migratsiyalar tahrirlanmagan.
-- Ishlatish: foydalanuvchi lokal bazada `supabase db reset` qilgach qo'llanadi.

-- ---------------------------------------------------------------------------
-- 1) outbox: yuborish navbati maydonlari.
--    status: pending | sending | sent | failed.
--    dedupe_key: bir xil xabar ikki marta navbatga qo'yilmasin.
--    locked_at: "sending" qotib qolsa, 5 daqiqadan keyin qayta olinadi.
--    parse_mode / reply_to_message_id / reply_markup / disable_notification:
--    Telegram yuborish parametrlari saqlanadi (forum mavzusi thread_id allaqachon bor).
-- ---------------------------------------------------------------------------
alter table public.outbox drop constraint if exists outbox_status_check;
alter table public.outbox
  add constraint outbox_status_check
  check (status in ('pending', 'sending', 'sent', 'failed'));

alter table public.outbox add column if not exists dedupe_key text;
alter table public.outbox add column if not exists next_attempt_at timestamptz;
alter table public.outbox add column if not exists locked_at timestamptz;
alter table public.outbox add column if not exists claimed_by text;
alter table public.outbox add column if not exists parse_mode text;
alter table public.outbox add column if not exists reply_to_message_id bigint;
alter table public.outbox add column if not exists reply_markup jsonb;
alter table public.outbox add column if not exists disable_notification boolean not null default false;

create unique index if not exists outbox_dedupe_uidx
  on public.outbox (dedupe_key) where dedupe_key is not null;
create index if not exists outbox_claim_idx
  on public.outbox (status, scheduled_at, next_attempt_at, id);

-- ---------------------------------------------------------------------------
-- 2) moderation_events: janjal aniqlash maydonlari.
--    confidence: filtr/AI ishonchi (0..1).
--    excerpt: qisqa tozalangan parcha (maks 80 belgi), to'liq matn saqlanmaydi.
--    warning_sent_at / teacher_notified_at: cooldown va bir marta yuborish.
-- ---------------------------------------------------------------------------
alter table public.moderation_events add column if not exists confidence numeric(4, 3);
alter table public.moderation_events add column if not exists excerpt text;
alter table public.moderation_events add column if not exists warning_sent_at timestamptz;
alter table public.moderation_events add column if not exists teacher_notified_at timestamptz;

alter table public.moderation_events drop constraint if exists moderation_events_excerpt_len;
alter table public.moderation_events
  add constraint moderation_events_excerpt_len
  check (excerpt is null or char_length(excerpt) <= 80);

-- ---------------------------------------------------------------------------
-- 3) worker_leases: cron ikki marta ustma-ust ishlamasin (lease, advisory lock emas).
--    HTTP/PostgREST orqali sessiya qulfi so'rov tugashi bilan bo'shar edi.
--    Har worker atomik "UPDATE ... WHERE locked_until < now() RETURNING" oladi;
--    tugagach bo'shatadi; qulab tushsa locked_until o'zi tugaydi.
-- ---------------------------------------------------------------------------
create table if not exists public.worker_leases (
  name text primary key,
  locked_until timestamptz not null,
  locked_by text,
  updated_at timestamptz not null default now()
);

alter table public.worker_leases enable row level security;

-- ---------------------------------------------------------------------------
-- 4) moderation_ai_usage: guruh bo'yicha AI moderatsiya kunlik hisobi.
--    O'quvchining topshiriq limitidan mustaqil (bot_settings.moderation.ai_daily_per_group).
-- ---------------------------------------------------------------------------
create table if not exists public.moderation_ai_usage (
  group_id bigint not null references public.groups (id) on delete cascade,
  day date not null,
  count integer not null default 0 check (count >= 0),
  updated_at timestamptz not null default now(),
  primary key (group_id, day)
);

alter table public.moderation_ai_usage enable row level security;

revoke all on table public.moderation_ai_usage from anon, authenticated;
grant select on table public.moderation_ai_usage to authenticated;
grant select, insert, update, delete on table public.moderation_ai_usage to service_role;

drop policy if exists moderation_ai_usage_select_admin on public.moderation_ai_usage;
create policy moderation_ai_usage_select_admin on public.moderation_ai_usage
  for select to authenticated
  using (public.is_admin());

-- ---------------------------------------------------------------------------
-- 5) bot_settings: quiet hours, moderatsiya, outbox sozlamalari.
-- ---------------------------------------------------------------------------
insert into public.bot_settings (key, value) values
  ('quiet_hours',
   '{"enabled": true, "start": "22:00", "end": "07:00", "tz": "Asia/Tashkent"}'::jsonb),
  ('moderation',
   '{"enabled": true, "warning_enabled": true, "ai_check": true,
     "ai_daily_per_group": 50, "cooldown_minutes": 30,
     "excerpt_enabled": true, "excerpt_retention_days": 30,
     "flood_count": 5, "flood_window_seconds": 10,
     "words": ["ahmoq", "tentak", "jinni", "josus", "o''ldiraman", "seni o''ldiraman", "la''nat", "sharmanda"]}'::jsonb),
  ('outbox',
   '{"batch_per_tick": 10, "per_chat_per_min": 20, "global_per_sec": 25, "max_attempts": 5}'::jsonb)
on conflict (key) do nothing;

update public.bot_settings
set value = value || '{"words": ["ahmoq", "tentak", "jinni", "josus", "o''ldiraman", "seni o''ldiraman", "la''nat", "sharmanda"]}'::jsonb,
    updated_at = now()
where key = 'group_guard'
  and not (value ? 'words');

-- ---------------------------------------------------------------------------
-- 6) Worker lease: atomik olish / bo'shatish (faqat service_role, search_path = '').
-- ---------------------------------------------------------------------------
create or replace function public.worker_lease_acquire(
  p_name text,
  p_owner text,
  p_ttl_seconds integer default 240,
  p_now timestamptz default now()
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text;
  v_now timestamptz := coalesce(p_now, now());
begin
  if p_name is null or p_name = '' then
    return false;
  end if;
  insert into public.worker_leases (name, locked_until, locked_by, updated_at)
  values (
    p_name,
    v_now + make_interval(secs => greatest(5, coalesce(p_ttl_seconds, 240))),
    coalesce(p_owner, 'worker'),
    v_now
  )
  on conflict (name) do update
    set locked_until = excluded.locked_until,
        locked_by = excluded.locked_by,
        updated_at = excluded.updated_at
    where public.worker_leases.locked_until <= v_now
  returning name into v_name;
  return v_name is not null;
end;
$$;

revoke all on function public.worker_lease_acquire(text, text, integer, timestamptz) from public, anon, authenticated;
grant execute on function public.worker_lease_acquire(text, text, integer, timestamptz) to service_role;

create or replace function public.worker_lease_release(
  p_name text,
  p_owner text,
  p_now timestamptz default now()
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rows integer;
begin
  update public.worker_leases
  set locked_until = coalesce(p_now, now()),
      updated_at = coalesce(p_now, now())
  where name = p_name
    and locked_by = coalesce(p_owner, 'worker');
  get diagnostics v_rows = row_count;
  return v_rows > 0;
end;
$$;

revoke all on function public.worker_lease_release(text, text, timestamptz) from public, anon, authenticated;
grant execute on function public.worker_lease_release(text, text, timestamptz) to service_role;

-- ---------------------------------------------------------------------------
-- 7) outbox_claim: atomik olish (FOR UPDATE SKIP LOCKED).
--    - Qotib qolgan "sending" (5 daqiqadan oshgan) qayta "pending" bo'ladi.
--    - per-chat chegarasi: oxirgi 60 soniyada yuborilgan (sent_at) + hozir
--      sending bo'lganlar hisobga olinadi.
--    - global tezlik: oxirgi 1 soniyada yuborilganlar soni Chegaradan oshmasin.
--    - attempts shu yerda oshadi (claim = bir urinish).
-- ---------------------------------------------------------------------------
create or replace function public.outbox_claim(
  p_batch integer default 10,
  p_per_chat_per_min integer default 20,
  p_global_per_sec integer default 25,
  p_worker text default 'worker',
  p_now timestamptz default now()
)
returns setof public.outbox
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := coalesce(p_now, now());
  v_global integer;
  v_batch integer := greatest(1, least(coalesce(p_batch, 10), 200));
  v_per_chat integer := greatest(1, coalesce(p_per_chat_per_min, 20));
  v_global_cap integer := greatest(1, coalesce(p_global_per_sec, 25));
begin
  -- Qotib qolgan sending qatorlarini qaytarish.
  update public.outbox
  set status = 'pending', locked_at = null, claimed_by = null
  where status = 'sending'
    and (locked_at is null or locked_at < v_now - interval '5 minutes');

  -- Global tezlik: oxirgi 1 soniyada yuborilganlar.
  select count(*)::integer into v_global
  from public.outbox
  where status = 'sent'
    and sent_at > v_now - interval '1 second';

  if v_global >= v_global_cap then
    return;
  end if;

  return query
  with picked as (
    select o.id
    from public.outbox o
    where o.status = 'pending'
      and o.scheduled_at <= v_now
      and (o.next_attempt_at is null or o.next_attempt_at <= v_now)
      and (
        select count(*)
        from public.outbox c
        where c.chat_id = o.chat_id
          and (
            (c.status = 'sent' and c.sent_at > v_now - interval '60 seconds')
            or (c.status = 'sending' and c.locked_at > v_now - interval '5 minutes')
          )
      ) < v_per_chat
    order by o.scheduled_at asc, o.id asc
    limit least(v_batch, v_global_cap - v_global)
    for update skip locked
  )
  update public.outbox o
  set status = 'sending',
      locked_at = v_now,
      claimed_by = coalesce(p_worker, 'worker'),
      attempts = o.attempts + 1
  from picked
  where o.id = picked.id
  returning o.*;
end;
$$;

revoke all on function public.outbox_claim(integer, integer, integer, text, timestamptz) from public, anon, authenticated;
grant execute on function public.outbox_claim(integer, integer, integer, text, timestamptz) to service_role;

-- ---------------------------------------------------------------------------
-- 8) moderation_ai_consume: guruh bo'yicha AI moderatsiya kunlik chegarasi.
--    O'quvchi topshiriq limitidan (ai_daily_usage) mustaqil.
-- ---------------------------------------------------------------------------
create or replace function public.moderation_ai_consume(
  p_group_id bigint,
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
  if p_group_id is null or p_limit is null or p_limit <= 0 then
    return null;
  end if;
  v_day := (coalesce(p_now, now()) at time zone 'Asia/Tashkent')::date;
  insert into public.moderation_ai_usage (group_id, day, count, updated_at)
  values (p_group_id, v_day, 1, now())
  on conflict (group_id, day) do update
    set count = public.moderation_ai_usage.count + 1,
        updated_at = now()
    where public.moderation_ai_usage.count < p_limit
  returning count into v_count;
  if v_count is null then
    return null;
  end if;
  return v_day;
end;
$$;

revoke all on function public.moderation_ai_consume(bigint, integer, timestamptz) from public, anon, authenticated;
grant execute on function public.moderation_ai_consume(bigint, integer, timestamptz) to service_role;

-- ---------------------------------------------------------------------------
-- 9) Huquqlar: anon/authenticated yangi jadvallarga kira olmaydi;
--    worker_leases uchun policy yo'q (faqat service_role).
-- ---------------------------------------------------------------------------
revoke all on table public.worker_leases from anon, authenticated;
grant select, insert, update, delete on table public.worker_leases to service_role;

grant select, insert, update, delete on table
  public.outbox,
  public.moderation_events,
  public.message_templates,
  public.announcements,
  public.rating_snapshots,
  public.bot_settings,
  public.audit_log,
  public.groups,
  public.group_members,
  public.users,
  public.tasks,
  public.submissions,
  public.point_events,
  public.bot_chats,
  public.chat_members,
  public.topics
to service_role;

grant usage, select on sequence
  public.outbox_id_seq,
  public.moderation_events_id_seq,
  public.rating_snapshots_id_seq,
  public.announcements_id_seq,
  public.audit_log_id_seq
to service_role;

notify pgrst, 'reload schema';
