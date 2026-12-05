-- Birgalikda onlayn o'qish: skrinshotdan davomiylikni AI o'qiydi,
-- kamida 1 soat va 2 ishtirokchi bo'lsa ball beriladi.
alter table public.app_settings
  add column if not exists joint_study_enabled boolean not null default true;
alter table public.app_settings
  add column if not exists joint_study_min_minutes integer not null default 60;
alter table public.app_settings
  add column if not exists joint_study_points numeric(5, 1) not null default 3;
alter table public.app_settings
  add column if not exists joint_study_max_per_day integer not null default 3;
alter table public.app_settings
  add column if not exists joint_study_min_confidence numeric(4, 3) not null default 0.6;

-- Ball daftarida yangi tur: birgalikda o'qish.
alter table public.point_events drop constraint if exists point_events_kind_check;
alter table public.point_events
  add constraint point_events_kind_check
  check (kind in ('task', 'self_study', 'bot_task', 'joint_study', 'penalty', 'adjustment', 'bonus'));

create table if not exists public.joint_study_sessions (
  id bigserial primary key,
  user_id bigint not null references public.users (id) on delete cascade,
  partner_user_id bigint references public.users (id) on delete set null,
  partner_name text,
  chat_id bigint,
  message_id bigint,
  file_id text,
  file_unique_id text,
  platform text,
  duration_minutes integer,
  participants integer,
  participant_names jsonb not null default '[]'::jsonb,
  status text not null default 'pending'
    check (status in ('pending', 'verified', 'rejected', 'manual')),
  legibility numeric(4, 3),
  confidence numeric(4, 3),
  suspicious boolean not null default false,
  ai_note text,
  ai_provider text,
  ai_model text,
  points_awarded numeric(5, 1) not null default 0,
  partner_points_awarded numeric(5, 1) not null default 0,
  reviewed_by bigint references public.users (id) on delete set null,
  reviewed_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists joint_study_user_idx
  on public.joint_study_sessions (user_id, created_at desc);
create index if not exists joint_study_status_idx
  on public.joint_study_sessions (status, created_at desc);
-- Bitta skrinshot faqat bir marta ishlatiladi (qayta yuborishning oldini oladi).
create unique index if not exists joint_study_file_uidx
  on public.joint_study_sessions (file_unique_id) where file_unique_id is not null;

alter table public.joint_study_sessions enable row level security;

comment on column public.app_settings.joint_study_min_minutes is
  'Birgalikda o''qish uchun minimal davomiylik (daqiqa), standart 60.';
comment on column public.app_settings.joint_study_points is
  'Tasdiqlangan birgalikda o''qish uchun ball (har bir ishtirokchiga).';
comment on column public.app_settings.joint_study_min_confidence is
  'Birgalikda o''qish skrinshotini avtomatik tasdiqlash uchun minimal AI ishonchi.';
