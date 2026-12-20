# Test loyihasida deploy qo'llanmasi (PowerShell)

Bu qo'llanma **test** Supabase loyihasi uchun. Buyruqlar PowerShell uchun.
Qiymatlar joyiga `<...>` yozilgan — o'zingizning qiymatlaringizni qo'ying.
Production loyihaga ulanganda bu buyruqlarni ishga tushirmang.

Manba fayllar: `scripts/setup_bot.sh`, `supabase/cron.sql`,
`supabase/functions/telegram/index.ts`, `supabase/functions/worker/index.ts`.

## 0. Tayyorgarlik

```powershell
cd <loyiha-ildizi>
npx supabase login
npx supabase link --project-ref <test-project-ref>
```

Edge Function sirlari (`.env` faylidan o'qiladi, qiymatlar ekranga chiqmaydi):

```powershell
npx supabase secrets set --env-file .env
```

`TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, `SUPABASE_URL`,
`SUPABASE_SERVICE_ROLE_KEY`, `WORKER_SECRET` shu yerda bo'lishi kerak.
`SUPABASE_URL` qiymati `https://<test-project-ref>.supabase.co` ko'rinishida.

Funksiyalarni joylash (`scripts/deploy.sh` dagi kabi, `--no-verify-jwt` bilan):

```powershell
npx supabase functions deploy telegram --no-verify-jwt
npx supabase functions deploy worker --no-verify-jwt
```

Tekshirish: brauzerda yoki PowerShell'da `GET` — `ok: true` qaytishi kerak:

```powershell
Invoke-RestMethod -Uri "$env:SUPABASE_URL/functions/v1/telegram" -Method Get
```

## 1. Webhook'ni ulash (TELEGRAM_WEBHOOK_SECRET bilan)

`scripts/setup_bot.sh` nima qiladi: Telegram API ga `setWebhook` yuboradi:

- `url` = `<SUPABASE_URL>/functions/v1/telegram`
- `secret_token` = `TELEGRAM_WEBHOOK_SECRET` qiymati
- `drop_pending_updates` = `true`
- `allowed_updates` = `message`, `edited_message`, `callback_query`, `my_chat_member`

`telegram` funksiyasi har webhook so'rovida `x-telegram-bot-api-secret-token`
sarlavhasini `TELEGRAM_WEBHOOK_SECRET` bilan solishtiradi
(`supabase/functions/telegram/index.ts`). Mos kelmasa `401` qaytaradi.

PowerShell'da sessiya o'zgaruvchilarini to'ldiring (qiymatlarni yozmang — o'zingiz kiriting):

```powershell
$env:TELEGRAM_BOT_TOKEN = '<BOT_TOKEN>'
$env:TELEGRAM_WEBHOOK_SECRET = '<WEBHOOK_SECRET>'
$env:SUPABASE_URL = 'https://<test-project-ref>.supabase.co'
```

Webhook ulash:

```powershell
$body = @{
  url                  = "$env:SUPABASE_URL/functions/v1/telegram"
  secret_token         = "$env:TELEGRAM_WEBHOOK_SECRET"
  drop_pending_updates = $true
  allowed_updates      = @('message', 'edited_message', 'callback_query', 'my_chat_member')
} | ConvertTo-Json -Depth 5

Invoke-RestMethod -Method Post `
  -Uri "https://api.telegram.org/bot$env:TELEGRAM_BOT_TOKEN/setWebhook" `
  -ContentType 'application/json' `
  -Body $body
```

Natija `ok: true` bo'lishi kerak.

Webhook holatini tekshirish (`setup_bot.sh` oxiridagi `getWebhookInfo`):

```powershell
Invoke-RestMethod -Uri "https://api.telegram.org/bot$env:TELEGRAM_BOT_TOKEN/getWebhookInfo"
```

`url`, `pending_update_count` va `last_error_message` maydonlariga qarang.

> `setup_bot.sh` yana buyruqlar menyusi (`setMyCommands`) va tavsifni
> (`setMyDescription`, `setMyShortDescription`) o'rnatadi. Ular ixtiyoriy —
> kerak bo'lsa `scripts/setup_bot.sh` dagi JSON matnlarini xuddi shu usulda
> `setMyCommands` ga yuboring.

## 2. Worker cron'ini ulash

`supabase/functions/worker/index.ts` `POST` bilan `x-worker-secret` sarlavhasini
tekshiradi. Sarlavha qiymati `WORKER_SECRET` ga teng bo'lishi kerak.
Agar `WORKER_SECRET` bo'sh bo'lsa, funksiya `Authorization: Bearer <SUPABASE_SERVICE_ROLE_KEY>`
ni talab qiladi (`worker_secret_required`).

`WORKER_SECRET` qayerdan olinadi: shu loyihaning Edge Function sirlaridan
(`npx supabase secrets set` bilan qo'yilgan `.env` dagi `WORKER_SECRET` qiymati).
Qiymatni chatga yozmang.

`supabase/cron.sql` uchta vazifa yaratadi (vaqtlar UTC):
- `ascend-worker-tick` — har 30 daqiqa, `action: tick`
- `ascend-worker-daily` — har kuni 16:00 UTC (21:00 Toshkent), `action: daily`
- `ascend-worker-weekly` — yakshanba 15:00 UTC (20:00 Toshkent), `action: weekly`

Har bir vazifa Vault'dan ikkita sirni o'qiydi:
- `ascend_worker_url` — `https://<test-project-ref>.supabase.co/functions/v1/worker`
- `ascend_worker_secret` — `WORKER_SECRET` qiymati
Va `x-worker-secret` sarlavhasiga `ascend_worker_secret` ni qo'yadi.

