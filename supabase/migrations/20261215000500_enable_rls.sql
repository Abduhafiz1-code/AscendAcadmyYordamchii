-- 20261215000500: enable Row Level Security on ALL public tables.
--
-- Reason: tables created in 20261215 migrations (groups, group_members, profiles,
-- admin_telegram_ids, ai_checks, ai_usage, error_logs, ai_flags, moderation_events,
-- rating_periods, announcements, rating_snapshots, bot_settings, audit_log, outbox)
-- and older tables bot_chats, chat_members, telegram_media_group_items had policies
-- or grants, but RLS was never enabled. Without RLS, policies are ignored and
-- authenticated users can see all rows.
--
-- Safe to run again.

do $$
declare
  r record;
begin
  for r in
    select c.relname
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relkind in ('r', 'p')
    order by c.relname
  loop
    execute format('alter table public.%I enable row level security', r.relname);
  end loop;
end;
$$;

notify pgrst, 'reload schema';
