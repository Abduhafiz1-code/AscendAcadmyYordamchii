-- 2-bosqich: monitoring, xatolar, AI belgilari, moderatsiya, reyting nusxasi,
-- audit va outbox jadvallari. Faqat qo'shuvchi (additive).

-- ---------------------------------------------------------------------------
-- 1) AI tekshiruvlari va sarf (token, narx, kechikish).
-- ---------------------------------------------------------------------------
create table if not exists public.ai_checks (
  id bigserial primary key,
  submission_id bigint references public.submissions (id) on delete cascade,
  task_id bigint references public.tasks (id) on delete set null,
  user_id bigint references public.users (id) on delete set null,
  group_id bigint references public.groups (id) on delete set null,
  status text not null default 'ok' check (status in ('ok', 'error', 'fallback', 'pending')),
  score numeric(5, 2),
  errors jsonb not null default '[]'::jsonb,
  model text,
  provider text,
  latency_ms integer,
  tokens_in integer,
  tokens_out integer,
  cost_usd numeric(10, 6),
  created_at timestamptz not null default now()
);

create index if not exists ai_checks_created_idx on public.ai_checks (created_at desc);
create index if not exists ai_checks_submission_idx on public.ai_checks (submission_id);

create table if not exists public.ai_usage (
  id bigserial primary key,
  provider text,
  model text,
  purpose text,
  tokens_in integer not null default 0,
  tokens_out integer not null default 0,
  cost_usd numeric(10, 6) not null default 0,
  latency_ms integer,
  submission_id bigint references public.submissions (id) on delete set null,
  user_id bigint references public.users (id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists ai_usage_created_idx on public.ai_usage (created_at desc);

-- ---------------------------------------------------------------------------
-- 2) Xatolar jurnali (faqat admin) va ustozning "AI xato qildi" belgilari.
-- ---------------------------------------------------------------------------
create table if not exists public.error_logs (
  id bigserial primary key,
  source text not null,
  level text not null default 'error' check (level in ('error', 'warn', 'info')),
  message text not null,
  detail jsonb not null default '{}'::jsonb,
  task_id bigint references public.tasks (id) on delete set null,
  submission_id bigint references public.submissions (id) on delete set null,
  group_id bigint references public.groups (id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists error_logs_created_idx on public.error_logs (created_at desc);
create index if not exists error_logs_level_idx on public.error_logs (level);

create table if not exists public.ai_flags (
  id bigserial primary key,
  submission_id bigint not null references public.submissions (id) on delete cascade,
  ai_check_id bigint references public.ai_checks (id) on delete set null,
  teacher_id bigint references public.users (id) on delete set null,
  group_id bigint references public.groups (id) on delete set null,
  reason text,
  status text not null default 'open' check (status in ('open', 'resolved', 'dismissed')),
  resolved_by bigint references public.users (id) on delete set null,
  resolved_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists ai_flags_status_idx on public.ai_flags (status, created_at desc);

-- ---------------------------------------------------------------------------
-- 3) Guruh moderatsiyasi (janjal, spam va h.k.).
-- ---------------------------------------------------------------------------
create table if not exists public.moderation_events (
  id bigserial primary key,
  chat_id bigint,
  message_id bigint,
  user_id bigint references public.users (id) on delete set null,
  group_id bigint references public.groups (id) on delete set null,
  kind text not null default 'conflict'
    check (kind in ('conflict', 'spam', 'flood', 'off_topic', 'other')),
  severity text not null default 'low' check (severity in ('low', 'medium', 'high')),
  detail text,
  signals jsonb not null default '{}'::jsonb,
  status text not null default 'new'
    check (status in ('new', 'warned', 'muted', 'banned', 'dismissed')),
  created_by uuid,
  acted_by bigint references public.users (id) on delete set null,
  acted_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists moderation_events_created_idx on public.moderation_events (created_at desc);
create index if not exists moderation_events_group_idx on public.moderation_events (group_id, status);

-- ---------------------------------------------------------------------------
-- 4) Reyting davrlari, e'lonlar va o'zgarmas nusxa (snapshot).
-- ---------------------------------------------------------------------------
create table if not exists public.rating_periods (
  id bigserial primary key,
  title text not null,
  kind text not null default 'week' check (kind in ('week', 'month', 'custom')),
  starts_at timestamptz,
  ends_at timestamptz,
  group_id bigint references public.groups (id) on delete cascade,
  created_by uuid,
  created_at timestamptz not null default now()
);

create table if not exists public.announcements (
  id bigserial primary key,
  public_token text not null unique,
  title text not null,
  period_kind text not null default 'week' check (period_kind in ('week', 'month', 'custom', 'all')),
  period_start timestamptz,
  period_end timestamptz,
  group_id bigint references public.groups (id) on delete cascade,
  status text not null default 'draft'
    check (status in ('draft', 'scheduled', 'published', 'disabled')),
  publish_at timestamptz,
  published_at timestamptz,
  published_by uuid,
  announced_at timestamptz,
  expires_at timestamptz,
  views integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists announcements_status_idx on public.announcements (status, published_at desc);
create index if not exists announcements_group_idx on public.announcements (group_id);

create table if not exists public.rating_snapshots (
  id bigserial primary key,
  announcement_id bigint not null references public.announcements (id) on delete cascade,
  place integer not null,
  user_id bigint references public.users (id) on delete set null,
  display_name text not null,
  group_name text,
  points numeric(8, 2) not null default 0,
  tasks_done integer not null default 0,
  created_at timestamptz not null default now(),
  unique (announcement_id, place)
);

create index if not exists rating_snapshots_announcement_idx on public.rating_snapshots (announcement_id);

-- ---------------------------------------------------------------------------
-- 5) Bot sozlamalari, audit va outbox.
-- ---------------------------------------------------------------------------
create table if not exists public.bot_settings (
  key text primary key,
  value jsonb not null default '{}'::jsonb,
  updated_by uuid,
  updated_at timestamptz not null default now()
);

insert into public.bot_settings (key, value) values
  ('group_guard', '{"enabled": true, "warning_enabled": true, "ai_check": true, "mute_requires_approval": true}'::jsonb)
on conflict (key) do nothing;

create table if not exists public.audit_log (
  id bigserial primary key,
  actor_profile_id uuid,
  actor_user_id bigint,
  actor_role text,
  action text not null,
  entity text,
  entity_id text,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists audit_log_created_idx on public.audit_log (created_at desc);
create index if not exists audit_log_entity_idx on public.audit_log (entity, entity_id);

create table if not exists public.outbox (
  id bigserial primary key,
  chat_id bigint not null,
  thread_id bigint,
  kind text not null,
  payload jsonb not null default '{}'::jsonb,
  status text not null default 'pending' check (status in ('pending', 'sent', 'failed')),
  attempts integer not null default 0,
  scheduled_at timestamptz not null default now(),
  sent_at timestamptz,
  last_error text,
  created_at timestamptz not null default now()
);

create index if not exists outbox_queue_idx on public.outbox (status, scheduled_at);

-- ---------------------------------------------------------------------------
-- 6) Ustoz uchun AI holati ko'rinishi: faqat "ishlayapti / muammo bor" va vaqt.
--    Ichki ma'lumot (loglar, token, narx, xatolar) ko'rinmaydi.
-- ---------------------------------------------------------------------------
create or replace view public.ai_status
with (security_barrier = true) as
select
  case
    when not coalesce((select s.ai_enabled from public.app_settings s where s.id = true), true)
      then 'muammo bor'
    when coalesce(
      (select c.status = 'error' and c.created_at > now() - interval '30 minutes'
       from public.ai_checks c order by c.created_at desc limit 1),
      false
    ) then 'muammo bor'
    else 'ishlayapti'
  end::text as status,
  (select c.created_at from public.ai_checks c order by c.created_at desc limit 1) as last_checked_at
where exists (
  select 1 from public.profiles p where p.id = auth.uid() and p.role in ('admin', 'teacher')
);

-- ---------------------------------------------------------------------------
-- 7) Audit yozish funksiyasi: kim so'raganini auth.uid() dan oladi.
-- ---------------------------------------------------------------------------
create or replace function public.write_audit(
  p_action text,
  p_entity text default null,
  p_entity_id text default null,
  p_detail jsonb default '{}'::jsonb
)
returns void
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_profile public.profiles%rowtype;
begin
  select * into v_profile from public.profiles where id = auth.uid();
  if v_profile.id is null then
    return;
  end if;
  insert into public.audit_log (actor_profile_id, actor_user_id, actor_role, action, entity, entity_id, detail)
  values (
    v_profile.id,
    v_profile.user_id,
    v_profile.role,
    left(coalesce(p_action, 'unknown'), 120),
    left(p_entity, 80),
    left(p_entity_id, 120),
    coalesce(p_detail, '{}'::jsonb)
  );
end;
$$;

revoke all on function public.write_audit(text, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.write_audit(text, text, text, jsonb) to authenticated, service_role;

notify pgrst, 'reload schema';
