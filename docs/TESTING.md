# Migratsiya va RLS testlari

Bu hujjat migratsiyalarni **production'ga tegmasdan** sinash tartibini yozadi.

## Ogohlantirish: Supabase CLI qaysi loyihaga ulanganini tekshiring

`npx supabase db push` ulangan loyihaga yozadi. Ishga tushirishdan oldin **har doim** tekshiring:

```bash
npx supabase projects list      # qaysi loyihalar bor
npx supabase status             # local stack holati
cat supabase/.temp/project-ref  # CLI hozir qaysi loyihaga ulangan (agar fayl bo'lsa)
```

- `supabase link` faqat **test** loyihaga qiling.
- Production loyihaga ulangan bo'lsa, `db push` qilmang.
- Ishlatishdan oldin buyruqni ikki marta o'qing: `db push` productionga yozishi mumkin.
- `scripts/deploy.sh` ham `npx supabase db push --remote` chaqiradi — production'da ishlatishdan oldin `docs/DECISIONS.md` dagi D10 ni o'qing.

## 1. Bo'sh test Supabase loyihasi yarating

1. Supabase Dashboard → **New project** → nomi: `ascend-test` (production'dan alohida).
2. Bo'sh loyihaga ulaning:

```bash
npx supabase login
npx supabase link --project-ref <test-project-ref>
```

3. Migratsiyalarni test loyihasiga qo'llang:

```bash
npx supabase db push
```

Yoki SQL Editor'da `supabase/migrations/` fayllarini sana tartibida birma-bir ishga tushiring.

4. Natijani tekshiring (SQL Editor):

```sql
select count(*) from public.groups;          -- 0 yoki mavjud bot_chats soni
select count(*) from public.profiles;        -- 0 (xodimlar birinchi kirishda yaratiladi)
```

To'liq tekshiruv: `scripts/migration_verify.sql` (faqat o'qish).

## 2. RLS testlari (`rls_test.sh`)

`supabase/tests/rls_test.sql` tranzaksiya ichida test ma'lumotini yaratadi va oxirida `rollback` qiladi. Baza toza qoladi.

Kerak: `psql` va local Supabase (Docker) yoki test bazasi.

### Local Supabase bilan (tavsiya)

```bash
npx supabase start                 # Docker kerak; local stack ko'tariladi
export DATABASE_URL="postgresql://postgres:postgres@127.0.0.1:54322/postgres"
npx supabase db reset              # local bazani migratsiyalar bilan qayta yasaydi
bash scripts/rls_test.sh
```

### PowerShell (Docker orqali, psql o'rnatilmagan bo'lsa)

```powershell
docker cp supabase/tests/rls_test.sql supabase_db_ascend-academy:/tmp/rls_test.sql
docker exec supabase_db_ascend-academy psql -U postgres -d postgres -v ON_ERROR_STOP=1 -f /tmp/rls_test.sql
echo "EXIT=$LASTEXITCODE"

# Smoke test
docker cp supabase/tests/functions_smoke_test.sql supabase_db_ascend-academy:/tmp/functions_smoke_test.sql
docker exec supabase_db_ascend-academy psql -U postgres -d postgres -v ON_ERROR_STOP=1 -f /tmp/functions_smoke_test.sql	echo "EXIT=$LASTEXITCODE"
```

Konteyner nomi: `supabase_db_<loyiha-nomi>` (`docker ps` bilan tekshiring). Xato bo'lsa, psql `EXIT=3` kabi nol bo'lmagan kod qaytaradi.

### Test loyihasi bazasi bilan

Supabase Dashboard → Project Settings → Database → Connection string (URI, parol bilan):

```bash
export DATABASE_URL="postgresql://postgres:<parol>@db.<test-project-ref>.supabase.co:5432/postgres"
bash scripts/rls_test.sh
```

Har bir tekshiruv `PASS: ...` yoki `FAIL: ...` chiqaradi. Test birinchi xatoda to'xtamaydi. Oxirida qisqa xulosa chiqadi: nechta tekshiruv o'tmadi va ularning ro'yxati. Xato bo'lsa, skript nol bo'lmagan kod bilan tugaydi.

