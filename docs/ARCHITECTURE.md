# Ascend Academy — arxitektura

## Papka tuzilmasi

```
/
  supabase/
    functions/
      telegram/        # Telegram webhook (Deno/TypeScript Edge Function)
      worker/          # Cron: eslatma, hisobot, jarima, haftalik reyting, AI navbat
      web/             # Web panel API (Deno/TypeScript Edge Function)
      _shared/         # Bot va web ishlatadigan umumiy modullar (AI, baza, Telegram, mantiq)
    migrations/        # Faqat qo'shuvchi migratsiyalar (yangi fayl; eskisi tahrirlanmaydi)
    tests/             # Deno testlar
    config.toml        # Edge Functions sozlamalari (verify_jwt = false)
    cron.sql           # pg_cron: worker chaqiruvlari
  web/                 # Vue 3 + Vite panel. MUSTAQIL: o'z package.json, o'z build'i
    src/
    index.html
    package.json
    vite.config.js
    .env.example
  scripts/             # deploy.sh, setup_bot.sh, schema_check.ts, gen_onboarding.py
  docs/                # ARCHITECTURE.md, DECISIONS.md
  legacy/              # Eski Python bot (faqat tarix uchun, tegmaymiz)
  assets/              # Onboarding rasmlari
  .env.example         # Faqat kalit nomlari, qiymatsiz
  deno.json
  package.json         # Bot va web API tekshiruvlari (check, test, deploy yordamchilari)
  README.md
```

### Bot qayerda

TZ dagi `bot/` papkasi rolini `supabase/functions/` bajaradi:

- `supabase/functions/telegram/index.ts` — Telegram webhook.
- `supabase/functions/worker/index.ts` — cron vazifalari.
- `supabase/functions/_shared/` — bot yadrosi.
- Bot kodi **joyida qoladi**: Supabase Edge Functions deploy'i shu papkaga bog'liq.

### Web mustaqilligi

- `web/` bot kodini import qilmaydi va `supabase/functions/` ga havola qilmaydi.
- `web/` ni yasash: `cd web && npm install && npm run build` → `web/dist/`.
- Umumiy narsa faqat Supabase bazasi va `functions/web` API si.

## Uchta qism

| Qism | Joy | Vazifa |
|---|---|---|
| Telegram bot | `telegram` + `worker` + `_shared` | Guruhda vazifa, javob, AI tekshiruv, eslatma, reyting |
| Panel API | `functions/web` | Kirish kodi, panel ma'lumotlari, reyting e'lon qilish |
| Panel sahifasi | `web/` | Vue 3 interfeys (admin va ustoz) |

## Ma'lumot oqimi

1. **O'quvchi** guruhda javob yuboradi → Telegram → `telegram` funksiyasi → `submissions` jadvali → AI tekshiruv → natija shaxsiy chatga.
2. **Ustoz yoki admin** panelga Telegram ID yozadi → `functions/web` bot orqali 6 xonali kod yuboradi → kod tasdiqlangach Supabase Auth sessiyasi beriladi → panel `Authorization` sarlavhasida shu sessiya tokenini yuboradi → API so'rovni tekshiradi, RLS ishlaydi.
3. **Cron** → `worker` funksiyasi → muddat eslatmasi, hisobot, kunlik jarima, haftalik reyting.
4. **Reyting e'loni** → `rating_snapshots` ga o'zgarmas nusxa → havola tegishli guruhlarga yuboriladi → ochiq sahifa `#/r/<token>`.

## Vaqt zonasi

- Baza: `timestamptz` (UTC).
- Ko'rsatish: `Asia/Tashkent` (UTC+5).

## Muhim qoidalar

- `service_role` kaliti faqat serverda (Edge Functions). `web/` da hech qachon bo'lmaydi.
- Ruxsat faqat interfeysda emas: RLS (baza), API (funktsiya) va panelda ham tekshiriladi.
- Ustoz faqat o'z guruhi ma'lumotini ko'radi. Texnik xatolar, loglar, AI token/narx ustozga ko'rinmaydi.
- O'quvchi panelga kirmaydi.
- Har bir muhim amal `audit_log` ga yoziladi.
- Mock ma'lumot, ishlamaydigan tugma va demo rejim yo'q.
