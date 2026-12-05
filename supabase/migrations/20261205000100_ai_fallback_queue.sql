-- 4-bosqich: AI provayder zaxirasi (Gemini → Groq), qo'lyozma/ovoz ishonchi va navbat.
-- Barcha amallar `if not exists` bilan — qayta ishga tushirilganda xato bermaydi.

-- 4.6) Javob yozuvi, provayder, urinishlar va qayta urinish vaqti.
alter table public.submissions add column if not exists transcript text;
alter table public.submissions add column if not exists ai_provider text;
alter table public.submissions add column if not exists attempts integer not null default 0;
alter table public.submissions add column if not exists ai_retry_at timestamptz;

-- Yangi holatlar: qayta topshirish so'ralgan, ustozga yo'naltirilgan, AI navbatida.
alter table public.submissions drop constraint if exists submissions_status_check;
alter table public.submissions
  add constraint submissions_status_check
  check (
    status in (
      'pending',
      'ai_graded',
      'manual',
      'graded',
      'missed',
      'rejected',
      'needs_resubmit',
      'needs_teacher',
      'pending_ai'
    )
  );

create index if not exists submissions_pending_ai_idx
  on public.submissions (ai_retry_at)
  where status = 'pending_ai';

-- Qo'lyozma va ovoz ishonchi, qayta urinishlar va zaxira AI sozlamalari.
alter table public.app_settings
  add column if not exists min_legibility numeric(4, 2) not null default 0.55
  check (min_legibility between 0 and 1);

alter table public.app_settings
  add column if not exists min_audio_confidence numeric(4, 2) not null default 0.50
  check (min_audio_confidence between 0 and 1);

alter table public.app_settings
  add column if not exists max_resubmit_attempts integer not null default 2
  check (max_resubmit_attempts between 0 and 10);

alter table public.app_settings
  add column if not exists fallback_ai_enabled boolean not null default true;

comment on column public.app_settings.min_legibility is
  'Qo''lyozma rasmini baholash uchun minimal o''qilish ishonchi (0–1).';
comment on column public.app_settings.min_audio_confidence is
  'Ovozli javobni baholash uchun minimal ishonch (0–1).';
comment on column public.app_settings.fallback_ai_enabled is
  'Gemini ishlamasa Groq zaxirasiga o''tish yoqilganmi.';

notify pgrst, 'reload schema';
