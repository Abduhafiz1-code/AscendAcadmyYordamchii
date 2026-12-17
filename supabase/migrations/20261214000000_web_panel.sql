-- Web boshqaruv paneli: kirish kodlari, xabar shablonlari va e'lon qilingan reytinglar.
-- Qayta ishga tushirish xavfsiz (if not exists).

-- 1) Telegram orqali bir martalik kirish kodi (6 xona, 10 daqiqa).
create table if not exists public.web_login_codes (
  id bigserial primary key,
  tg_id bigint not null,
  code_hash text not null,
  attempts integer not null default 0,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists web_login_codes_tg_idx
  on public.web_login_codes (tg_id, created_at desc);

-- 2) Ustoz tahrirlaydigan xabar matnlari. chat_id null => umumiy (hamma guruh).
create table if not exists public.message_templates (
  id bigserial primary key,
  key text not null,
  chat_id bigint,
  title text not null,
  body text not null,
  updated_by bigint references public.users (id) on delete set null,
  updated_at timestamptz not null default now()
);

create unique index if not exists message_templates_key_chat_uidx
  on public.message_templates (key, coalesce(chat_id, 0));

-- Standart matnlar (mavjud bo'lsa tegmaydi).
insert into public.message_templates (key, title, body) values
  ('conflict', 'O''quvchilar janjal qilsa',
   '{{name}}, guruhda hurmat saqlang. Bahsni davom ettirsangiz, ustozi bilan gaplashamiz.

Savolingiz bo''lsa — shaxsiy chatga yozing.'),
  ('missed_task', 'Vazifa qilmagan o''quvchiga',
   '⏰ {{name}}, «{{title}}» vazifasini hali topshirmadingiz.

Guruh: {{group}}. Ball: {{points}}. Vaqt bo''lsa — bugun yuboring.'),
  ('overdue', 'Muddat o''tib ketganda',
   '⌛ {{name}}, «{{title}}» vazifasining muddati {{hours}} soat oldin tugadi.

Javobingiz ustozga qo''lda tekshirishga yuborildi.'),
  ('reminder', 'Muddat tugashidan oldin eslatma',
   '⏰ «{{title}}» vazifasiga {{hours}} soat qoldi.

⏳ Hali topshirmaganlar ({{count}}): {{names}}'),
  ('rating_announce', 'Reyting e''loni',
   '🏆 <b>{{title}}</b>

{{period}} natijalari e''lon qilindi. To''liq reytingni ko''ring:
{{link}}'),
  ('resubmit', 'Qayta topshirish so''rovi',
   '{{name}}, «{{title}}» javobini qayta yuboring.

Sabab: {{reason}}.')
on conflict do nothing;

-- 3) E'lon qilingan reyting: ommaviy havola va natija nusxasi.
create table if not exists public.rating_posts (
  id bigserial primary key,
  slug text not null unique,
  title text not null,
  period text not null default 'week' check (period in ('week', 'month', 'all')),
  group_name text,
  data jsonb not null default '[]'::jsonb,
  announced_at timestamptz,
  published_by bigint references public.users (id) on delete set null,
  published_at timestamptz not null default now()
);

create index if not exists rating_posts_published_idx
  on public.rating_posts (published_at desc);

alter table public.web_login_codes enable row level security;
alter table public.message_templates enable row level security;
alter table public.rating_posts enable row level security;

revoke all on table public.web_login_codes from anon, authenticated;
revoke all on table public.message_templates from anon, authenticated;
revoke all on table public.rating_posts from anon, authenticated;

notify pgrst, 'reload schema';