### 2a. Vault sirlarini saqlash

Supabase Dashboard → **SQL Editor** da (yoki `psql` orqali) bir marta:

```sql
select vault.create_secret(
  'https://<test-project-ref>.supabase.co/functions/v1/worker',
  'ascend_worker_url'
);
select vault.create_secret('<WORKER_SECRET>', 'ascend_worker_secret');
```

Agar sir allaqachon bo'lsa, `create_secret` xato beradi. U holda yangilang:

```sql
select vault.update_secret(
  (select id from vault.secrets where name = 'ascend_worker_url'),
  'https://<test-project-ref>.supabase.co/functions/v1/worker'
);
select vault.update_secret(
  (select id from vault.secrets where name = 'ascend_worker_secret'),
  '<WORKER_SECRET>'
);
```

### 2b. `cron.sql` ni ishga tushirish

1. Dashboard → **SQL Editor** → New query.
2. `supabase/cron.sql` faylining butun matnini nusxalab qo'ying (`pg_cron` va `pg_net` kengaytmalari shu faylda `create extension if not exists` bilan yoqiladi).
3. Run bosing. Uchta `cron.schedule` buyrug'i ketma-ket o'tadi.

Vazifalarni tekshirish (`cron.sql` oxiridagi izohlar):

```sql
select jobname, schedule, active from cron.job order by jobname;
select * from cron.job_run_details order by start_time desc limit 10;
```

`job_run_details` da xato bo'lsa, sabab `return_message` ustunida bo'ladi.

### 2c. Worker'ni qo'lda sinash (ixtiyoriy)

PowerShell:

```powershell
$headers = @{
  'x-worker-secret' = '<WORKER_SECRET>'
  'Content-Type'    = 'application/json'
}
Invoke-RestMethod -Method Post `
  -Uri "$env:SUPABASE_URL/functions/v1/worker" `
  -Headers $headers `
  -Body '{"action":"tick"}'
```

Javob: `ok: true` va `result` ichida `tick`, `outbox`, `ai` maydonlari.
Sarlavha xato bo'lsa: `401` va `unauthorized`.

## 3. Tekshiruv

### 3.1. Botga `/start` yozganda nima bo'lishi kerak

Kod: `supabase/functions/_shared/handlers/private.ts` → `onboarding.ts`.

**Yangi foydalanuvchi, admin (birinchi shaxsiy chat yoki `ADMIN_TELEGRAM_IDS` da):**
- Foydalanuvchi bazada yaratiladi, rol `admin`.
- Bot javobi: `Xush kelibsiz, <ism>! 👋` + asosiy menyu (admin/ustoz tugmalari).

**Yangi o'quvchi:**
1. Agar `bot_settings.group_chat_id` qo'yilgan bo'lsa va foydalanuvchi shu guruh a'zosi bo'lmasa:
   bot `Siz hali <guruh> guruhida emassiz. Avval guruhga qo'shiling, so'ng /start ni qayta bosing.` deb javob beradi.
2. Aks holda bot ismni tasdiqlashni so'raydi: `Siz <guruh> guruhidasiz. Telegramdagi ismingiz: <ism>. Shu ism bilan ro'yxatdan o'tkazaymi?` + tugmalar (Ha / O'zgartirish).
3. Ism tasdiqlangach: telefon so'raladi (`4/4 — Telefon raqamingizni yuboring.` + tugma va «⏭ O'tkazib yuborish»).
4. Telefon yoki o'tkazib yuborilgach: `Ro'yxatdan o'tdingiz!` xabari va qoidalar rasmlari keladi.

**Allaqachon ro'yxatdan o'tgan foydalanuvchi:**
- Bot javobi: `Xush kelibsiz, <ism>! 👋` + menyu. Ro'yxatdan o'tish qaytarilmaydi.

**Admin uchun qo'shimcha tekshiruv:**
- Botga `/health` yuboring: baza sxemasi, secret'lar (bor/yo'q), webhook, AI provayderlar holati chiqadi. Qiymatlar ko'rsatilmaydi.

### 3.2. Funksiya loglarini qayerdan ko'rish

1. **Dashboard (asosiy usul):**
   - Supabase Dashboard → **Edge Functions** → `telegram` (yoki `worker`).
   - **Logs** tab — `console.log` / `console.error` yozuvlari va xatolar.
   - **Invocations** tab — har HTTP chaqiruv: status kodi, vaqt.

2. **Umumiy Logs bo'limi:**
   - Dashboard → **Logs** → Log Type: Edge Functions / API Gateway.
   - Filtr: `Pathname` = `/functions/v1/telegram` yoki `/functions/v1/worker`.

3. **CLI (Supabase CLI v3):**
   ```powershell
   npx supabase logs --remote --service functions --limit 100
   ```
   Eski CLI versiyalarida `supabase logs` bo'lmasligi mumkin — o'shanda Dashboard'dan ko'ring.

4. **Baza ichidagi xatolar:** `error_logs` jadvali (Dashboard → Table Editor yoki SQL Editor):
   ```sql
   select created_at, source, level, message from public.error_logs
   order by created_at desc limit 20;
   ```

### 3.3. Tez tekshiruv ro'yxati

- [ ] `GET /functions/v1/telegram` → `ok: true`, `service: "ascend-academy-bot"`.
- [ ] `getWebhookInfo` → `url` test loyihasiga, `last_error_message` bo'sh.
- [ ] Botga `/start` → yuqoridagi javoblardan biri keladi.
- [ ] `cron.job` da 3 ta faol vazifa bor.
- [ ] Worker'ni qo'lda chaqirganda `ok: true` qaytadi.
- [ ] Dashboard → Edge Functions → `telegram` → Logs: xato yo'q.
