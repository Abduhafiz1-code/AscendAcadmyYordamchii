-- Smoke test: public.leaderboard() va public.apply_daily_penalties()
-- Ikki holatda: bo'sh ma'lumot va to'ldirilgan (test) ma'lumot.
-- Tranzaksiya ichida ishlaydi va oxirida rollback qiladi - baza toza qoladi.
--
-- Ishga tushirish:
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/functions_smoke_test.sql
--
-- Eslatma: migratsiyalar (20261215000400_hardening.sql) qo'llangan bo'lishi shart.

begin;

create or replace function public._smoke_eq(actual text, expected text, label text)
returns void
language plpgsql
as $$
begin
  if actual is distinct from expected then
    raise exception 'SMOKE TEST FAILED: % (kutilgan=%, olindi=%)', label, expected, actual;
  end if;
  raise notice 'OK: %', label;
end;
$$;

-- ===========================================================================
-- A) BO'SH MA'LUMOT
-- ===========================================================================

-- Bu guruhda hech kim yo'q (boshqa real ma'lumotga tegmaydi).
select public._smoke_eq(
  (select count(*)::text from public.leaderboard(null, '__smoke_empty_group__')),
  '0',
  'leaderboard: bo''sh guruhda 0 qator'
);

-- Vazifa mavjud bo'lmagan kunda jarima yo'q.
select public._smoke_eq(
  public.apply_daily_penalties('1990-01-01')::text,
  '0',
  'apply_daily_penalties: vazifa yo''q kunda 0 qaytaradi'
);

-- ===========================================================================
-- B) TO'LDIRILGAN MA'LUMOT (test guruhi: __smoke_group__)
-- ===========================================================================

insert into public.users (tg_id, role, status, full_name, group_name, approved_at)
values
  (9900001, 'student', 'active', 'Smoke Alpha', '__smoke_group__', '2030-01-01 00:00+00'),
  (9900002, 'student', 'active', 'Smoke Beta',  '__smoke_group__', '2030-01-01 00:00+00'),
  (9900003, 'student', 'active', 'Smoke Gamma', '__smoke_group__', '2030-01-01 00:00+00'),
  (9900004, 'student', 'pending', 'Smoke Delta', '__smoke_group__', null);

insert into public.tasks (kind, prompt, status, created_at)
values ('class', '__smoke_task__', 'active', '2030-01-10 09:00+00');

-- Ballar: Alpha = 5 (task) + 2 (self_study) = 7.0 ; Beta = 8.0 ; Gamma = 0
insert into public.point_events (user_id, kind, points, task_id, day)
select u.id, 'task', 5.0, t.id, '2030-01-14'
from public.users u, public.tasks t
where u.tg_id = 9900001 and t.prompt = '__smoke_task__';
insert into public.point_events (user_id, kind, points, day)
select id, 'self_study', 2.0, '2030-01-14' from public.users where tg_id = 9900001;
insert into public.point_events (user_id, kind, points, task_id, day)
select u.id, 'task', 8.0, t.id, '2030-01-14'
from public.users u, public.tasks t
where u.tg_id = 9900002 and t.prompt = '__smoke_task__';

-- Tutun: leaderboard guruh bo'yicha.
select public._smoke_eq(
  (select count(*)::text from public.leaderboard(null, '__smoke_group__')),
  '3',
  'leaderboard: faqat 3 aktiv o''quvchi (pending yo''q)'
);
select public._smoke_eq(
  (select points::text from public.leaderboard(null, '__smoke_group__') where tg_id = 9900002),
  '8.0',
  'leaderboard: Beta balli 8.0'
);
select public._smoke_eq(
  (select points::text from public.leaderboard(null, '__smoke_group__') where tg_id = 9900001),
  '7.0',
  'leaderboard: Alpha balli 7.0'
);
select public._smoke_eq(
  (select place::text from public.leaderboard(null, '__smoke_group__') where tg_id = 9900002),
  '1',
  'leaderboard: Beta 1-o''rin'
);
select public._smoke_eq(
  (select place::text from public.leaderboard(null, '__smoke_group__') where tg_id = 9900001),
  '2',
  'leaderboard: Alpha 2-o''rin'
);
select public._smoke_eq(
  (select tasks_done::text from public.leaderboard(null, '__smoke_group__') where tg_id = 9900001),
  '1',
  'leaderboard: Alpha tasks_done = 1'
);
select public._smoke_eq(
  (select self_study_done::text from public.leaderboard(null, '__smoke_group__') where tg_id = 9900001),
  '1',
  'leaderboard: Alpha self_study_done = 1'
);

