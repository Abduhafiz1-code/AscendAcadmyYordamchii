-- 2-bosqich: vazifa va javob holatlari, muddat/kechikish ustunlari, xabar sozlamalari.
-- Faqat qo'shuvchi (additive). Eski `status` ustuni va eski qiymatlar SAQLANADI.

-- ---------------------------------------------------------------------------
-- 1) Vazifa: kechikish, qayta topshirish, maksimal ball.
-- ---------------------------------------------------------------------------
alter table public.tasks add column if not exists allow_late boolean not null default false;
alter table public.tasks add column if not exists allow_resubmit boolean not null default true;
alter table public.tasks add column if not exists max_score numeric(5, 2) not null default 100;

alter table public.tasks drop constraint if exists tasks_max_score_check;
alter table public.tasks add constraint tasks_max_score_check check (max_score > 0);

-- ---------------------------------------------------------------------------
-- 2) Javob: yangi `state` ustuni (TZ holatlari). Eski `status` qolaveradi.
--    state = null bo'lsa — noma'lum eski status (tekshirish skripti topadi).
-- ---------------------------------------------------------------------------
alter table public.submissions add column if not exists state text;
alter table public.submissions add column if not exists submitted_at timestamptz;
alter table public.submissions add column if not exists is_late boolean not null default false;

update public.submissions
set state = case
  when status in ('pending', 'pending_ai', 'manual', 'needs_teacher') then 'topshirildi'
  when status in ('ai_graded', 'graded') then 'tekshirildi'
  when status = 'missed' then 'bajarilmadi'
  when status in ('rejected', 'needs_resubmit') then 'qaytarildi'
  else null
end
where state is null;

update public.submissions
set submitted_at = created_at
where submitted_at is null;

alter table public.submissions drop constraint if exists submissions_state_check;
alter table public.submissions
  add constraint submissions_state_check
  check (
    state is null or state in (
      'topshirildi',
      'tekshirildi',
      'kechikdi',
      'bajarilmadi',
      'uzrli',
      'qaytarildi'
    )
  ) not valid;

alter table public.submissions validate constraint submissions_state_check;

create index if not exists submissions_state_idx on public.submissions (state);

comment on column public.submissions.state is
  'Yangi holat: topshirildi | tekshirildi | kechikdi | bajarilmadi | uzrli | qaytarildi. qaytarildi reytingga hisoblanmaydi.';
comment on column public.submissions.status is
  'Eski holat. Hozircha saqlanadi. O''chirish alohida migratsiya va alohida ruxsat bilan.';

-- ---------------------------------------------------------------------------
-- 3) Xabar matnlari: yoqish/o'chirish, vaqt, takrorlash.
-- ---------------------------------------------------------------------------
alter table public.message_templates add column if not exists enabled boolean not null default true;
alter table public.message_templates add column if not exists send_time time;
alter table public.message_templates add column if not exists repeat_count integer not null default 1;
alter table public.message_templates add column if not exists repeat_interval_minutes integer not null default 0;

alter table public.message_templates drop constraint if exists message_templates_repeat_count_check;
alter table public.message_templates
  add constraint message_templates_repeat_count_check check (repeat_count between 1 and 10);

alter table public.message_templates drop constraint if exists message_templates_repeat_interval_check;
alter table public.message_templates
  add constraint message_templates_repeat_interval_check check (repeat_interval_minutes >= 0);

-- "Yangi vazifa berildi" matni (mavjud bo'lmasa qo'shiladi).
insert into public.message_templates (key, title, body) values
  ('new_task', 'Yangi vazifa berildi',
   '📝 <b>Yangi vazifa</b>

{{title}}
Muddat: {{due}}
Guruh: {{group}}

Javobni shu bo''limga yuboring.')
on conflict do nothing;

notify pgrst, 'reload schema';
