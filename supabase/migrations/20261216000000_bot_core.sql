-- 3a bosqich: bot yadrosi uchun baza tayyorgarligi.
-- Faqat qo'shuvchi (additive). Eski jadvallar/ustunlar o'chirilmaydi.
-- Ishlatish: foydalanuvchi lokal bazada `supabase db reset` qilgach qo'llanadi.

-- ---------------------------------------------------------------------------
-- 1) Per-student kunlik AI limiti hisobi.
--    Bot service_role bilan yozadi; panelda faqat admin ko'radi.
-- ---------------------------------------------------------------------------
create table if not exists public.ai_daily_usage (
  user_id bigint not null references public.users (id) on delete cascade,
  day date not null,
  count integer not null default 0 check (count >= 0),
  updated_at timestamptz not null default now(),
  primary key (user_id, day)
);

alter table public.ai_daily_usage enable row level security;

revoke all on table public.ai_daily_usage from anon, authenticated;
grant select on table public.ai_daily_usage to authenticated;

drop policy if exists ai_daily_usage_select_admin on public.ai_daily_usage;
create policy ai_daily_usage_select_admin on public.ai_daily_usage
  for select to authenticated
  using (public.is_admin());

-- ---------------------------------------------------------------------------
-- 2) bot_settings: AI modeli va kunlik limit (kodda qattiq yozilmaydi).
--    `model: null` => app_settings.ai_model ishlatiladi (eski sozlama bilan mos).
--    `enabled: false` yoki app_settings.ai_enabled = false => kill switch.
--    `group_guard` 2-bosqichda allaqachon qo'shilgan.
-- ---------------------------------------------------------------------------
insert into public.bot_settings (key, value) values
  ('ai', '{"enabled": true, "model": null, "daily_limit_per_student": 20}'::jsonb)
on conflict (key) do nothing;

-- ---------------------------------------------------------------------------
-- 3) leaderboard: admin-o'quvchi qo'shiladi, ustoz chiqmaydi.
--    Oddiy o'quvchilar natijasi avvalgidek qoladi.
--    Admin-o'quvchi = users.role='admin' + group_members.role='admin_student'
--    + group_members.rating_included = true. Yangi `is_admin` ustuni qo'shiladi.
-- ---------------------------------------------------------------------------
drop function if exists public.web_leaderboard(timestamptz, text);
drop function if exists public.leaderboard(timestamptz, text);

