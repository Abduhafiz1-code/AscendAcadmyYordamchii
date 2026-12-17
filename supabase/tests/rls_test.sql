-- RLS role tests: admin, teacher, student, anon.
-- The whole script runs in ONE transaction and ends with ROLLBACK.
-- No test data stays in the database after the run.
--
-- Usage: bash scripts/rls_test.sh
--
-- All checks run to the end. Each check prints PASS or FAIL.
-- At the end a summary is printed. If any check failed, the script exits
-- with a non-zero code.
--
-- Checks:
--   1. Teacher A does not see Teacher B group (groups, tasks, submissions,
--      users, bot_chats, templates, announcements, ...).
--   2. Teacher does not see error_logs, ai_usage, ai_checks, audit_log,
--      bot_settings, outbox, admin_telegram_ids.
--   3. Teacher sees only the simple AI status view (ai_status).
--   4. Student sees no panel tables and cannot write.
--   5. Admin sees everything.
--   6. Anon sees no table; public rating works only with a token.
--   7. state bridge trigger, view columns, definer search_path, RLS enabled.

begin;

set local client_min_messages = notice;

-- ---------------------------------------------------------------------------
-- Helpers: record result, never stop at the first failure.
-- ---------------------------------------------------------------------------
select set_config('rls_test.failures', '0', false);
select set_config('rls_test.failed', '', false);

create or replace function public._rls_record(p_ok boolean, p_msg text)
returns void
language plpgsql
as $$
declare
  v_n integer;
  v_list text;
begin
  if p_ok then
    raise notice 'PASS: %', p_msg;
    return;
  end if;
  v_n := coalesce(nullif(current_setting('rls_test.failures', true), '')::int, 0) + 1;
  perform set_config('rls_test.failures', v_n::text, false);
  v_list := coalesce(current_setting('rls_test.failed', true), '');
  perform set_config('rls_test.failed', v_list || ' | ' || p_msg, false);
  raise notice 'FAIL: %', p_msg;
end;
$$;

create or replace function public._rls_eq(p_actual bigint, p_expected bigint, p_msg text)
returns void
language sql
as $$
  select public._rls_record(
    coalesce(p_actual, -1) = p_expected,
    p_msg || ' (actual=' || coalesce(p_actual::text, 'NULL') || ', expected=' || p_expected || ')'
  );
$$;

create or replace function public._rls_eq_text(p_actual text, p_expected text, p_msg text)
returns void
language sql
as $$
  select public._rls_record(
    p_actual is not distinct from p_expected,
    p_msg || ' (actual=' || coalesce(p_actual, 'NULL') || ', expected=' || coalesce(p_expected, 'NULL') || ')'
  );
$$;

create or replace function public._rls_actor(p_uid uuid)
returns text
language sql
as $$
  select set_config(
    'request.jwt.claims',
    json_build_object('sub', p_uid, 'role', 'authenticated')::text,
    true
  );
$$;

-- Test helpers are created after migration 20261215000400 revoked PUBLIC execute
-- on new functions, so grant execute explicitly for the tested roles.
grant execute on function public._rls_record(boolean, text) to authenticated, anon;
grant execute on function public._rls_eq(bigint, bigint, text) to authenticated, anon;
grant execute on function public._rls_eq_text(text, text, text) to authenticated, anon;
grant execute on function public._rls_actor(uuid) to authenticated, anon;

