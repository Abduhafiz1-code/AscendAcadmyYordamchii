# Bot yadrosi (`supabase/functions/`)

Telegram bot Supabase Edge Functions da ishlaydi. Til: Deno / TypeScript.

```
supabase/functions/
  telegram/index.ts   # Telegram webhook
  worker/index.ts     # Cron: eslatma, hisobot, jarima, haftalik reyting, AI navbat
  web/index.ts        # Web panel API
  _shared/            # Umumiy modullar: AI, baza, Telegram, matnlar, mantiq
```

## Nima qiladi

- Ustoz tashlagan vazifani guruhdan qabul qiladi.
- O'quvchi javobini (matn, rasm, ovoz, fayl) qabul qiladi va AI bilan tekshiradi.
- Natijani shaxsiy chatga yuboradi; guruhda faqat reaksiya qo'yadi.
- Muddat eslatmasi, kech topshirilgan ishlar hisoboti, kunlik jarima.
- Haftalik reyting rasmi va e'loni.
- Ixtiyoriy vazifa, "birgalikda o'qish" skrinshotini tekshirish.

## O'rnatish

```bash
cd <loyiha ildizi>
npm install
cp .env.example .env   # qiymatlarni to'ldiring
npx supabase link --project-ref <project-ref>
npx supabase secrets set --env-file .env
```

## Deploy

```bash
npx supabase db push
npx supabase functions deploy telegram --no-verify-jwt
npx supabase functions deploy worker --no-verify-jwt
npx supabase functions deploy web --no-verify-jwt
bash scripts/setup_bot.sh
```

Yoki bitta buyruq bilan: `bash scripts/deploy.sh`.

Cron: `supabase/cron.sql` dagi izohlarga qarang (Vault + pg_cron).

## Tekshiruv

```bash
npm run check   # deno check: telegram, worker, web
npm test        # deno test: supabase/tests
```

Botda `/health` yuboring: sxema, kalitlar, webhook, AI provayderlar va guruhlarda bot adminligi ko'rinadi.

## Buyruqlar

- **O'quvchi:** `/start` `/natijam` `/vazifalarim` `/reyting` `/hafta` `/vazifa` `/birgalikda` `/fikr` `/qoidalar` `/savol` `/yordam`
- **Ustoz:** `/vazifalar` `/navbat` `/stat` `/bolimlar` `/profil` `/bolim` `/settopic` `/yonalish` `/vazifa` `/oquvchilar` `/bahola` `/muddat` `/hisobot` `/yopish` `/ochirish` `/reyting` `/ustoz_taklif`
- **Admin:** `/admin_qosh` `/adminlikdan_chiqish` `/health` `/ball`

Batafsil: loyiha ildizidagi `README.md` va `docs/ARCHITECTURE.md`.
