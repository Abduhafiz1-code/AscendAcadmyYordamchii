-- 0.1) `processed_updates` sxemasini kod bilan moslashtirish.
-- Haqiqiy log xatosi: "Could not find the 'status' column of 'processed_updates'
-- in the schema cache" — kodda ustun ishlatilgan, bazada yo'q edi.
-- Bu fayl qayta ishga tushirilganda ham xato bermaydi.

alter table public.processed_updates
  add column if not exists status text;

update public.processed_updates set status = 'done' where status is null;

alter table public.processed_updates alter column status set default 'processing';
alter table public.processed_updates alter column status set not null;

alter table public.processed_updates add column if not exists claimed_at timestamptz;

-- 1.3) Bir update ko'pi bilan 3 marta uriniladi; keyin 'failed' bo'lib adminga xabar boradi.
alter table public.processed_updates
  add column if not exists attempts integer not null default 0;
alter table public.processed_updates add column if not exists failed_at timestamptz;
alter table public.processed_updates add column if not exists last_error text;

alter table public.processed_updates drop constraint if exists processed_updates_status_check;
alter table public.processed_updates
  add constraint processed_updates_status_check
  check (status in ('processing', 'done', 'failed'));

create index if not exists processed_updates_status_idx
  on public.processed_updates (status, claimed_at);

-- 2) Guruh superguruhga aylanganda va bot chiqarilganda holatni yozish uchun.
alter table if exists public.bot_chats
  add column if not exists active boolean not null default true;
alter table if exists public.bot_chats
  add column if not exists migrated_from bigint;

create index if not exists bot_chats_active_idx on public.bot_chats (active);

-- PostgREST sxema keshini yangilash: aks holda kod yangi ustunlarni ko'rmaydi.
notify pgrst, 'reload schema';