-- ---------------------------------------------------------------------------
-- TEST DATA (inserted as postgres / owner).
-- ---------------------------------------------------------------------------
insert into auth.users
  (id, instance_id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
values
  ('11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'tg_900001@staff.ascend.local', now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, now(), now()),
  ('22222222-2222-2222-2222-222222222222', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'tg_900002@staff.ascend.local', now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, now(), now()),
  ('33333333-3333-3333-3333-333333333333', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'tg_900003@staff.ascend.local', now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, now(), now()),
  ('44444444-4444-4444-4444-444444444444', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'tg_900004@staff.ascend.local', now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, now(), now()),
  ('55555555-5555-5555-5555-555555555555', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'tg_900005@staff.ascend.local', now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, now(), now());

insert into public.users (id, tg_id, role, status, full_name, username, group_name) values
  (900001, 900001, 'admin', 'active', 'RLS Admin', 'rls_admin', null),
  (900002, 900002, 'teacher', 'active', 'RLS Teacher A', 'rls_teacher_a', 'RLS Group A'),
  (900003, 900003, 'teacher', 'active', 'RLS Teacher B', 'rls_teacher_b', 'RLS Group B'),
  (900004, 900004, 'student', 'active', 'RLS Student A', 'rls_student_a', 'RLS Group A'),
  (900005, 900005, 'student', 'active', 'RLS Student B', 'rls_student_b', 'RLS Group B');

insert into public.groups (id, chat_id, title, active) values
  (910001, -1009101, 'RLS Group A', true),
  (910002, -1009102, 'RLS Group B', true);

insert into public.group_members (group_id, user_id, role) values
  (910001, 900002, 'teacher'),
  (910001, 900004, 'student'),
  (910002, 900003, 'teacher'),
  (910002, 900005, 'student');

insert into public.profiles (id, user_id, role, telegram_id, full_name, username, group_id) values
  ('11111111-1111-1111-1111-111111111111', 900001, 'admin', 900001, 'RLS Admin', 'rls_admin', null),
  ('22222222-2222-2222-2222-222222222222', 900002, 'teacher', 900002, 'RLS Teacher A', 'rls_teacher_a', 910001),
  ('33333333-3333-3333-3333-333333333333', 900003, 'teacher', 900003, 'RLS Teacher B', 'rls_teacher_b', 910002),
  ('44444444-4444-4444-4444-444444444444', 900004, 'student', 900004, 'RLS Student A', 'rls_student_a', 910001),
  ('55555555-5555-5555-5555-555555555555', 900005, 'student', 900005, 'RLS Student B', 'rls_student_b', 910002);

insert into public.bot_chats (chat_id, title, active) values
  (-1009101, 'RLS Group A', true),
  (-1009102, 'RLS Group B', true);

insert into public.admin_telegram_ids (tg_id, note) values (900001, 'rls test');

insert into public.tasks (id, kind, prompt, title, chat_id, created_by, status) values
  (920001, 'class', 'Task A text', 'RLS Task A', -1009101, 900002, 'active'),
  (920002, 'class', 'Task B text', 'RLS Task B', -1009102, 900003, 'active');

insert into public.submissions (id, task_id, user_id, chat_id, content_type, text_content, status, state) values
  (930001, 920001, 900004, -1009101, 'text', 'answer A', 'ai_graded', 'tekshirildi'),
  (930002, 920002, 900005, -1009102, 'text', 'answer B', 'ai_graded', 'tekshirildi');

insert into public.message_templates (key, chat_id, title, body) values
  ('rls_test_global', null, 'Global', 'global text'),
  ('rls_test_a', -1009101, 'Group A', 'A text'),
  ('rls_test_b', -1009102, 'Group B', 'B text');

insert into public.ai_checks (submission_id, task_id, user_id, group_id, status, model, provider) values
  (930001, 920001, 900004, 910001, 'ok', 'test-model', 'test');

insert into public.ai_usage (provider, model, purpose, tokens_in, tokens_out) values
  ('test', 'test-model', 'check', 10, 20);

insert into public.error_logs (source, level, message, group_id) values
  ('test', 'error', 'RLS test error', 910001);

insert into public.ai_flags (submission_id, teacher_id, group_id, reason) values
  (930001, 900002, 910001, 'rls test');

insert into public.moderation_events (chat_id, user_id, group_id, kind, detail) values
  (-1009101, 900004, 910001, 'conflict', 'rls test');

-- Tokens must be 20+ characters (public_rating ignores shorter tokens).
insert into public.announcements (public_token, title, group_id, status, published_at) values
  ('rls-test-token-aaaaaaaaaaaa', 'RLS Announcement A', 910001, 'published', now()),
  ('rls-test-token-bbbbbbbbbbbb', 'RLS Announcement B', 910002, 'published', now());

insert into public.rating_snapshots (announcement_id, place, user_id, display_name, group_name, points)
select id, 1, 900004, 'RLS Student A', 'RLS Group A', 10 from public.announcements where public_token = 'rls-test-token-aaaaaaaaaaaa';

insert into public.rating_snapshots (announcement_id, place, user_id, display_name, group_name, points)
select id, 1, 900005, 'RLS Student B', 'RLS Group B', 20 from public.announcements where public_token = 'rls-test-token-bbbbbbbbbbbb';

insert into public.bot_settings (key, value) values ('rls_test', '{}'::jsonb);

insert into public.audit_log (actor_profile_id, actor_user_id, actor_role, action, entity, entity_id)
values ('11111111-1111-1111-1111-111111111111', 900001, 'admin', 'rls_seed', 'test', '1');

insert into public.outbox (chat_id, kind, payload) values (-1009101, 'rls_test', '{}'::jsonb);

-- ---------------------------------------------------------------------------
-- 1) TEACHER A (only "RLS Group A")
-- ---------------------------------------------------------------------------
reset role;
select public._rls_actor('22222222-2222-2222-2222-222222222222');
set local role authenticated;

select public._rls_eq((select count(*) from public.groups), 1, 'Teacher A: groups count');
select public._rls_eq((select count(*) from public.groups where title = 'RLS Group A'), 1, 'Teacher A: own group visible');
select public._rls_eq((select count(*) from public.groups where title = 'RLS Group B'), 0, 'Teacher A: group B hidden');
select public._rls_eq((select count(*) from public.tasks), 1, 'Teacher A: tasks count');
select public._rls_eq((select count(*) from public.tasks where title = 'RLS Task B'), 0, 'Teacher A: task B hidden');
select public._rls_eq((select count(*) from public.submissions), 1, 'Teacher A: submissions count');
select public._rls_eq((select count(*) from public.submissions where user_id = 900005), 0, 'Teacher A: submission of student B hidden');
select public._rls_eq((select count(*) from public.users), 2, 'Teacher A: own student and self');
select public._rls_eq((select count(*) from public.users where id = 900003), 0, 'Teacher A: other teacher hidden');
select public._rls_eq((select count(*) from public.bot_chats), 1, 'Teacher A: bot_chats');
select public._rls_eq((select count(*) from public.bot_chats where chat_id = -1009102), 0, 'Teacher A: chat B hidden');
select public._rls_eq((select count(*) from public.profiles), 1, 'Teacher A: profiles (self only)');
select public._rls_eq((select count(*) from public.message_templates where key = 'rls_test_a'), 1, 'Teacher A: own group template');
select public._rls_eq((select count(*) from public.message_templates where key = 'rls_test_global'), 1, 'Teacher A: global template');
select public._rls_eq((select count(*) from public.message_templates where key = 'rls_test_b'), 0, 'Teacher A: template B hidden');
select public._rls_eq((select count(*) from public.announcements), 1, 'Teacher A: announcements');
select public._rls_eq((select count(*) from public.rating_snapshots), 1, 'Teacher A: rating snapshots');
select public._rls_eq((select count(*) from public.moderation_events), 1, 'Teacher A: moderation events');
select public._rls_eq((select count(*) from public.ai_flags), 1, 'Teacher A: AI flags');
select public._rls_eq((select count(*) from public.app_settings), 1, 'Teacher A: app settings readable');
select public._rls_eq((select count(*) from public.ai_status), 1, 'Teacher A: AI status view visible');

-- Teacher must not see technical tables.
select public._rls_eq((select count(*) from public.error_logs), 0, 'Teacher A: error_logs hidden');
select public._rls_eq((select count(*) from public.ai_usage), 0, 'Teacher A: ai_usage hidden');
select public._rls_eq((select count(*) from public.ai_checks), 0, 'Teacher A: ai_checks hidden');
select public._rls_eq((select count(*) from public.audit_log), 0, 'Teacher A: audit_log hidden');
select public._rls_eq((select count(*) from public.bot_settings), 0, 'Teacher A: bot_settings hidden');
select public._rls_eq((select count(*) from public.outbox), 0, 'Teacher A: outbox hidden');
select public._rls_eq((select count(*) from public.admin_telegram_ids), 0, 'Teacher A: admin list hidden');

-- Teacher cannot write to group B.
do $$
declare v_blocked boolean := false;
begin
  begin
    insert into public.message_templates (key, chat_id, title, body)
    values ('rls_forbidden', -1009102, 'Forbidden', 'Teacher A must not write to group B');
  exception when insufficient_privilege then
    v_blocked := true;
  end;
  perform public._rls_record(v_blocked, 'Teacher A: insert template for group B blocked');
end;
$$;

do $$
declare v_n integer;
begin
  with updated as (
    update public.tasks set title = 'Broken' where id = 920002 returning 1
  )
  select count(*) into v_n from updated;
  perform public._rls_eq(v_n, 0, 'Teacher A: update task B affects 0 rows');
end;
$$;

do $$
declare v_blocked boolean := false;
begin
  begin
    insert into public.announcements (public_token, title, group_id, status)
    values ('rls-forbidden-b', 'Forbidden', 910002, 'published');
  exception when insufficient_privilege then
    v_blocked := true;
  end;
  perform public._rls_record(v_blocked, 'Teacher A: insert announcement for group B blocked');
end;
$$;

-- Teacher can write to own group.
do $$
declare v_ok boolean := false;
begin
  begin
    insert into public.message_templates (key, chat_id, title, body)
    values ('rls_allowed_a', -1009101, 'Allowed', 'Teacher A can write to own group');
    v_ok := true;
  exception when others then
    v_ok := false;
  end;
  perform public._rls_record(v_ok, 'Teacher A: insert template for own group allowed');
end;
$$;

-- ---------------------------------------------------------------------------
-- 2) TEACHER B (only "RLS Group B")
-- ---------------------------------------------------------------------------
reset role;
select public._rls_actor('33333333-3333-3333-3333-333333333333');
set local role authenticated;

