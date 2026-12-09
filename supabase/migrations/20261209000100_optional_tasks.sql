-- Ixtiyoriy vazifa: o'quvchi ustoz vazifasisiz o'zi yuborgan mashq ham baholanadi.
-- Qayta ishga tushirish xavfsiz.

-- 1) tasks.kind ga 'optional' qo'shiladi (eski qiymatlar saqlanadi).
alter table public.tasks drop constraint if exists tasks_kind_check;
alter table public.tasks add constraint tasks_kind_check
  check (kind in ('personal', 'class', 'self_study', 'bot', 'optional'));

-- 2) Ixtiyoriy vazifa uchun ball va kunlik limit.
alter table public.app_settings
  add column if not exists optional_task_points numeric(4, 1);

update public.app_settings
  set optional_task_points = 1
  where optional_task_points is null;

alter table public.app_settings
  alter column optional_task_points set default 1;

alter table public.app_settings
  add column if not exists optional_tasks_per_day integer;

update public.app_settings
  set optional_tasks_per_day = 2
  where optional_tasks_per_day is null;

alter table public.app_settings
  alter column optional_tasks_per_day set default 2;

alter table public.app_settings
  drop constraint if exists app_settings_optional_task_points_check;
alter table public.app_settings
  add constraint app_settings_optional_task_points_check
  check (optional_task_points >= 0);

alter table public.app_settings
  drop constraint if exists app_settings_optional_tasks_per_day_check;
alter table public.app_settings
  add constraint app_settings_optional_tasks_per_day_check
  check (optional_tasks_per_day >= 0);
