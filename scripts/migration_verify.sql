-- FAQAT O'QISH (read-only). Migratsiyadan KEYIN tekshirish.
--   psql "$DATABASE_URL" -f scripts/migration_verify.sql
--
-- 1) Eski jadvallardagi yozuvlar soni (migratsiyadan oldingi son bilan bir xil bo'lishi kerak).
-- 2) state = null bo'lgan javoblar (noma'lum eski status yoki o'tkazib yuborilgan yozuv).
-- 3) Yangi state taqsimoti.
-- 4) submitted_at bo'sh qolgan yozuvlar.

select 'users' as jadval, count(*) as yozuvlar from public.users
union all select 'tasks', count(*) from public.tasks
union all select 'submissions', count(*) from public.submissions
union all select 'point_events', count(*) from public.point_events
union all select 'bot_chats', count(*) from public.bot_chats
union all select 'chat_members', count(*) from public.chat_members
union all select 'topics', count(*) from public.topics
union all select 'invites', count(*) from public.invites
union all select 'feedback', count(*) from public.feedback
union all select 'joint_study_sessions', count(*) from public.joint_study_sessions
union all select 'message_templates', count(*) from public.message_templates
union all select 'rating_posts', count(*) from public.rating_posts
union all select 'groups (yangi)', count(*) from public.groups
union all select 'group_members (yangi)', count(*) from public.group_members
union all select 'profiles (yangi)', count(*) from public.profiles;

-- state bo'sh qolgan yozuvlar (0 bo'lishi kerak; aks holda tekshiring).
select status as eski_status, count(*) as state_bosh
from public.submissions
where state is null
group by 1
order by 1;

-- Yangi holatlar taqsimoti.
select state, count(*) as yozuvlar
from public.submissions
group by 1
order by 1;

-- submitted_at bo'sh qolgan yozuvlar (0 bo'lishi kerak).
select count(*) as submitted_at_bosh
from public.submissions
where submitted_at is null;
