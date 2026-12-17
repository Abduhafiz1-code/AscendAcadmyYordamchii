-- FAQAT O'QISH (read-only). Migratsiyadan OLDIN ishga tushiring.
-- Supabase Dashboard → SQL Editor yoki:
--   psql "$DATABASE_URL" -f scripts/precheck_status.sql
--
-- Maqsad: eski submissions holatlari va reviewed_by kombinatsiyasi bo'yicha
-- yozuvlar sonini ko'rish. Kutilmagan status chiqsa — to'xtang va tekshiring.

-- 1) Asosiy jadval: status × reviewed_by.
select
  status,
  (reviewed_by is not null) as reviewed_by_bor,
  count(*) as yozuvlar,
  min(created_at) as birinchi,
  max(created_at) as oxirgi
from public.submissions
group by 1, 2
order by 1, 2;

-- 2) Kutilmagan statuslar (bo'sh chiqishi kerak).
select status, count(*) as yozuvlar
from public.submissions
where status not in (
  'pending',
  'pending_ai',
  'manual',
  'needs_teacher',
  'ai_graded',
  'graded',
  'missed',
  'rejected',
  'needs_resubmit'
)
group by 1;

-- 3) Umumiy son va mavjud ustunlar.
select count(*) as jami_submissions from public.submissions;

select column_name
from information_schema.columns
where table_schema = 'public'
  and table_name = 'submissions'
  and column_name in ('state', 'submitted_at', 'is_late')
order by column_name;

-- 4) Oldindan ko'rish: har bir eski status qaysi yangi holatga o'tadi (yozuv o'zgarmaydi).
select
  status as eski_status,
  case
    when status in ('pending', 'pending_ai', 'manual', 'needs_teacher') then 'topshirildi'
    when status in ('ai_graded', 'graded') then 'tekshirildi'
    when status = 'missed' then 'bajarilmadi'
    when status in ('rejected', 'needs_resubmit') then 'qaytarildi'
    else 'TANILMADI'
  end as yangi_state,
  count(*) as yozuvlar
from public.submissions
group by 1, 2
order by 1, 2;