select public._rls_eq((select count(*) from public.groups where title = 'RLS Group B'), 1, 'Teacher B: own group');
select public._rls_eq((select count(*) from public.groups where title = 'RLS Group A'), 0, 'Teacher B: group A hidden');
select public._rls_eq((select count(*) from public.tasks where title = 'RLS Task A'), 0, 'Teacher B: task A hidden');
select public._rls_eq((select count(*) from public.message_templates where key = 'rls_test_a'), 0, 'Teacher B: template A hidden');
select public._rls_eq((select count(*) from public.message_templates where key = 'rls_test_b'), 1, 'Teacher B: own template visible');
select public._rls_eq((select count(*) from public.error_logs), 0, 'Teacher B: error_logs hidden');
select public._rls_eq((select count(*) from public.ai_usage), 0, 'Teacher B: ai_usage hidden');

-- ---------------------------------------------------------------------------
-- 3) STUDENT A (no panel tables, read or write)
-- ---------------------------------------------------------------------------
reset role;
select public._rls_actor('44444444-4444-4444-4444-444444444444');
set local role authenticated;

select public._rls_eq((select count(*) from public.groups), 0, 'Student: groups hidden');
select public._rls_eq((select count(*) from public.tasks), 0, 'Student: tasks hidden');
select public._rls_eq((select count(*) from public.submissions where id <> 930001), 0, 'Student: other submissions hidden');
select public._rls_eq((select count(*) from public.submissions), 0, 'Student: submissions hidden');
select public._rls_eq((select count(*) from public.users), 0, 'Student: users hidden');
select public._rls_eq((select count(*) from public.message_templates), 0, 'Student: templates hidden');
select public._rls_eq((select count(*) from public.app_settings), 0, 'Student: settings hidden');
select public._rls_eq((select count(*) from public.announcements), 0, 'Student: announcements hidden');
select public._rls_eq((select count(*) from public.ai_status), 0, 'Student: AI status hidden');
select public._rls_eq((select count(*) from public.error_logs), 0, 'Student: error_logs hidden');
select public._rls_eq((select count(*) from public.audit_log), 0, 'Student: audit_log hidden');
select public._rls_eq((select count(*) from public.profiles), 1, 'Student: own profile only');

