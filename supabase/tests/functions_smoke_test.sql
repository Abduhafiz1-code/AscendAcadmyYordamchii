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
-- B2) ADMIN-O'QUVCHI, UZRLI VA JARIMA (yangi guruh: __smoke_group2__)
-- ===========================================================================
insert into public.users (tg_id, role, status, full_name, group_name, approved_at)
values
  (9900005, 'admin',   'active', 'Smoke AdminStudent', '__smoke_group2__', '2030-01-01 00:00+00'),
  (9900006, 'teacher', 'active', 'Smoke Teacher',      '__smoke_group2__', '2030-01-01 00:00+00'),
  (9900007, 'student', 'active', 'Smoke Normal',       '__smoke_group2__', '2030-01-01 00:00+00'),
  (9900008, 'admin',   'active', 'Smoke AdminExcluded', '__smoke_group2__', '2030-01-01 00:00+00');

insert into public.groups (id, chat_id, title, active)
values (990001, -100990001, '__smoke_group2__', true);

insert into public.group_members (group_id, user_id, role, rating_included)
select 990001, u.id, 'admin_student', true
from public.users u where u.tg_id = 9900005;
insert into public.group_members (group_id, user_id, role, rating_included)
select 990001, u.id, 'teacher', false
from public.users u where u.tg_id = 9900006;
insert into public.group_members (group_id, user_id, role, rating_included)
select 990001, u.id, 'admin_student', false
from public.users u where u.tg_id = 9900008;

-- Admin-o'quvchi: task 4 ball (is_admin = true).
insert into public.point_events (user_id, kind, points, task_id, day)
select u.id, 'task', 4.0, t.id, '2030-01-14'
from public.users u, public.tasks t
where u.tg_id = 9900005 and t.prompt = '__smoke_task__';

-- Ustoz va rating_included=false admin: reytingda chiqmasligi kerak.
insert into public.point_events (user_id, kind, points, day)
select u.id, 'task', 9.0, '2030-01-14' from public.users u where u.tg_id = 9900006;
insert into public.point_events (user_id, kind, points, day)
select u.id, 'task', 10.0, '2030-01-14' from public.users u where u.tg_id = 9900008;

-- Oddiy o'quvchi: self_study 2 ball + uzrli javobga bog'langan 6 ball (hisoblanmaydi).
insert into public.point_events (user_id, kind, points, day)
select u.id, 'self_study', 2.0, '2030-01-14' from public.users u where u.tg_id = 9900007;

insert into public.submissions (task_id, user_id, content_type, text_content, status, state, final_score, created_at)
select t.id, u.id, 'text', '__smoke_uzrli__', 'graded', 'uzrli', null, '2030-01-16 10:00+00'
from public.tasks t, public.users u
where t.prompt = '__smoke_task__' and u.tg_id = 9900007;

insert into public.point_events (user_id, kind, points, task_id, submission_id, day)
select u.id, 'task', 6.0, t.id, s.id, '2030-01-14'
from public.users u, public.tasks t, public.submissions s
where u.tg_id = 9900007 and t.prompt = '__smoke_task__'
  and s.text_content = '__smoke_uzrli__';

