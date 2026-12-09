-- Muddat: 1 soatlik eslatma va muddat tugagach ustozga hisobot.
-- Qayta ishga tushirish xavfsiz (if not exists).

-- Eslatma muddat tugashidan necha soat oldin yuboriladi (standart 1 soat).
alter table public.app_settings
  add column if not exists reminder_hours_before integer;

update public.app_settings
  set reminder_hours_before = 1
  where reminder_hours_before is null;

alter table public.app_settings
  alter column reminder_hours_before set default 1;

-- Muddat tugagach topshirmaganlar hisoboti yuborilgan vaqt (takror yubormaslik uchun).
alter table public.tasks
  add column if not exists reported_at timestamptz;
