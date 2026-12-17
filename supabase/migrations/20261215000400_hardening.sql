-- 2-bosqich tuzatishlari (hardening):
--   1) submissions.state ko'prigi (trigger) — state hech qachon bo'sh qolmaydi.
--   2) Barcha SECURITY DEFINER funksiyalar: set search_path = '' va to'liq nomlar.
--   3) ai_status view: faqat 2 xavfsiz ustun, faqat staff uchun.
--   4) anon rolidan hamma huquqlar olib tashlanadi.
--   5) Ommaviy reyting: faqat token bilan ishlaydigan public_rating() funksiyasi.
-- Qayta ishga tushirish xavfsiz.

-- ---------------------------------------------------------------------------
-- 1) state ko'prigi: yangi qator yoki status o'zgarsa, state bo'sh bo'lsa to'ldiradi.
--    Bu trigger eski `status` ustuni bilan birga, alohida ruxsat bilan o'chiriladi.
-- ---------------------------------------------------------------------------
create or replace function public.state_from_legacy_status(p_status text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case p_status
    when 'pending' then 'topshirildi'
    when 'pending_ai' then 'topshirildi'
    when 'manual' then 'topshirildi'
    when 'needs_teacher' then 'topshirildi'
    when 'ai_graded' then 'tekshirildi'
    when 'graded' then 'tekshirildi'
    when 'missed' then 'bajarilmadi'
    when 'rejected' then 'qaytarildi'
    when 'needs_resubmit' then 'qaytarildi'
    else null
  end;
$$;

revoke all on function public.state_from_legacy_status(text) from public, anon, authenticated;

create or replace function public.submissions_sync_state()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_state text;
begin
  -- 1) state bo'sh bo'lsa (INSERT yoki state NULL qilingan UPDATE): status'dan to'ldir.
  if new.state is null then
    new.state := public.state_from_legacy_status(new.status);
    return new;
  end if;

  -- 2) UPDATE: status o'zgargan, state shu so'rovda o'zgarmagan => qayta hisobla.
  if tg_op = 'UPDATE'
     and new.status is distinct from old.status
     and new.state is not distinct from old.state then
    v_state := public.state_from_legacy_status(new.status);
    if v_state is not null then
      new.state := v_state;
    end if;
  end if;

  -- 3) Boshqa holatlar: state qo'lda o'zgartirilgan bo'lsa, tegmaymiz.
  return new;
end;
$$;

revoke all on function public.submissions_sync_state() from public, anon, authenticated;

-- Mavjud bo'sh qolgan yozuvlar (agar bo'lsa) to'ldiriladi.
update public.submissions
set state = public.state_from_legacy_status(status)
where state is null;

drop trigger if exists submissions_state_bridge on public.submissions;
create trigger submissions_state_bridge
  before insert or update of status, state on public.submissions
  for each row execute function public.submissions_sync_state();

-- ---------------------------------------------------------------------------
-- 2) SECURITY DEFINER funksiyalar: qidiruv yo'li qat'iy bo'sh (''),
--    hamma jadval/funksiya to'liq nom bilan yozilgan.
-- ---------------------------------------------------------------------------
create or replace function public.leaderboard(
  p_since timestamptz default null,
  p_group_name text default null
)
returns table (
  user_id bigint,
  tg_id bigint,
  full_name text,
  group_name text,
  points numeric,
  tasks_done integer,
  self_study_done integer,
  bot_tasks_done integer,
  penalties integer,
  place integer
)
language sql
stable
security definer
set search_path = ''
as $$
  with ev as (
    select pe.user_id, pe.kind, pe.points
    from public.point_events pe
    where p_since is null or pe.created_at >= p_since
  ),
  agg as (
    select
      u.id as u_id,
      u.tg_id as u_tg_id,
      coalesce(nullif(btrim(u.full_name), ''), 'O''quvchi') as u_full_name,
      coalesce(nullif(btrim(u.group_name), ''), '—') as u_group_name,
      coalesce(sum(ev.points), 0)::numeric(8, 1) as u_points,
      (count(ev.user_id) filter (where ev.kind = 'task'))::int as u_tasks,
      (count(ev.user_id) filter (where ev.kind = 'self_study'))::int as u_self,
      (count(ev.user_id) filter (where ev.kind = 'bot_task'))::int as u_bot,
      (count(ev.user_id) filter (where ev.kind = 'penalty'))::int as u_penalties
    from public.users u
    left join ev on ev.user_id = u.id
    where u.role = 'student'
      and u.status = 'active'
      and (p_group_name is null or u.group_name = p_group_name)
    group by u.id, u.tg_id, u.full_name, u.group_name
  )
  select
    agg.u_id,
    agg.u_tg_id,
    agg.u_full_name,
    agg.u_group_name,
    agg.u_points,
    agg.u_tasks,
    agg.u_self,
    agg.u_bot,
    agg.u_penalties,
    (row_number() over (order by agg.u_points desc, agg.u_tasks desc, agg.u_full_name asc))::int
  from agg
  order by agg.u_points desc, agg.u_tasks desc, agg.u_full_name asc;