-- Leaderboard: faqat admin-o'quvchi va oddiy o'quvchi (ustoz/chiqarilgan admin yo'q).
select public._smoke_eq(
  (select count(*)::text from public.leaderboard(null, '__smoke_group2__')),
  '2',
  'leaderboard2: faqat 2 qator (admin-o''quvchi + oddiy o''quvchi)'
);
select public._smoke_eq(
  (select is_admin::text from public.leaderboard(null, '__smoke_group2__') where tg_id = 9900005),
  'true',
  'leaderboard2: admin_student is_admin = true'
);
select public._smoke_eq(
  (select is_admin::text from public.leaderboard(null, '__smoke_group2__') where tg_id = 9900007),
  'false',
  'leaderboard2: oddiy o''quvchi is_admin = false'
);
select public._smoke_eq(
  (select count(*)::text from public.leaderboard(null, '__smoke_group2__') where tg_id in (9900006, 9900008)),
  '0',
  'leaderboard2: ustoz va rating_included=false admin chiqmaydi'
);
select public._smoke_eq(
  (select points::text from public.leaderboard(null, '__smoke_group2__') where tg_id = 9900007),
  '2.0',
  'leaderboard2: uzrli javobga bog''langan 6 ball hisoblanmaydi'
);
select public._smoke_eq(
  (select tasks_done::text from public.leaderboard(null, '__smoke_group2__') where tg_id = 9900007),
  '0',
  'leaderboard2: uzrli javob tasks_done ni oshirmaydi'
);
select public._smoke_eq(
  (select points::text from public.leaderboard(null, '__smoke_group2__') where tg_id = 9900005),
  '4.0',
  'leaderboard2: admin-o''quvchi balli 4.0'
);
select public._smoke_eq(
  (select tasks_done::text from public.leaderboard(null, '__smoke_group2__') where tg_id = 9900005),
  '1',
  'leaderboard2: admin-o''quvchi tasks_done = 1'
);

-- web_leaderboard: yangi is_admin ustuni mavjud (JWT yo''q => 0 qator, xato yo''q).
select public._smoke_eq(
  (select count(*)::text from public.web_leaderboard(null, '__smoke_group2__') where is_admin is not null),
  '0',
  'web_leaderboard: is_admin ustuni mavjud'
);

-- Uzrli o'quvchi jarimaga tushmaydi; admin-o'quvchi jarimaga tortiladi.
select public.apply_daily_penalties('2030-01-16');
select public._smoke_eq(
  (select count(*)::text from public.point_events pe
   join public.users u on u.id = pe.user_id
   where u.tg_id = 9900007 and pe.kind = 'penalty' and pe.day = '2030-01-16'),
  '0',
  'jarima2: uzrli o''quvchi jarimaga tushmaydi'
);
select public._smoke_eq(
  (select count(*)::text from public.point_events pe
   join public.users u on u.id = pe.user_id
   where u.tg_id = 9900005 and pe.kind = 'penalty' and pe.day = '2030-01-16'),
  '1',
  'jarima2: admin-o''quvchi jarimaga tortiladi'
);

-- ===========================================================================
-- B3) AI QATLAMI: atomik kunlik limit, qaytarish, kun almashishi, signal.
-- ===========================================================================
-- Limit = 2. Tashkent 2026-12-17 23:59 (UTC 18:59) hali 17-dekabr.
select public._smoke_eq(
  public.ai_daily_consume((select id from public.users where tg_id = 9900001), 2, '2026-12-17 18:59:00+00')::text,
  '2026-12-17',
  'ai_daily_consume: 1-chaqiruv o''tadi (Tashkent 23:59 -> 17-dekabr)'
);
select public._smoke_eq(
  public.ai_daily_consume((select id from public.users where tg_id = 9900001), 2, '2026-12-17 18:59:30+00')::text,
  '2026-12-17',
  'ai_daily_consume: N-chi chaqiruv o''tadi'
);
select public._smoke_eq(
  coalesce(public.ai_daily_consume((select id from public.users where tg_id = 9900001), 2, '2026-12-17 18:59:45+00')::text, 'NULL'),
  'NULL',
  'ai_daily_consume: N+1-chi chaqiruv rad etiladi'
);
select public._smoke_eq(
  (select count::text from public.ai_daily_usage
   where user_id = (select id from public.users where tg_id = 9900001) and day = '2026-12-17'),
  '2',
  'ai_daily_usage: rad etilgan chaqiruv count ni oshirmadi'
);
-- Kun almashishi: UTC 19:00 = Asia/Tashkent 2026-12-18 00:00.
select public._smoke_eq(
  public.ai_daily_consume((select id from public.users where tg_id = 9900001), 2, '2026-12-17 19:00:00+00')::text,
  '2026-12-18',
  'ai_daily_consume: Asia/Tashkent yarim tunida yangi kun'
);
select public._smoke_eq(
  (select count::text from public.ai_daily_usage
   where user_id = (select id from public.users where tg_id = 9900001) and day = '2026-12-18'),
  '1',
  'ai_daily_usage: yangi kun alohida hisoblanadi (count = 1)'
);
select public._smoke_eq(
  (select count::text from public.ai_daily_usage
   where user_id = (select id from public.users where tg_id = 9900001) and day = '2026-12-17'),
  '2',
  'ai_daily_usage: eski kun o''zgarmadi'
);
-- Limit <= 0 rad etiladi.
select public._smoke_eq(
  coalesce(public.ai_daily_consume((select id from public.users where tg_id = 9900001), 0, now())::text, 'NULL'),
  'NULL',
  'ai_daily_consume: limit 0 rad etiladi'
);
-- Qaytarish.
select public._smoke_eq(
  public.ai_daily_refund((select id from public.users where tg_id = 9900001), '2026-12-17')::text,
  'true',
  'ai_daily_refund: true qaytaradi'
);
select public._smoke_eq(
  (select count::text from public.ai_daily_usage
   where user_id = (select id from public.users where tg_id = 9900001) and day = '2026-12-17'),
  '1',
  'ai_daily_refund: count 1 ga tushdi'
);
select public._smoke_eq(
  public.ai_daily_consume((select id from public.users where tg_id = 9900001), 2, '2026-12-17 18:59:50+00')::text,
  '2026-12-17',
  'ai_daily_consume: qaytarilgandan keyin o''rin bo''shadi'
);
select public.ai_daily_refund((select id from public.users where tg_id = 9900001), '2026-12-17');
select public.ai_daily_refund((select id from public.users where tg_id = 9900001), '2026-12-17');
select public._smoke_eq(
  (select count::text from public.ai_daily_usage
   where user_id = (select id from public.users where tg_id = 9900001) and day = '2026-12-17'),
  '0',
  'ai_daily_refund: count 0 dan pastga tushmaydi'
);
select public._smoke_eq(
  public.ai_daily_refund((select id from public.users where tg_id = 9900001), '2026-12-17')::text,
  'false',
  'ai_daily_refund: 0 da qaytarish false'
);

