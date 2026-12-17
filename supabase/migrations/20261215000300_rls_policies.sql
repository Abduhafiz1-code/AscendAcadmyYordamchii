-- 2-bosqich: RLS siyosatlari. Rol: profiles.role (admin, teacher, student).
-- Qoida: admin hammasini ko'radi; ustoz faqat o'z guruhini; o'quvchi panel jadvallarini ko'rmaydi.
-- Service_role (bot va login) RLS dan chetlab o'tadi.
-- Qayta ishga tushirish xavfsiz (drop policy if exists / create policy).

-- ---------------------------------------------------------------------------
-- 1) Jadvallar bo'yicha huquqlar: anon hech narsani ko'rmaydi.
-- ---------------------------------------------------------------------------
revoke all on table
  public.admin_telegram_ids,
  public.groups,
  public.group_members,
  public.profiles,
  public.ai_checks,
  public.ai_usage,
  public.error_logs,
  public.ai_flags,
  public.moderation_events,
  public.rating_periods,
  public.announcements,
  public.rating_snapshots,
  public.bot_settings,
  public.audit_log,
  public.outbox
from anon, authenticated;

revoke all on table
  public.users,
  public.tasks,
  public.submissions,
  public.point_events,
  public.bot_chats,
  public.app_settings,
  public.message_templates,
  public.rating_posts
from anon, authenticated;

grant select on table
  public.profiles,
  public.groups,
  public.group_members,
  public.users,
  public.bot_chats,
  public.tasks,
  public.submissions,
  public.point_events,
  public.message_templates,
  public.app_settings,
  public.rating_posts,
  public.ai_checks,
  public.ai_usage,
  public.error_logs,
  public.ai_flags,
  public.moderation_events,
  public.rating_periods,
  public.announcements,
  public.rating_snapshots,
  public.bot_settings,
  public.audit_log,
  public.outbox,
  public.admin_telegram_ids
to authenticated;

grant insert, update, delete on table
  public.groups,
  public.group_members,
  public.tasks,
  public.submissions,
  public.message_templates,
  public.ai_flags,
  public.moderation_events,
  public.rating_periods,
  public.announcements,
  public.rating_snapshots,
  public.rating_posts
to authenticated;

grant update on table public.users, public.app_settings, public.bot_settings to authenticated;

grant usage, select on sequence
  public.groups_id_seq,
  public.group_members_id_seq,
  public.tasks_id_seq,
  public.submissions_id_seq,
  public.message_templates_id_seq,
  public.ai_flags_id_seq,
  public.moderation_events_id_seq,
  public.rating_periods_id_seq,
  public.announcements_id_seq,
  public.rating_snapshots_id_seq,
  public.rating_posts_id_seq
to authenticated;

revoke all on table public.ai_status from anon, authenticated;
grant select on table public.ai_status to authenticated;

-- ---------------------------------------------------------------------------
-- 2) profiles
-- ---------------------------------------------------------------------------
drop policy if exists profiles_select_self_or_admin on public.profiles;
create policy profiles_select_self_or_admin on public.profiles
  for select to authenticated
  using (id = auth.uid() or public.is_admin());

-- ---------------------------------------------------------------------------
-- 3) admin_telegram_ids (faqat admin ko'radi; yozish faqat service_role)
-- ---------------------------------------------------------------------------
drop policy if exists admin_ids_select_admin on public.admin_telegram_ids;
create policy admin_ids_select_admin on public.admin_telegram_ids
  for select to authenticated
  using (public.is_admin());

-- ---------------------------------------------------------------------------
-- 4) groups
-- ---------------------------------------------------------------------------
drop policy if exists groups_select on public.groups;
create policy groups_select on public.groups
  for select to authenticated
  using (public.is_admin() or public.can_access_group(id));

drop policy if exists groups_insert on public.groups;
create policy groups_insert on public.groups
  for insert to authenticated
  with check (public.is_staff());

