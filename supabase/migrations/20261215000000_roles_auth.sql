-- 2-bosqich: rollar, profillar, guruhlar va Supabase Auth bog'lanishi.
-- Faqat qo'shuvchi (additive). Eski jadvallar o'chirilmaydi, eski ustunlar o'zgartirilmaydi.
-- Qayta ishga tushirish xavfsiz (if not exists / create or replace / on conflict).

-- ---------------------------------------------------------------------------
-- 1) Admin Telegram ID lari ro'yxati (env ADMIN_TELEGRAM_IDS bilan birga ishlatiladi).
-- ---------------------------------------------------------------------------
create table if not exists public.admin_telegram_ids (
  tg_id bigint primary key,
  note text,
  added_by uuid,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- 2) Guruhlar va a'zolik.
-- ---------------------------------------------------------------------------
create table if not exists public.groups (
  id bigserial primary key,
  chat_id bigint unique,
  title text not null,
  active boolean not null default true,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists groups_title_idx on public.groups (title);

create table if not exists public.group_members (
  id bigserial primary key,
  group_id bigint not null references public.groups (id) on delete cascade,
  user_id bigint not null references public.users (id) on delete cascade,
  role text not null check (role in ('teacher', 'student', 'admin_student')),
  rating_included boolean not null default true,
  joined_at timestamptz not null default now(),
  unique (group_id, user_id)
);

create index if not exists group_members_user_idx on public.group_members (user_id);
create index if not exists group_members_group_idx on public.group_members (group_id);

-- ---------------------------------------------------------------------------
-- 3) Profillar: auth.users(id) ↔ users(id).
-- ---------------------------------------------------------------------------
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  user_id bigint not null unique references public.users (id) on delete cascade,
  role text not null check (role in ('admin', 'teacher', 'student')),
  telegram_id bigint not null unique,
  full_name text,
  username text,
  group_id bigint references public.groups (id) on delete set null,
  rating_included boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists profiles_role_idx on public.profiles (role);
create index if not exists profiles_group_idx on public.profiles (group_id);

-- ---------------------------------------------------------------------------
-- 4) Mavjud ma'lumotni ko'chirish (yangi jadvallarga, eski jadval o'zgarmaydi).
-- ---------------------------------------------------------------------------
insert into public.groups (chat_id, title, active, updated_at)
select
  bc.chat_id,
  coalesce(nullif(btrim(bc.title), ''), 'Chat ' || bc.chat_id),
  coalesce(bc.active, true),
  coalesce(bc.linked_at, now())
from public.bot_chats bc
where bc.chat_id is not null
on conflict (chat_id) do nothing;

insert into public.group_members (group_id, user_id, role)
select
  g.id,
  u.id,
  case when u.role = 'teacher' then 'teacher' else 'student' end
from public.users u
join public.groups g on g.title = u.group_name
where u.role in ('teacher', 'student')
on conflict (group_id, user_id) do nothing;

-- ---------------------------------------------------------------------------
-- 5) RLS yordamchi funksiyalari. Faqat o'qish; auth.uid() bo'yicha ishlaydi.
-- ---------------------------------------------------------------------------
create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public, auth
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
set search_path = public, auth
as $$
  select coalesce(
    (select p.role in ('admin', 'teacher') from public.profiles p where p.id = auth.uid()),
    false
  );
$$;

-- Ustoz faqat o'zi ustoz bo'lgan guruhga kira oladi; admin hammasiga.
create or replace function public.can_access_group(gid bigint)
returns boolean
language sql
stable
security definer
set search_path = public, auth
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
set search_path = public, auth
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
set search_path = public, auth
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

-- Admin hamma foydalanuvchini; ustoz o'z guruhidagi o'quvchilarni va o'zini ko'radi.
create or replace function public.can_access_user(uid bigint)
returns boolean
language sql
stable
security definer
set search_path = public, auth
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

-- ---------------------------------------------------------------------------
-- 6) Panel uchun reyting: rol tekshiruvi ichida. Ustoz faqat o'z guruhini oladi.
-- ---------------------------------------------------------------------------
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
set search_path = public, auth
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
    -- Ustoz faqat o'z guruhini so'ray oladi. Guruh berilmasa — birinchi o'z guruhi.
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

revoke all on function public.web_leaderboard(timestamptz, text) from public, anon;
grant execute on function public.web_leaderboard(timestamptz, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 7) Email bo'yicha Auth foydalanuvchisini topish. Faqat service_role uchun:
--    eski (egasiz qolgan) Auth foydalanuvchisini topib o'chirish uchun.
-- ---------------------------------------------------------------------------
create or replace function public.web_lookup_auth_user(p_email text)
returns uuid
language sql
stable
security definer
set search_path = auth, public
as $$
  select u.id from auth.users u where lower(u.email) = lower(p_email) limit 1;
$$;

revoke all on function public.web_lookup_auth_user(text) from public, anon, authenticated;
grant execute on function public.web_lookup_auth_user(text) to service_role;

notify pgrst, 'reload schema';