do $$
declare v_blocked boolean := false;
begin
  begin
    insert into public.submissions (task_id, user_id, content_type, text_content)
    values (920001, 900004, 'text', 'forbidden');
  exception when insufficient_privilege then
    v_blocked := true;
  end;
  perform public._rls_record(v_blocked, 'Student: insert submission blocked');
end;
$$;

do $$
declare
  v_n integer;
  v_blocked boolean;
begin
  begin
    update public.groups set title = 'Hacked' where id = 910001;
    get diagnostics v_n = row_count;
    v_blocked := (v_n = 0);
  exception when insufficient_privilege then
    v_blocked := true;
  end;
  perform public._rls_record(v_blocked, 'Student: update group blocked');
end;
$$;

-- ---------------------------------------------------------------------------
-- 4) ADMIN (sees everything)
-- ---------------------------------------------------------------------------
reset role;
select public._rls_actor('11111111-1111-1111-1111-111111111111');
set local role authenticated;

select public._rls_eq((select count(*) from public.groups), 2, 'Admin: all groups');
select public._rls_eq((select count(*) from public.tasks), 2, 'Admin: all tasks');
select public._rls_eq((select count(*) from public.users), 5, 'Admin: all users');
select public._rls_eq((select count(*) from public.profiles), 5, 'Admin: all profiles');
select public._rls_eq((select count(*) from public.submissions), 2, 'Admin: all submissions');
select public._rls_eq((select count(*) from public.error_logs), 1, 'Admin: error_logs');
select public._rls_eq((select count(*) from public.ai_usage), 1, 'Admin: ai_usage');
select public._rls_eq((select count(*) from public.ai_checks), 1, 'Admin: ai_checks');
select public._rls_eq((select count(*) from public.audit_log), 1, 'Admin: audit_log');
select public._rls_eq((select count(*) from public.bot_settings where key = 'rls_test'), 1, 'Admin: bot_settings');
select public._rls_eq((select count(*) from public.outbox), 1, 'Admin: outbox');
select public._rls_eq((select count(*) from public.admin_telegram_ids), 1, 'Admin: admin list');
select public._rls_eq((select count(*) from public.announcements), 2, 'Admin: all announcements');
select public._rls_eq((select count(*) from public.rating_snapshots), 2, 'Admin: all snapshots');
select public._rls_eq((select count(*) from public.moderation_events), 1, 'Admin: moderation events');
select public._rls_eq((select count(*) from public.ai_flags), 1, 'Admin: AI flags');

-- Audit write function works and takes actor from auth.uid().
select public.write_audit('rls_test_action', 'test', '1', '{"ok":true}'::jsonb);

reset role;
select public._rls_eq(
  (select count(*) from public.audit_log where action = 'rls_test_action' and actor_profile_id = '11111111-1111-1111-1111-111111111111'),
  1,
  'Audit row written as admin'
);

-- ---------------------------------------------------------------------------
-- 5) ANON (no table access; public rating only with token)
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '', true);
set local role anon;

do $$
declare v_blocked boolean := false;
begin
  begin
    perform 1 from public.groups limit 1;
  exception when insufficient_privilege then
    v_blocked := true;
  end;
  perform public._rls_record(v_blocked, 'Anon: groups table blocked');
end;
$$;

do $$
declare v_blocked boolean := false;
begin
  begin
    perform 1 from public.error_logs limit 1;
  exception when insufficient_privilege then
    v_blocked := true;
  end;
  perform public._rls_record(v_blocked, 'Anon: error_logs table blocked');
end;
$$;

do $$
declare v_blocked boolean := false;
begin
  begin
    perform 1 from public.announcements limit 1;
  exception when insufficient_privilege then
    v_blocked := true;
  end;
  perform public._rls_record(v_blocked, 'Anon: announcements table blocked');
end;
$$;

select public._rls_eq(
  (select count(*) from public.public_rating('rls-test-token-aaaaaaaaaaaa')),
  1,
  'Anon: public_rating with correct token returns 1 row'
);
select public._rls_eq(
  (select count(*) from public.public_rating('not-a-real-token-1234567890')),
  0,
  'Anon: public_rating with wrong token returns 0 rows'
);
select public._rls_eq(
  (select count(*) from public.public_rating('rls-test-token-bbbbbbbbbbbb')),
  1,
  'Anon: other announcement works only with its own token'
);
select public._rls_eq(
  (select count(*) from public.public_rating('rls-test-token-a')),
  0,
  'Anon: public_rating ignores short token (under 20 chars)'
);

-- ---------------------------------------------------------------------------
-- 6) POSTGRES: trigger, view columns, function safety, RLS flags.
-- ---------------------------------------------------------------------------
reset role;