drop policy if exists groups_update on public.groups;
create policy groups_update on public.groups
  for update to authenticated
  using (public.is_admin() or public.can_access_group(id))
  with check (public.is_admin() or public.can_access_group(id));

drop policy if exists groups_delete on public.groups;
create policy groups_delete on public.groups
  for delete to authenticated
  using (public.is_admin());

-- ---------------------------------------------------------------------------
-- 5) group_members
-- ---------------------------------------------------------------------------
drop policy if exists group_members_all on public.group_members;
create policy group_members_all on public.group_members
  for all to authenticated
  using (public.is_admin() or public.can_access_group(group_id))
  with check (public.is_admin() or public.can_access_group(group_id));

-- ---------------------------------------------------------------------------
-- 6) users
-- ---------------------------------------------------------------------------
drop policy if exists users_select on public.users;
create policy users_select on public.users
  for select to authenticated
  using (public.is_admin() or public.can_access_user(id));

drop policy if exists users_update on public.users;
create policy users_update on public.users
  for update to authenticated
  using (public.is_admin() or public.can_access_user(id))
  with check (public.is_admin() or public.can_access_user(id));

-- ---------------------------------------------------------------------------
-- 7) bot_chats (o'qish)
-- ---------------------------------------------------------------------------
drop policy if exists bot_chats_select on public.bot_chats;
create policy bot_chats_select on public.bot_chats
  for select to authenticated
  using (public.is_admin() or public.can_access_chat(chat_id));

-- ---------------------------------------------------------------------------
-- 8) tasks
-- ---------------------------------------------------------------------------
drop policy if exists tasks_select on public.tasks;
create policy tasks_select on public.tasks
  for select to authenticated
  using (
    public.is_admin()
    or (chat_id is not null and public.can_access_chat(chat_id))
  );

drop policy if exists tasks_insert on public.tasks;
create policy tasks_insert on public.tasks
  for insert to authenticated
  with check (
    public.is_admin()
    or (chat_id is not null and public.can_access_chat(chat_id))
  );

drop policy if exists tasks_update on public.tasks;
create policy tasks_update on public.tasks
  for update to authenticated
  using (
    public.is_admin()
    or (chat_id is not null and public.can_access_chat(chat_id))
  )
  with check (
    public.is_admin()
    or (chat_id is not null and public.can_access_chat(chat_id))
  );

drop policy if exists tasks_delete on public.tasks;
create policy tasks_delete on public.tasks
  for delete to authenticated
  using (public.is_admin());

-- ---------------------------------------------------------------------------
-- 9) submissions va point_events
-- ---------------------------------------------------------------------------
drop policy if exists submissions_select on public.submissions;
create policy submissions_select on public.submissions
  for select to authenticated
  using (public.is_admin() or public.can_access_user(user_id));

drop policy if exists submissions_insert on public.submissions;
create policy submissions_insert on public.submissions
  for insert to authenticated
  with check (public.is_admin() or public.can_access_user(user_id));

drop policy if exists submissions_update on public.submissions;
create policy submissions_update on public.submissions
  for update to authenticated
  using (public.is_admin() or public.can_access_user(user_id))
  with check (public.is_admin() or public.can_access_user(user_id));

drop policy if exists point_events_select on public.point_events;
create policy point_events_select on public.point_events
  for select to authenticated
  using (public.is_admin() or public.can_access_user(user_id));

-- ---------------------------------------------------------------------------
-- 10) app_settings va message_templates
-- ---------------------------------------------------------------------------
drop policy if exists app_settings_select on public.app_settings;
create policy app_settings_select on public.app_settings
  for select to authenticated
  using (public.is_staff());

drop policy if exists app_settings_update on public.app_settings;
create policy app_settings_update on public.app_settings
  for update to authenticated
  using (public.is_admin())
  with check (public.is_admin());