$$;

create or replace function public.apply_daily_penalties(p_day date default null)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_day date;
  v_tz text;
  v_penalty numeric(5, 1);
  v_count integer;
begin
  select s.tz, s.daily_penalty into v_tz, v_penalty
  from public.app_settings s where s.id;

  v_day := coalesce(p_day, (now() at time zone v_tz)::date);

  insert into public.point_events (user_id, kind, points, note, day)
  select u.id, 'penalty', -v_penalty, 'Kunlik vazifa bajarilmadi', v_day
  from public.users u
  where u.role = 'student'
    and u.status = 'active'
    and u.approved_at is not null
    and (u.approved_at at time zone v_tz)::date < v_day
    and exists (
      select 1 from public.tasks t
      where t.status = 'active'
        and (t.created_at at time zone v_tz)::date <= v_day
        and (
          t.kind in ('class', 'self_study')
          or (t.kind = 'personal' and t.assigned_user_id = u.id)
        )
    )
    and not exists (
      select 1
      from public.submissions s
      join public.tasks t on t.id = s.task_id
      where s.user_id = u.id
        and (s.created_at at time zone v_tz)::date = v_day
        and t.kind in ('personal', 'class', 'self_study')
        and s.status <> 'rejected'
    )
  on conflict (user_id, day) where kind = 'penalty' do nothing;

  get diagnostics v_count = row_count;

  update public.app_settings
  set last_penalty_day = greatest(coalesce(last_penalty_day, v_day), v_day),
      updated_at = now()
  where id;

  return v_count;
end;
$$;

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select p.role = 'admin' from public.profiles p where p.id = auth.uid()),
    false
  );
$$;

create or replace function public.is_staff()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select p.role in ('admin', 'teacher') from public.profiles p where p.id = auth.uid()),
    false
  );
$$;

create or replace function public.can_access_group(gid bigint)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.is_admin() or exists (
    select 1
    from public.group_members gm
    join public.profiles p on p.user_id = gm.user_id
    where gm.group_id = gid
      and p.id = auth.uid()
      and gm.role = 'teacher'
  );
$$;

create or replace function public.can_access_chat(cid bigint)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.is_admin() or exists (
    select 1
    from public.groups g
    join public.group_members gm on gm.group_id = g.id
    join public.profiles p on p.user_id = gm.user_id
    where g.chat_id = cid
      and p.id = auth.uid()
      and gm.role = 'teacher'
  );
$$;

create or replace function public.can_access_group_name(gname text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.is_admin() or exists (
    select 1
    from public.groups g
    join public.group_members gm on gm.group_id = g.id
    join public.profiles p on p.user_id = gm.user_id
    where g.title = gname
      and p.id = auth.uid()
      and gm.role = 'teacher'
  );
$$;

create or replace function public.can_access_user(uid bigint)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.is_admin() or exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.user_id = uid and p.role in ('admin', 'teacher')
  ) or exists (
    select 1
    from public.groups g
    join public.group_members t on t.group_id = g.id
    join public.profiles p on p.user_id = t.user_id
    join public.group_members s on s.group_id = g.id
    where p.id = auth.uid()
      and t.role = 'teacher'
      and s.user_id = uid
  );
$$;