-- a) state bridge trigger: insert, status change, manual state, new states.
insert into public.submissions (task_id, user_id, chat_id, content_type, text_content, status, state)
values (920001, 900004, -1009101, 'text', 'bridge 1', 'manual', null);
select public._rls_eq_text(
  (select state from public.submissions where text_content = 'bridge 1'),
  'topshirildi',
  'Trigger insert: manual -> topshirildi'
);

update public.submissions set status = 'ai_graded' where text_content = 'bridge 1';
select public._rls_eq_text(
  (select state from public.submissions where text_content = 'bridge 1'),
  'tekshirildi',
  'Trigger update: status ai_graded -> tekshirildi'
);
update public.submissions set status = 'rejected' where text_content = 'bridge 1';
select public._rls_eq_text(
  (select state from public.submissions where text_content = 'bridge 1'),
  'qaytarildi',
  'Trigger update: status rejected -> qaytarildi'
);

update public.submissions set state = 'uzrli' where text_content = 'bridge 1';
select public._rls_eq_text(
  (select state from public.submissions where text_content = 'bridge 1'),
  'uzrli',
  'Manual state: uzrli kept'
);

update public.submissions set status = 'missed', state = 'kechikdi' where text_content = 'bridge 1';
select public._rls_eq_text(
  (select state from public.submissions where text_content = 'bridge 1'),
  'kechikdi',
  'Manual state with status change: kechikdi kept'
);

update public.submissions set status = 'graded' where text_content = 'bridge 1';
select public._rls_eq_text(
  (select state from public.submissions where text_content = 'bridge 1'),
  'tekshirildi',
  'Status change only: state recalculated'
);

insert into public.submissions (task_id, user_id, chat_id, content_type, text_content, status, state)
values (920001, 900004, -1009101, 'text', 'bridge 2', 'missed', 'uzrli');
select public._rls_eq_text(
  (select state from public.submissions where text_content = 'bridge 2'),
  'uzrli',
  'Insert with state uzrli: not changed'
);

insert into public.submissions (task_id, user_id, chat_id, content_type, text_content, status, state)
values (920001, 900004, -1009101, 'text', 'bridge 3', 'pending', 'kechikdi');
select public._rls_eq_text(
  (select state from public.submissions where text_content = 'bridge 3'),
  'kechikdi',
  'Insert with state kechikdi: not changed'
);

update public.submissions set state = null where text_content = 'bridge 3';
select public._rls_eq_text(
  (select state from public.submissions where text_content = 'bridge 3'),
  'topshirildi',
  'State null: filled from status'
);

-- b) ai_status view has only 2 safe columns.
select public._rls_eq(
  (select count(*) from information_schema.columns
   where table_schema = 'public' and table_name = 'ai_status'),
  2,
  'ai_status view: 2 columns only'
);
select public._rls_eq(
  (select count(*) from information_schema.columns
   where table_schema = 'public' and table_name = 'ai_status'
     and column_name not in ('status', 'last_checked_at')),
  0,
  'ai_status view: no other columns'
);

-- c) public_rating returns no private fields.
select public._rls_eq(
  (select count(*) from pg_proc p
   join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'public_rating'
     and (pg_get_function_result(p.oid) ilike '%phone%'
       or pg_get_function_result(p.oid) ilike '%tg_id%'
       or pg_get_function_result(p.oid) ilike '%user_id%'
       or pg_get_function_result(p.oid) ilike '%errors%'
       or pg_get_function_result(p.oid) ilike '%telegram%')),
  0,
  'public_rating: no private fields'
);

-- d) Every SECURITY DEFINER function has search_path set.
select public._rls_eq(
  (select count(*) from pg_proc p
   join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public'
     and p.prosecdef
     and not exists (
       select 1 from unnest(coalesce(p.proconfig, '{}'::text[])) c where c like 'search_path=%'
     )
     and not exists (
       select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e'
     )),
  0,
  'All SECURITY DEFINER functions have search_path'
);

-- e) Anon has no table/view grants in public.
select public._rls_eq(
  (select count(*) from information_schema.role_table_grants
   where grantee = 'anon' and table_schema = 'public'),
  0,
  'Anon: no table or view grants'
);

-- f) RLS is enabled on every public table.
select public._rls_eq(
  (select count(*) from pg_class c
   join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public'
     and c.relkind in ('r', 'p')
     and not c.relrowsecurity),
  0,
  'All public tables have RLS enabled'
);

-- g) state_from_legacy_status: one test per legacy status.
select public._rls_eq_text(public.state_from_legacy_status('pending'), 'topshirildi', 'Map pending -> topshirildi');
select public._rls_eq_text(public.state_from_legacy_status('pending_ai'), 'topshirildi', 'Map pending_ai -> topshirildi');
select public._rls_eq_text(public.state_from_legacy_status('manual'), 'topshirildi', 'Map manual -> topshirildi');
select public._rls_eq_text(public.state_from_legacy_status('needs_teacher'), 'topshirildi', 'Map needs_teacher -> topshirildi');
select public._rls_eq_text(public.state_from_legacy_status('ai_graded'), 'tekshirildi', 'Map ai_graded -> tekshirildi');
select public._rls_eq_text(public.state_from_legacy_status('graded'), 'tekshirildi', 'Map graded -> tekshirildi');
select public._rls_eq_text(public.state_from_legacy_status('missed'), 'bajarilmadi', 'Map missed -> bajarilmadi');
select public._rls_eq_text(public.state_from_legacy_status('rejected'), 'qaytarildi', 'Map rejected -> qaytarildi');
select public._rls_eq_text(public.state_from_legacy_status('needs_resubmit'), 'qaytarildi', 'Map needs_resubmit -> qaytarildi');
select public._rls_eq_text(public.state_from_legacy_status('unknown_status'), null, 'Map unknown status -> NULL');
select public._rls_eq_text(public.state_from_legacy_status(null), null, 'Map NULL status -> NULL');