drop policy if exists message_templates_select on public.message_templates;
create policy message_templates_select on public.message_templates
  for select to authenticated
  using (
    public.is_admin()
    or (chat_id is null and public.is_staff())
    or (chat_id is not null and public.can_access_chat(chat_id))
  );

drop policy if exists message_templates_insert on public.message_templates;
create policy message_templates_insert on public.message_templates
  for insert to authenticated
  with check (
    public.is_admin()
    or (chat_id is not null and public.can_access_chat(chat_id))
  );

drop policy if exists message_templates_update on public.message_templates;
create policy message_templates_update on public.message_templates
  for update to authenticated
  using (
    public.is_admin()
    or (chat_id is not null and public.can_access_chat(chat_id))
  )
  with check (
    public.is_admin()
    or (chat_id is not null and public.can_access_chat(chat_id))
  );

drop policy if exists message_templates_delete on public.message_templates;
create policy message_templates_delete on public.message_templates
  for delete to authenticated
  using (
    public.is_admin()
    or (chat_id is not null and public.can_access_chat(chat_id))
  );

-- ---------------------------------------------------------------------------
-- 11) rating_posts (eski jadval; o'qish va e'lon qilish)
-- ---------------------------------------------------------------------------
drop policy if exists rating_posts_select on public.rating_posts;
create policy rating_posts_select on public.rating_posts
  for select to authenticated
  using (
    public.is_admin()
    or (group_name is not null and public.can_access_group_name(group_name))
  );

drop policy if exists rating_posts_insert on public.rating_posts;
create policy rating_posts_insert on public.rating_posts
  for insert to authenticated
  with check (
    public.is_admin()
    or (group_name is not null and public.can_access_group_name(group_name))
  );

drop policy if exists rating_posts_update on public.rating_posts;
create policy rating_posts_update on public.rating_posts
  for update to authenticated
  using (
    public.is_admin()
    or (group_name is not null and public.can_access_group_name(group_name))
  )
  with check (
    public.is_admin()
    or (group_name is not null and public.can_access_group_name(group_name))
  );

-- ---------------------------------------------------------------------------
-- 12) AI va xatolar: faqat admin. Ustoz hech narsani ko'rmaydi.
-- ---------------------------------------------------------------------------
drop policy if exists ai_checks_select_admin on public.ai_checks;
create policy ai_checks_select_admin on public.ai_checks
  for select to authenticated
  using (public.is_admin());

drop policy if exists ai_usage_select_admin on public.ai_usage;
create policy ai_usage_select_admin on public.ai_usage
  for select to authenticated
  using (public.is_admin());

drop policy if exists error_logs_select_admin on public.error_logs;
create policy error_logs_select_admin on public.error_logs
  for select to authenticated
  using (public.is_admin());

drop policy if exists ai_flags_select on public.ai_flags;
create policy ai_flags_select on public.ai_flags
  for select to authenticated
  using (
    public.is_admin()
    or (group_id is not null and public.can_access_group(group_id))
  );

drop policy if exists ai_flags_insert on public.ai_flags;
create policy ai_flags_insert on public.ai_flags
  for insert to authenticated
  with check (
    public.is_admin()
    or (group_id is not null and public.can_access_group(group_id))
  );

drop policy if exists ai_flags_update on public.ai_flags;
create policy ai_flags_update on public.ai_flags
  for update to authenticated
  using (
    public.is_admin()
    or (group_id is not null and public.can_access_group(group_id))
  )
  with check (
    public.is_admin()
    or (group_id is not null and public.can_access_group(group_id))
  );

-- ---------------------------------------------------------------------------
-- 13) moderation_events
-- ---------------------------------------------------------------------------
drop policy if exists moderation_events_select on public.moderation_events;
create policy moderation_events_select on public.moderation_events
  for select to authenticated
  using (
    public.is_admin()
    or (group_id is not null and public.can_access_group(group_id))
  );