Test `rollback` bilan tugaydi: test ma'lumotlari, test foydalanuvchilari va yordamchi funksiyalar bazada qolmaydi. Migratsiyalar (shu jumladan `20261215000500_enable_rls.sql`) qo'llangan bo'lishi kerak.

### Test nimalarni tekshiradi

- Ustoz A boshqa guruh (B) ni ko'rmaydi: `groups`, `tasks`, `submissions`, `users`, `bot_chats`, `message_templates`, `announcements`.
- Ustoz `error_logs`, `ai_usage`, `ai_checks`, `audit_log`, `bot_settings`, `outbox`, `admin_telegram_ids` ni ko'rmaydi.
- Ustoz faqat `ai_status` (2 ustun) ko'radi.
- O'quvchi panel jadvallarini ko'rmaydi va yoza olmaydi.
- Admin hammasini ko'radi; `write_audit` ishlaydi.
- Anon hech qaysi jadvalni ko'rmaydi, lekin `public_rating(token)` ishlaydi.
- Trigger: `status` o'zgarsa `state` to'ldiriladi; yangi oqim holatlari (`uzrli`, `kechikdi`) buzilmaydi.
- `state_from_legacy_status`: har bir eski status uchun kutilgan state; noma'lum status va NULL -> NULL.
- Backfill: eski status bilan `state = NULL` qatorlar qo'shiladi, backfill mantiqi qayta ishlatiladi, bo'sh qolgan qator = 0.
- `public_rating`: token 20+ belgi; qisqa token 0 qator qaytaradi.
- Barcha `SECURITY DEFINER` funksiyalarda `search_path` bor.
- Barcha `public` jadvallarda RLS yoqilgan.

## 2b. Funksiya smoke-testi (`functions_smoke_test.sql`)

`supabase/tests/functions_smoke_test.sql` `leaderboard()` va `apply_daily_penalties()` ni sinaydi: bo'sh guruhda, test guruhida (ballar, o'rin, `p_since`, jarima, `rejected` hisobga olinmasligi, idempotentlik) va `anon` chaqira olmasligini. Tranzaksiya oxirida `rollback` bo'ladi.

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/functions_smoke_test.sql
```

`OK` xabarlari chiqsa, test o'tdi.

## 3. Production'ga qo'llashdan oldingi tekshiruv ro'yxati

- [ ] Migratsiyalar test loyihasida muvaffaqiyatli qo'llandi.
- [ ] `bash scripts/rls_test.sh` test loyihasida o'tdi.
- [ ] `psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/functions_smoke_test.sql` o'tdi.
- [ ] `bash scripts/migration_check.sh save` production uchun **migratsiyadan oldin** saqlandi.
- [ ] Zaxira nusxa olindi (`docs/BACKUP.md`).
- [ ] `scripts/precheck_status.sql` natijasida kutilmagan status yo'q.
- [ ] `needs_resubmit` → `qaytarildi` moslashtirishi tasdiqlangan (`docs/DECISIONS.md`, D8).
- [ ] CLI **production** loyihaga ulanganligi aniq tekshirildi.
- [ ] `bash scripts/migration_check.sh compare` yozuvlar soni mos keldi.
- [ ] `scripts/migration_verify.sql`: `state is null` yozuvlar = 0, `submitted_at is null` = 0.
- [ ] Bot va worker deploy qilingan, `/health` javob beradi.
- [ ] Panel API (`functions/web`) deploy qilingan; `WEB_PUBLIC_URL`, `WEB_ALLOWED_ORIGINS` to'g'ri.
- [ ] Supabase Dashboard → Authentication → Providers → Email → **Allow new users to sign up** o'chirilgan.
- [ ] `SUPABASE_ANON_KEY` Edge Function secrets da mavjud.
- [ ] Kirish sinaldi: admin va ustoz kod bilan kiradi; o'quvchi kira olmaydi.

## 4. Eslatmalar

- Production bazaga migratsiyani faqat egasi (foydalanuvchi) ishga tushiradi.
- Eski `status` ustunini o'chirish alohida migratsiya va alohida ruxsat talab qiladi.
- `state` ko'prigi trigger'i eski `status` ustuni bilan birga o'chiriladi.