-- h) Backfill test: legacy rows with state NULL get state from status.
--    The trigger is disabled inside this transaction only to simulate old rows.
alter table public.submissions disable trigger submissions_state_bridge;

insert into public.submissions (task_id, user_id, chat_id, content_type, text_content, status, state) values
  (920001, 900004, -1009101, 'text', 'backfill pending', 'pending', null),
  (920001, 900004, -1009101, 'text', 'backfill pending_ai', 'pending_ai', null),
  (920001, 900004, -1009101, 'text', 'backfill manual', 'manual', null),
  (920001, 900004, -1009101, 'text', 'backfill needs_teacher', 'needs_teacher', null),
  (920001, 900004, -1009101, 'text', 'backfill ai_graded', 'ai_graded', null),
  (920001, 900004, -1009101, 'text', 'backfill graded', 'graded', null),
  (920001, 900004, -1009101, 'text', 'backfill missed', 'missed', null),
  (920001, 900004, -1009101, 'text', 'backfill rejected', 'rejected', null),
  (920001, 900004, -1009101, 'text', 'backfill needs_resubmit', 'needs_resubmit', null);

alter table public.submissions enable trigger submissions_state_bridge;

-- Backfill logic (same as migrations 20261215000100 and 20261215000400).
update public.submissions
set state = public.state_from_legacy_status(status)
where state is null;

select public._rls_eq(
  (select count(*) from public.submissions where text_content like 'backfill %'),
  9,
  'Backfill: 9 legacy status rows inserted'
);
select public._rls_eq(
  (select count(*) from public.submissions where text_content like 'backfill %' and state is null),
  0,
  'Backfill: 0 rows left with state NULL'
);
select public._rls_eq(
  (select count(*) from public.submissions where text_content like 'backfill %'
     and state is distinct from public.state_from_legacy_status(status)),
  0,
  'Backfill: every row has the expected state'
);

-- i) 3a bridge trigger qo'rig'i: status-only o'zgarishlarda muhim state qoladi.
insert into public.submissions (task_id, user_id, chat_id, content_type, text_content, status, state) values
  (920001, 900004, -1009101, 'text', 'guard kechikdi pending', 'pending', 'kechikdi'),
  (920001, 900004, -1009101, 'text', 'guard uzrli status', 'graded', 'uzrli'),
  (920001, 900004, -1009101, 'text', 'guard kechikdi final', 'pending', 'kechikdi'),
  (920001, 900004, -1009101, 'text', 'guard bajarilmadi', 'missed', 'bajarilmadi'),
  (920001, 900004, -1009101, 'text', 'guard explicit state', 'pending', 'kechikdi');

-- 1) kechikdi + status pending -> pending_ai: state kechikdi qoladi.
update public.submissions set status = 'pending_ai'
where text_content = 'guard kechikdi pending';
select public._rls_eq_text(
  (select state from public.submissions where text_content = 'guard kechikdi pending'),
  'kechikdi',
  'Trigger guard: kechikdi + pending->pending_ai => kechikdi qoladi'
);

-- 2) kechikdi + status pending -> manual: state kechikdi qoladi.
update public.submissions set status = 'manual'
where text_content = 'guard kechikdi pending';
select public._rls_eq_text(
  (select state from public.submissions where text_content = 'guard kechikdi pending'),
  'kechikdi',
  'Trigger guard: kechikdi + pending->manual => kechikdi qoladi'
);

-- 3) uzrli + status o'zgarishi (graded -> manual): uzrli qoladi.
update public.submissions set status = 'manual'
where text_content = 'guard uzrli status';
select public._rls_eq_text(
  (select state from public.submissions where text_content = 'guard uzrli status'),
  'uzrli',
  'Trigger guard: uzrli + status o''zgarishi => uzrli qoladi'
);

-- 4) kechikdi + status ai_graded: tekshirildi (yakuniy baho).
update public.submissions set status = 'ai_graded'
where text_content = 'guard kechikdi final';
select public._rls_eq_text(
  (select state from public.submissions where text_content = 'guard kechikdi final'),
  'tekshirildi',
  'Trigger guard: kechikdi + ai_graded => tekshirildi'
);

-- 5) bajarilmadi + status missed -> pending (topshirildi mapping): bajarilmadi qoladi.
update public.submissions set status = 'pending'
where text_content = 'guard bajarilmadi';
select public._rls_eq_text(
  (select state from public.submissions where text_content = 'guard bajarilmadi'),
  'bajarilmadi',
  'Trigger guard: bajarilmadi + status-only topshirildi => bajarilmadi qoladi'
);

-- 6) state va status birga yozilsa (bot oqimi): state qo'lda yozilganidek qabul qilinadi.
update public.submissions set status = 'graded', state = 'tekshirildi'
where text_content = 'guard explicit state';
select public._rls_eq_text(
  (select state from public.submissions where text_content = 'guard explicit state'),
  'tekshirildi',
  'Trigger guard: state+status birga yozilganda state saqlanadi'
);