drop policy if exists moderation_events_insert on public.moderation_events;
create policy moderation_events_insert on public.moderation_events
  for insert to authenticated
  with check (
    public.is_admin()
    or (group_id is not null and public.can_access_group(group_id))
  );

drop policy if exists moderation_events_update on public.moderation_events;
create policy moderation_events_update on public.moderation_events
  for update to authenticated
  using (
    public.is_admin()
    or (group_id is not null and public.can_access_group(group_id))
  )
  with check (
    public.is_admin()
    or (group_id is not null and public.can_access_group(group_id))
  );

-- ---------------------------------------------------------------------------
-- 14) rating_periods
-- ---------------------------------------------------------------------------
drop policy if exists rating_periods_all on public.rating_periods;
create policy rating_periods_all on public.rating_periods
  for all to authenticated
  using (
    public.is_admin()
    or (group_id is not null and public.can_access_group(group_id))
  )
  with check (
    public.is_admin()
    or (group_id is not null and public.can_access_group(group_id))
  );

-- ---------------------------------------------------------------------------
-- 15) announcements va rating_snapshots
-- ---------------------------------------------------------------------------
drop policy if exists announcements_select on public.announcements;
create policy announcements_select on public.announcements
  for select to authenticated
  using (
    public.is_admin()
    or (group_id is not null and public.can_access_group(group_id))
  );

drop policy if exists announcements_insert on public.announcements;
create policy announcements_insert on public.announcements
  for insert to authenticated
  with check (
    public.is_admin()
    or (group_id is not null and public.can_access_group(group_id))
  );

drop policy if exists announcements_update on public.announcements;
create policy announcements_update on public.announcements
  for update to authenticated
  using (
    public.is_admin()
    or (group_id is not null and public.can_access_group(group_id))
  )
  with check (
    public.is_admin()
    or (group_id is not null and public.can_access_group(group_id))
  );

drop policy if exists announcements_delete_admin on public.announcements;
create policy announcements_delete_admin on public.announcements
  for delete to authenticated
  using (public.is_admin());

drop policy if exists rating_snapshots_select on public.rating_snapshots;
create policy rating_snapshots_select on public.rating_snapshots
  for select to authenticated
  using (
    exists (
      select 1 from public.announcements a
      where a.id = announcement_id
        and (public.is_admin() or (a.group_id is not null and public.can_access_group(a.group_id)))
    )
  );

drop policy if exists rating_snapshots_insert on public.rating_snapshots;
create policy rating_snapshots_insert on public.rating_snapshots
  for insert to authenticated
  with check (
    exists (
      select 1 from public.announcements a
      where a.id = announcement_id
        and (public.is_admin() or (a.group_id is not null and public.can_access_group(a.group_id)))
    )
  );

-- ---------------------------------------------------------------------------
-- 16) bot_settings, audit_log, outbox
-- ---------------------------------------------------------------------------
drop policy if exists bot_settings_select_admin on public.bot_settings;
create policy bot_settings_select_admin on public.bot_settings
  for select to authenticated
  using (public.is_admin());

drop policy if exists bot_settings_update_admin on public.bot_settings;
create policy bot_settings_update_admin on public.bot_settings
  for update to authenticated
  using (public.is_admin())
  with check (public.is_admin());

drop policy if exists audit_log_select_admin on public.audit_log;
create policy audit_log_select_admin on public.audit_log
  for select to authenticated
  using (public.is_admin());

drop policy if exists outbox_select_admin on public.outbox;
create policy outbox_select_admin on public.outbox
  for select to authenticated
  using (public.is_admin());

-- ---------------------------------------------------------------------------
-- 17) web_login_codes: RLS yoqilgan, policy yo'q — faqat service_role.
-- ---------------------------------------------------------------------------
alter table public.web_login_codes enable row level security;
alter table public.message_templates enable row level security;
alter table public.rating_posts enable row level security;

notify pgrst, 'reload schema';
