-- 1) Update dedup: ikki bosqichli holat.
--    Ilgari update ishlanishdan OLDIN "ko'rildi" deb belgilanardi; funksiya o'rtada yiqilsa
--    Telegram qayta yuborgan update "dublikat" bo'lib tashlanardi va javob yo'qolardi.
--    Endi 'processing' → 'done'; xato bo'lsa yozuv o'chiriladi (qayta ishlanadi).
alter table public.processed_updates
  add column if not exists status text not null default 'done';

alter table public.processed_updates
  add column if not exists claimed_at timestamptz;

alter table public.processed_updates
  alter column status set default 'processing';

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'processed_updates_status_check'
  ) then
    alter table public.processed_updates
      add constraint processed_updates_status_check
      check (status in ('processing', 'done'));
  end if;
end $$;

create index if not exists processed_updates_status_idx
  on public.processed_updates (status, claimed_at);

-- 2) AI ishonch chegarasi: shundan past ishonchda javob ustozga qo'lda tekshirishga ketadi.
alter table public.app_settings
  add column if not exists ai_min_confidence numeric(4, 2) not null default 0.55
  check (ai_min_confidence between 0 and 1);

comment on column public.app_settings.ai_min_confidence is
  'AI bahosiga avtomatik ishonish uchun minimal ishonch (0–1). Past bo''lsa ustoz tekshiradi.';