-- j) ai_status: oxirgi N ta tekshiruv xato foizi va kill switch (3b).
reset role;
select public._rls_actor('22222222-2222-2222-2222-222222222222');
insert into public.ai_checks (submission_id, task_id, user_id, group_id, status, provider, model, created_at) values
  (930001, 920001, 900004, 910001, 'fail', 'gemini', 'test-model', now() + interval '1 second'),
  (930001, 920001, 900004, 910001, 'fail', 'gemini', 'test-model', now() + interval '2 seconds'),
  (930001, 920002, 900005, 910002, 'fail', 'gemini', 'test-model', now() + interval '3 seconds');
select public._rls_eq_text(
  (select status from public.ai_status),
  'muammo bor',
  'ai_status: oxirgi tekshiruvlarda 3 ta xato => muammo bor'
);
insert into public.ai_checks (status, provider, model, created_at)
select 'ok', 'gemini', 'test-model', now() + ((3 + g) * interval '1 second')
from generate_series(1, 10) g;
select public._rls_eq_text(
  (select status from public.ai_status),
  'ishlayapti',
  'ai_status: xato foizi 50% dan past => ishlayapti'
);
insert into public.bot_settings (key, value) values ('ai', '{"enabled": false}'::jsonb)
on conflict (key) do update
  set value = jsonb_set(coalesce(public.bot_settings.value, '{}'::jsonb), '{enabled}', 'false'::jsonb, true);
select public._rls_eq_text(
  (select status from public.ai_status),
  'muammo bor',
  'ai_status: kill switch o''chirilganda muammo bor'
);
-- Ustoz (authenticated) ai_status ni ko''radi, lekin error_logs/ai_usage/ai_checks ni ko''rmaydi.
select public._rls_actor('22222222-2222-2222-2222-222222222222');
set local role authenticated;
select public._rls_eq((select count(*) from public.ai_status), 1, 'Teacher A: ai_status view still visible');
select public._rls_eq((select count(*) from public.error_logs), 0, 'Teacher A: error_logs hidden after 3b');
select public._rls_eq((select count(*) from public.ai_usage), 0, 'Teacher A: ai_usage hidden after 3b');
select public._rls_eq((select count(*) from public.ai_checks), 0, 'Teacher A: ai_checks hidden after 3b');
select public._rls_eq((select count(*) from public.bot_settings), 0, 'Teacher A: bot_settings hidden after 3b');
reset role;

-- ---------------------------------------------------------------------------
-- k) 3c: reyting e'loni faqat o'z guruhi uchun (scheduled), moderation excerpt
--    faqat shu guruh ustozi/admin, yangi jadvallar/funksiyalar himoyasi.
-- ---------------------------------------------------------------------------
reset role;
insert into public.moderation_events (chat_id, user_id, group_id, kind, excerpt, confidence)
values (-1009102, 900005, 910002, 'conflict', 'Group B maxfiy parcha', 0.9);
insert into public.moderation_ai_usage (group_id, day, count) values (910001, '2026-12-17', 1);

-- Ustoz A faqat o'z guruhi uchun 'scheduled' e'lon yarata oladi.
select public._rls_actor('22222222-2222-2222-2222-222222222222');
set local role authenticated;
do $$
declare v_ok boolean := false;
begin
  begin
    insert into public.announcements (public_token, title, group_id, status, publish_at)
    values ('rls-teacher-sched-aaaaaaaaaaaa', 'Teacher A scheduled', 910001, 'scheduled', now() + interval '1 hour');
    v_ok := true;
  exception when insufficient_privilege then
    v_ok := false;
  end;
  if not v_ok then
    raise notice 'FAIL: Teacher A o''z guruhi uchun scheduled e''lon yarata olmadi';
    perform set_config('rls_test.failures', (coalesce(nullif(current_setting('rls_test.failures', true), '')::int, 0) + 1)::text, false);
  else
    raise notice 'PASS: Teacher A o''z guruhi uchun scheduled e''lon yaratdi';
  end if;
end $$;

-- Boshqa guruh uchun e'lon yarata olmaydi (RLS).
do $$
declare v_blocked boolean := false;
begin
  begin
    insert into public.announcements (public_token, title, group_id, status, publish_at)
    values ('rls-teacher-forbidden-aaaaaaa', 'Teacher A forbidden', 910002, 'scheduled', now() + interval '1 hour');
  exception when insufficient_privilege then
    v_blocked := true;
  end;
  if v_blocked then
    raise notice 'PASS: Teacher A boshqa guruhga e''lon yarata olmaydi';
  else
    raise notice 'FAIL: Teacher A boshqa guruhga e''lon yarata oldi';
    perform set_config('rls_test.failures', (coalesce(nullif(current_setting('rls_test.failures', true), '')::int, 0) + 1)::text, false);
  end if;
end $$;