-- p_since: kelajakdagi sana => ballar 0.0.
select public._smoke_eq(
  (select points::text from public.leaderboard(now() + interval '1 day', '__smoke_group__') where tg_id = 9900002),
  '0.0',
  'leaderboard: p_since kelajakda ball 0.0'
);

-- apply_daily_penalties: 2030-01-15.
--   Alpha: shu kuni topshirgan (graded) => jarima yo'q.
--   Beta:  shu kuni topshirgan, lekin rejected => jarima bor.
--   Gamma: topshirmagan => jarima bor.
--   Delta: pending (aktiv emas) => jarima yo'q.
insert into public.submissions (task_id, user_id, content_type, text_content, status, created_at)
select t.id, u.id, 'text', '__smoke_sub_alpha__', 'graded', '2030-01-15 10:00+00'
from public.tasks t, public.users u
where t.prompt = '__smoke_task__' and u.tg_id = 9900001;

insert into public.submissions (task_id, user_id, content_type, text_content, status, created_at)
select t.id, u.id, 'text', '__smoke_sub_beta__', 'rejected', '2030-01-15 10:00+00'
from public.tasks t, public.users u
where t.prompt = '__smoke_task__' and u.tg_id = 9900002;

-- Birinchi chaqiruv (qaytgan son real bazada boshqa o'quvchilarni ham qamrashi mumkin).
select public.apply_daily_penalties('2030-01-15');

select public._smoke_eq(
  (select count(*)::text from public.point_events pe
   join public.users u on u.id = pe.user_id
   where u.tg_id = 9900001 and pe.kind = 'penalty' and pe.day = '2030-01-15'),
  '0',
  'jarima: Alpha (topshirgan) - 0'
);
select public._smoke_eq(
  (select count(*)::text from public.point_events pe
   join public.users u on u.id = pe.user_id
   where u.tg_id = 9900002 and pe.kind = 'penalty' and pe.day = '2030-01-15'),
  '1',
  'jarima: Beta (rejected hisobga olinmaydi) - 1'
);
select public._smoke_eq(
  (select pe.points::text from public.point_events pe
   join public.users u on u.id = pe.user_id
   where u.tg_id = 9900002 and pe.kind = 'penalty' and pe.day = '2030-01-15'),
  (-(select s.daily_penalty from public.app_settings s where s.id))::text,
  'jarima: Beta balli -daily_penalty'
);
select public._smoke_eq(
  (select count(*)::text from public.point_events pe
   join public.users u on u.id = pe.user_id
   where u.tg_id = 9900003 and pe.kind = 'penalty' and pe.day = '2030-01-15'),
  '1',
  'jarima: Gamma (topshirmagan) - 1'
);
select public._smoke_eq(
  (select count(*)::text from public.point_events pe
   join public.users u on u.id = pe.user_id
   where u.tg_id = 9900004 and pe.kind = 'penalty' and pe.day = '2030-01-15'),
  '0',
  'jarima: Delta (pending) - 0'
);

-- Ikkinchi chaqiruv idempotent: yangi jarima yo'q.
select public._smoke_eq(
  public.apply_daily_penalties('2030-01-15')::text,
  '0',
  'jarima: ikkinchi chaqiruv 0 qaytaradi (idempotent)'
);

-- Jarimadan keyin leaderboard: Gamma balli -daily_penalty, 3-o'rin.
select public._smoke_eq(
  (select place::text from public.leaderboard(null, '__smoke_group__') where tg_id = 9900003),
  '3',
  'leaderboard: Gamma jarimadan keyin 3-o''rin'
);
select public._smoke_eq(
  (select penalties::text from public.leaderboard(null, '__smoke_group__') where tg_id = 9900003),
  '1',
  'leaderboard: Gamma penalties = 1'
);

-- ===========================================================================
-- C) HUQUQ: anon bu funksiyalarni chaqira olmaydi.
-- ===========================================================================
do $$
declare
  v_blocked boolean := false;
begin
  set local role anon;
  begin
    perform 1 from public.leaderboard();
  exception when insufficient_privilege then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception 'SMOKE TEST FAILED: anon leaderboard chaqira oldi';
  end if;
  raise notice 'OK: anon leaderboard chaqira olmaydi';
end $$;

do $$
declare
  v_blocked boolean := false;
begin
  set local role anon;
  begin
    perform public.apply_daily_penalties('1990-01-01');
  exception when insufficient_privilege then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception 'SMOKE TEST FAILED: anon apply_daily_penalties chaqira oldi';
  end if;
  raise notice 'OK: anon apply_daily_penalties chaqira olmaydi';
end $$;

reset role;
rollback;