-- Admin signali: atomik compare-and-set (30 daqiqa).
select public._smoke_eq(
  public.ai_alert_claim('smoke', interval '30 minutes')::text,
  'true',
  'ai_alert_claim: birinchi chaqiruv true'
);
select public._smoke_eq(
  public.ai_alert_claim('smoke', interval '30 minutes')::text,
  'false',
  'ai_alert_claim: 30 daqiqa ichida ikkinchi chaqiruv false'
);
select public._smoke_eq(
  public.ai_alert_claim('smoke', interval '0 minutes')::text,
  'true',
  'ai_alert_claim: oraliq o''tgach yana true'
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

-- ai_daily_consume / ai_daily_refund / ai_alert_claim: anon va authenticated chaqira olmaydi.
do $$
declare
  v_blocked boolean := false;
begin
  set local role anon;
  begin
    perform public.ai_daily_consume(9900001, 1);
  exception when insufficient_privilege then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception 'SMOKE TEST FAILED: anon ai_daily_consume chaqira oldi';
  end if;
  raise notice 'OK: anon ai_daily_consume chaqira olmaydi';
end $$;

do $$
declare
  v_blocked boolean := false;
begin
  set local role anon;
  begin
    perform public.ai_daily_refund(9900001, '2026-12-17');
  exception when insufficient_privilege then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception 'SMOKE TEST FAILED: anon ai_daily_refund chaqira oldi';
  end if;
  raise notice 'OK: anon ai_daily_refund chaqira olmaydi';
end $$;

do $$
declare
  v_blocked boolean := false;
begin
  set local role anon;
  begin
    perform public.ai_alert_claim('smoke_anon', interval '30 minutes');
  exception when insufficient_privilege then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception 'SMOKE TEST FAILED: anon ai_alert_claim chaqira oldi';
  end if;
  raise notice 'OK: anon ai_alert_claim chaqira olmaydi';
end $$;

do $$
declare
  v_blocked boolean := false;
begin
  set local role authenticated;
  begin
    perform public.ai_daily_consume(9900001, 1);
  exception when insufficient_privilege then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception 'SMOKE TEST FAILED: authenticated ai_daily_consume chaqira oldi';
  end if;
  raise notice 'OK: authenticated ai_daily_consume chaqira olmaydi';
end $$;

do $$
declare
  v_blocked boolean := false;
begin
  set local role authenticated;
  begin
    perform public.ai_daily_refund(9900001, '2026-12-17');
  exception when insufficient_privilege then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception 'SMOKE TEST FAILED: authenticated ai_daily_refund chaqira oldi';
  end if;
  raise notice 'OK: authenticated ai_daily_refund chaqira olmaydi';
end $$;

do $$
declare
  v_blocked boolean := false;
begin
  set local role authenticated;
  begin
    perform public.ai_alert_claim('smoke_auth', interval '30 minutes');
  exception when insufficient_privilege then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception 'SMOKE TEST FAILED: authenticated ai_alert_claim chaqira oldi';
  end if;
  raise notice 'OK: authenticated ai_alert_claim chaqira olmaydi';
end $$;

reset role;
rollback;