-- Ustoz A o'z guruhi scheduled e'lonini ko'radi, B guruhini ko'rmaydi.
select public._rls_eq(
  (select count(*) from public.announcements where public_token = 'rls-teacher-sched-aaaaaaaaaaaa'),
  1,
  'Teacher A: own scheduled announcement visible'
);
select public._rls_eq(
  (select count(*) from public.announcements where group_id = 910002),
  0,
  'Teacher A: group B scheduled announcement hidden'
);
-- moderation_events: faqat o'z guruhi (excerpt bilan), B guruhi matni ko'rinmaydi.
select public._rls_eq(
  (select count(*) from public.moderation_events),
  1,
  'Teacher A: moderation events own group only (3c)'
);
select public._rls_eq(
  (select count(*) from public.moderation_events where excerpt = 'Group B maxfiy parcha'),
  0,
  'Teacher A: group B moderation excerpt hidden'
);
select public._rls_eq(
  (select count(*) from public.moderation_ai_usage),
  0,
  'Teacher A: moderation_ai_usage hidden'
);
-- worker_leases va moderation_ai_usage: ustoz kira olmaydi (worker_leases umuman yo'q).
do $$
declare v_blocked boolean := false;
begin
  begin
    perform count(*) from public.worker_leases;
  exception when insufficient_privilege then
    v_blocked := true;
  end;
  if v_blocked then
    raise notice 'PASS: Teacher A worker_leases o''qiy olmaydi';
  else
    raise notice 'FAIL: Teacher A worker_leases o''qidi';
    perform set_config('rls_test.failures', (coalesce(nullif(current_setting('rls_test.failures', true), '')::int, 0) + 1)::text, false);
  end if;
end $$;
-- Ustoz outbox ga yozolmaydi.
do $$
declare v_blocked boolean := false;
begin
  begin
    insert into public.outbox (chat_id, kind, payload, dedupe_key)
    values (-1009101, 'rls_forbidden', '{}'::jsonb, 'rls_forbidden_key');
  exception when insufficient_privilege then
    v_blocked := true;
  end;
  if v_blocked then
    raise notice 'PASS: Teacher A outbox ga yozolmaydi';
  else
    raise notice 'FAIL: Teacher A outbox ga yozdi';
    perform set_config('rls_test.failures', (coalesce(nullif(current_setting('rls_test.failures', true), '')::int, 0) + 1)::text, false);
  end if;
end $$;
reset role;

-- Admin: barcha moderation_events (excerpt bilan), moderation_ai_usage ko'radi;
-- worker_leases ga authenticated (admin ham) kira olmaydi.
select public._rls_actor('11111111-1111-1111-1111-111111111111');
set local role authenticated;
select public._rls_eq(
  (select count(*) from public.moderation_events where excerpt = 'Group B maxfiy parcha'),
  1,
  'Admin: moderation excerpt visible'
);
select public._rls_eq(
  (select count(*) from public.moderation_ai_usage),
  1,
  'Admin: moderation_ai_usage visible'
);
do $$
declare v_blocked boolean := false;
begin
  begin
    perform count(*) from public.worker_leases;
  exception when insufficient_privilege then
    v_blocked := true;
  end;
  if v_blocked then
    raise notice 'PASS: Admin (authenticated) worker_leases o''qiy olmaydi (faqat service_role)';
  else
    raise notice 'FAIL: Admin (authenticated) worker_leases o''qidi';
    perform set_config('rls_test.failures', (coalesce(nullif(current_setting('rls_test.failures', true), '')::int, 0) + 1)::text, false);
  end if;
end $$;
reset role;

-- Anon: yangi jadvallar va funksiyalar bloklangan.
do $$
declare
  v_item text;
  v_blocked boolean;
begin
  foreach v_item in array array[
    'select count(*) from public.worker_leases',
    'select count(*) from public.moderation_ai_usage',
    'select count(*) from public.outbox',
    'select public.outbox_claim(1, 20, 25, ''anon'')',
    'select public.worker_lease_acquire(''rls_anon'', ''anon'', 60)',
    'select public.worker_lease_release(''rls_anon'', ''anon'')',
    'select public.moderation_ai_consume(910001, 1)'
  ] loop
    v_blocked := false;
    set local role anon;
    begin
      execute v_item;
    exception when insufficient_privilege then
      v_blocked := true;
    end;
    reset role;
    if v_blocked then
      raise notice 'PASS: anon bloklandi -> %', v_item;
    else
      raise notice 'FAIL: anon bajardi -> %', v_item;
      perform set_config('rls_test.failures', (coalesce(nullif(current_setting('rls_test.failures', true), '')::int, 0) + 1)::text, false);
    end if;
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- CLEANUP: read the result into psql variables, then ROLLBACK everything.
-- The transaction rollback removes all test rows, test users, helper
-- functions and trigger test rows. The database stays clean.
-- ---------------------------------------------------------------------------
select
  coalesce(nullif(current_setting('rls_test.failures', true), ''), '0') as failures,
  case
    when coalesce(nullif(current_setting('rls_test.failures', true), '')::int, 0) > 0
      then 'true' else 'false'
  end as any_fail,
  coalesce(current_setting('rls_test.failed', true), '') as failed_list
\gset

rollback;

\echo ''
\echo '========== RLS TEST SUMMARY =========='
\echo 'Failed checks: ':failures
\if :any_fail
\echo 'Failed list:':failed_list
\echo 'RLS TEST FAILED'
do $$ begin raise exception 'RLS TEST FAILED: see failed list above'; end $$;
\else
\echo 'RLS TEST PASSED: all checks passed'
\endif