create function public.leaderboard(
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
  place integer,
  is_admin boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  with ev as (
    -- Uzrli (excused) javobga tegishli ball yozuvlari reytingga hisoblanmaydi.
    select pe.user_id, pe.kind, pe.points
    from public.point_events pe
    left join public.submissions s on s.id = pe.submission_id
    where (p_since is null or pe.created_at >= p_since)
      and s.state is distinct from 'uzrli'
  ),
  people as (
    -- Oddiy o'quvchilar: avvalgidek (users.role = 'student', users.group_name).
    select
      u.id as u_id,
      u.tg_id as u_tg_id,
      u.full_name as u_full_name,
      u.group_name as u_group_name,
      false as u_is_admin
    from public.users u
    where u.role = 'student'
      and u.status = 'active'

    union all

    -- Admin-o'quvchi: group_members orqali, faqat rating_included.
    -- Bir admin bir nechta guruh a'zosi bo'lsa, bitta qator olinadi:
    -- avval users.group_name ga mos guruh, keyin eng kichik guruh ID.
    select
      x.u_id,
      x.u_tg_id,
      x.u_full_name,
      x.u_group_name,
      true as u_is_admin
    from (
      select distinct on (u.id)
        u.id as u_id,
        u.tg_id as u_tg_id,
        u.full_name as u_full_name,
        coalesce(nullif(btrim(g.title), ''), nullif(btrim(u.group_name), '')) as u_group_name
      from public.users u
      join public.group_members gm
        on gm.user_id = u.id
       and gm.role = 'admin_student'
       and gm.rating_included
      join public.groups g on g.id = gm.group_id
      where u.role = 'admin'
        and u.status = 'active'
      order by u.id, (g.title = u.group_name) desc nulls last, g.id
    ) x
  ),
  agg as (
    select
      p.u_id,
      p.u_tg_id,
      coalesce(nullif(btrim(p.u_full_name), ''), 'O''quvchi') as u_full_name,
      coalesce(nullif(btrim(p.u_group_name), ''), '—') as u_group_name,
      p.u_is_admin,
      coalesce(sum(ev.points), 0)::numeric(8, 1) as u_points,
      (count(ev.user_id) filter (where ev.kind = 'task'))::int as u_tasks,
      (count(ev.user_id) filter (where ev.kind = 'self_study'))::int as u_self,
      (count(ev.user_id) filter (where ev.kind = 'bot_task'))::int as u_bot,
      (count(ev.user_id) filter (where ev.kind = 'penalty'))::int as u_penalties
    from people p
    left join ev on ev.user_id = p.u_id
    where p_group_name is null or p.u_group_name = p_group_name
    group by p.u_id, p.u_tg_id, p.u_full_name, p.u_group_name, p.u_is_admin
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
    (row_number() over (
      order by agg.u_points desc, agg.u_tasks desc, agg.u_full_name asc
    ))::int,
    agg.u_is_admin
  from agg
  order by agg.u_points desc, agg.u_tasks desc, agg.u_full_name asc;
$$;

revoke all on function public.leaderboard(timestamptz, text) from public, anon, authenticated;
grant execute on function public.leaderboard(timestamptz, text) to service_role;

create function public.web_leaderboard(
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
  place integer,
  is_admin boolean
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

revoke all on function public.web_leaderboard(timestamptz, text) from public, anon, authenticated;
grant execute on function public.web_leaderboard(timestamptz, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4) apply_daily_penalties: admin-o'quvchi ham jarimaga tortiladi
--    (guruh a'zosi, admin_student, rating_included = true).
--    Oddiy o'quvchilar uchun mantiq avvalgidek.
-- ---------------------------------------------------------------------------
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
  select x.id, 'penalty', -v_penalty, 'Kunlik vazifa bajarilmadi', v_day
  from (
    -- Oddiy o'quvchilar: avvalgidek.
    select u.id, u.approved_at
    from public.users u
    where u.role = 'student'
      and u.status = 'active'

    union

    -- Admin-o'quvchi: rating_included bo'lsa.
    select u.id, u.approved_at
    from public.users u
    join public.group_members gm
      on gm.user_id = u.id
     and gm.role = 'admin_student'
     and gm.rating_included
    join public.groups g on g.id = gm.group_id
    where u.role = 'admin'
      and u.status = 'active'
  ) x
  where x.approved_at is not null
    and (x.approved_at at time zone v_tz)::date < v_day
    and exists (
      select 1 from public.tasks t
      where t.status = 'active'
        and (t.created_at at time zone v_tz)::date <= v_day
        and (
          t.kind in ('class', 'self_study')
          or (t.kind = 'personal' and t.assigned_user_id = x.id)
        )
    )
    and not exists (
      select 1
      from public.submissions s
      join public.tasks t on t.id = s.task_id
      where s.user_id = x.id
        and (s.created_at at time zone v_tz)::date = v_day
        and t.kind in ('personal', 'class', 'self_study')
        and s.status <> 'rejected'
    )
    -- Uzrli o'quvchi jarimaga tortilmaydi (uzrli yozuv shu kunga tegishli bo'lsa).
    and not exists (
      select 1
      from public.submissions su
      join public.tasks tu on tu.id = su.task_id
      where su.user_id = x.id
        and su.state = 'uzrli'
        and (
          (su.created_at at time zone v_tz)::date = v_day
          or (tu.due_at is not null and (tu.due_at at time zone v_tz)::date = v_day)
        )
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

revoke all on function public.apply_daily_penalties(date) from public, anon, authenticated;
grant execute on function public.apply_daily_penalties(date) to service_role;

-- ---------------------------------------------------------------------------
-- 5) Bridge trigger qo'rig'i: status-only o'zgarishda muhim state yo'qolmasin.
--    - kechikdi + status 'topshirildi'ga mos o'zgarish => kechikdi qoladi.
--    - kechikdi + status ai_graded/graded => tekshirildi (yakuniy baho).
--    - uzrli + har qanday status-only o'zgarish => uzrli qoladi.
--    - bajarilmadi + status 'topshirildi'ga mos o'zgarish => bajarilmadi qoladi.
--    Bot state va status ni birga yozsa, state o'zgargani uchun trigger tegmadi.
-- ---------------------------------------------------------------------------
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

  -- 2) UPDATE: status o'zgargan, state shu so'rovda o'zgarmagan => status'dan qayta hisobla.
  if tg_op = 'UPDATE'
     and new.status is distinct from old.status
     and new.state is not distinct from old.state then
    v_state := public.state_from_legacy_status(new.status);
    if v_state is not null then
      if old.state = 'uzrli' then
        -- Uzrli qo'lda bekor qilinmaguncha saqlanadi.
        null;
      elsif old.state = 'kechikdi' and v_state = 'topshirildi' then
        -- Kechikish saqlanadi (pending -> pending_ai/manual).
        null;
      elsif old.state = 'bajarilmadi' and v_state = 'topshirildi' then
        -- Bajarilmadi holati status-only o'zgarishda orqaga qaytmaydi.
        null;
      else
        new.state := v_state;
      end if;
    end if;
  end if;

  return new;
end;
$$;

revoke all on function public.submissions_sync_state() from public, anon, authenticated;

notify pgrst, 'reload schema';