create or replace function public.web_leaderboard(
  p_since timestamptz default null,
  p_group_name text default null
)
returns table (
  user_id bigint,
  tg_id bigint,
  full_name text,
  group_name text,
  points numeric,
  tasks_done integer,
  self_study_done integer,
  bot_tasks_done integer,
  penalties integer,
  place integer
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_role text;
  v_group text;
begin
  select p.role into v_role from public.profiles p where p.id = auth.uid();
  if v_role is null or v_role not in ('admin', 'teacher') then
    return;
  end if;

  if v_role = 'admin' then
    v_group := p_group_name;
  else
    if p_group_name is not null and not public.can_access_group_name(p_group_name) then
      return;
    end if;
    select g.title into v_group
    from public.groups g
    join public.group_members gm on gm.group_id = g.id
    join public.profiles p on p.user_id = gm.user_id
    where p.id = auth.uid() and gm.role = 'teacher'
    order by g.id
    limit 1;
    if v_group is null then
      return;
    end if;
    if p_group_name is not null then
      v_group := p_group_name;
    end if;
  end if;

  return query select * from public.leaderboard(p_since, v_group);
end;
$$;

create or replace function public.web_lookup_auth_user(p_email text)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select u.id from auth.users u where lower(u.email) = lower(p_email) limit 1;
$$;

create or replace function public.write_audit(
  p_action text,
  p_entity text default null,
  p_entity_id text default null,
  p_detail jsonb default '{}'::jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles%rowtype;
begin
  select * into v_profile from public.profiles where id = auth.uid();
  if v_profile.id is null then
    return;
  end if;
  insert into public.audit_log (actor_profile_id, actor_user_id, actor_role, action, entity, entity_id, detail)
  values (
    v_profile.id,
    v_profile.user_id,
    v_profile.role,
    left(coalesce(p_action, 'unknown'), 120),
    left(p_entity, 80),
    left(p_entity_id, 120),
    coalesce(p_detail, '{}'::jsonb)
  );
end;
$$;

revoke all on function public.leaderboard(timestamptz, text) from public, anon, authenticated;
grant execute on function public.leaderboard(timestamptz, text) to service_role;

revoke all on function public.apply_daily_penalties(date) from public, anon, authenticated;
grant execute on function public.apply_daily_penalties(date) to service_role;

revoke all on function public.is_admin() from public, anon, authenticated;
revoke all on function public.is_staff() from public, anon, authenticated;
revoke all on function public.can_access_group(bigint) from public, anon, authenticated;
revoke all on function public.can_access_chat(bigint) from public, anon, authenticated;
revoke all on function public.can_access_group_name(text) from public, anon, authenticated;
revoke all on function public.can_access_user(bigint) from public, anon, authenticated;
grant execute on function public.is_admin() to authenticated, service_role;
grant execute on function public.is_staff() to authenticated, service_role;
grant execute on function public.can_access_group(bigint) to authenticated, service_role;
grant execute on function public.can_access_chat(bigint) to authenticated, service_role;
grant execute on function public.can_access_group_name(text) to authenticated, service_role;
grant execute on function public.can_access_user(bigint) to authenticated, service_role;

revoke all on function public.web_leaderboard(timestamptz, text) from public, anon, authenticated;
grant execute on function public.web_leaderboard(timestamptz, text) to authenticated, service_role;

revoke all on function public.web_lookup_auth_user(text) from public, anon, authenticated;
grant execute on function public.web_lookup_auth_user(text) to service_role;

revoke all on function public.write_audit(text, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.write_audit(text, text, text, jsonb) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3) ai_status view: definer view, lekin faqat 2 xavfsiz ustun qaytaradi.
--    Faqat admin/ustoz ko'radi. error_logs, ai_usage, bot_settings ga havola yo'q.
-- ---------------------------------------------------------------------------
create or replace view public.ai_status
with (security_barrier = true, security_invoker = false) as
select
  case
    when not coalesce((select s.ai_enabled from public.app_settings s where s.id = true), true)
      then 'muammo bor'
    when coalesce(
      (select c.status = 'error' and c.created_at > now() - interval '30 minutes'
       from public.ai_checks c order by c.created_at desc limit 1),
      false
    ) then 'muammo bor'
    else 'ishlayapti'
  end::text as status,
  (select c.created_at from public.ai_checks c order by c.created_at desc limit 1) as last_checked_at
where exists (
  select 1 from public.profiles p where p.id = auth.uid() and p.role in ('admin', 'teacher')
);

comment on view public.ai_status is
  'Ustoz/admin uchun AI oddiy holati: faqat status va oxirgi tekshiruv vaqti. Ichki loglar yo''q.';

-- ---------------------------------------------------------------------------
-- 4) anon roli: hech qanday jadval/view/sequence/funksiya huquqi yo'q
--    (public_rating dan tashqari — quyida beriladi).
-- ---------------------------------------------------------------------------
revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;
revoke all on all functions in schema public from anon;

alter default privileges in schema public revoke all on tables from anon;
alter default privileges in schema public revoke all on sequences from anon;
alter default privileges in schema public revoke all on functions from anon;
-- Yangi funksiyalar PUBLIC ga ochiq bo'lmasin (anon PUBLIC orqali olmasin).
-- Kerakli huquq faqat aniq GRANT bilan beriladi.
alter default privileges in schema public revoke execute on functions from public;

-- ---------------------------------------------------------------------------
-- 5) Ommaviy reyting: faqat token bilan. Ro'yxatlash mumkin emas.
--    Qaytaradi: sarlavha, davr, guruh nomi, e'lon vaqti va nusxa qatorlari
--    (o'rin, ism F., ball, guruh). Boshqa ustunlar yo'q.
-- ---------------------------------------------------------------------------
create or replace function public.public_rating(p_token text)
returns table (
  title text,
  period_kind text,
  group_name text,
  published_at timestamptz,
  place integer,
  display_name text,
  points numeric,
  tasks_done integer
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id bigint;
  v_title text;
  v_period text;
  v_published timestamptz;
  v_group text;
begin
  if p_token is null or length(p_token) < 20 then
    return;
  end if;

  select a.id, a.title, a.period_kind, a.published_at, g.title
    into v_id, v_title, v_period, v_published, v_group
  from public.announcements a
  left join public.groups g on g.id = a.group_id
  where a.public_token = p_token
    and a.status = 'published'
    and (a.expires_at is null or a.expires_at > now());

  if v_id is null then
    return;
  end if;

  update public.announcements set views = views + 1 where id = v_id;

  return query
  select v_title, v_period, v_group, v_published,
         s.place, s.display_name, s.points, s.tasks_done
  from public.rating_snapshots s
  where s.announcement_id = v_id
  order by s.place
  limit 200;
end;
$$;

revoke all on function public.public_rating(text) from public;
grant execute on function public.public_rating(text) to anon, authenticated;

notify pgrst, 'reload schema';
