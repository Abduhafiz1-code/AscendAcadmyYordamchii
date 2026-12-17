# Ascend Academy — Telegram bot va web panel

Telegram guruhidagi vazifalarni qabul qiladi, AI bilan tekshiradi va ball qo'yadi. Natija shaxsiy chatga keladi. Reyting e'lon qilinadi va ochiq havola orqali ko'riladi. Boshqaruv uchun web panel bor.

**Texnologiya:** Supabase (Postgres, Edge Functions, Auth) · Deno/TypeScript · Vue 3 + Vite · Gemini AI (zaxira: Groq). Server kerak emas.

- Bot yadrosi: `supabase/functions/` (`telegram`, `worker`, `_shared`)
- Panel API: `supabase/functions/web`
- Panel sahifasi: `web/` (mustaqil Vue 3 loyihasi)
- Arxitektura: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- Qarorlar: [docs/DECISIONS.md](docs/DECISIONS.md)
- Bot qo'llanmasi: [supabase/functions/README.md](supabase/functions/README.md)
- Panel qo'llanmasi: [web/README.md](web/README.md)

## Tez ishga tushirish

> **Muhim:** 2-bosqich migratsiyalari hali production bazaga qo'llanilmagan. Ular
> **3-bosqich (bot yadrosi) tugagach** qo'llanadi. Tartib: `docs/TESTING.md` va
> `docs/DECISIONS.md` (D10). Productionga `db push` qilishdan oldin CLI qaysi loyihaga
> ulanganini tekshiring.

### 1. Baza va bot

```bash
cp .env.example .env          # kalitlarni to'ldiring
npm install                   # faqat lokal tekshiruv uchun
npx supabase login
npx supabase link --project-ref <project-ref>
npx supabase db push          # migratsiyalar (3-bosqichdan keyin!)
npx supabase secrets set --env-file .env
bash scripts/deploy.sh        # baza → funksiyalar → webhook → sxema tekshiruvi
```

Cron uchun `supabase/cron.sql` dagi izohlarni bajaring (Vault + pg_cron).

Migratsiyalarni productionga tegmasdan sinash: [docs/TESTING.md](docs/TESTING.md).

### 2. Panel

```bash
cd web
npm install
cp .env.example .env          # API va Supabase manzilini yozing
npm run dev                   # http://127.0.0.1:8123/
npm run build                 # web/dist/
```

### Supabase sozlamalari (qo'lda)

1. **Ro'yxatdan o'tishni o'chiring:** Dashboard → Authentication → Providers → Email →
   **Allow new users to sign up** = o'chirilgan. Foydalanuvchini faqat `functions/web` yaratadi.
2. **Kirish kodi mexanizmi:** panel Telegram ID yozadi → bot 6 xonali kod yuboradi → kod
   tasdiqlangach Supabase Auth sessiyasi beriladi. Parol saqlanmaydi.
3. `SUPABASE_ANON_KEY` — Supabase Edge Functions da mavjud. Agar yo'q bo'lsa, `npx supabase secrets set`
   bilan qo'shing (dashboard → Project Settings → API → anon key).
4. `WEB_PUBLIC_URL` — panel manzili (CORS va reyting havolasi uchun).

### 3. Tekshiruv

```bash
npm run check     # Deno tip tekshiruvi (telegram, worker, web)
npm test          # bot testlari
cd web && npm run build
```

## Rollar

- **Admin (dasturchi):** hamma guruh, ustoz, sozlama, AI monitoring, xatolar va loglar.
- **Ustoz:** faqat o'z guruhi, vazifalari, xabar matnlari va reytingi. Texnik loglarni ko'rmaydi.
- **O'quvchi:** faqat botda. Panelga kirmaydi.

## Birinchi sozlash

1. Botni guruhga **admin** qiling. BotFather → `/mybots` → Bot Settings → Group Privacy → Turn off.
2. Guruhda `/ulash` yuboring (admin yoki ustoz).
3. Ustoz qo'shish: botga `/ustoz_taklif` → havolani ustozga yuboring.
4. Botda `/health` yuboring: sxema, kalitlar, webhook va AI holati ko'rinadi.

## Maxfiylik

- `.env` gitga qo'shilmaydi. `.env.example` faqat kalit nomlarini saqlaydi.
- `service_role` kaliti faqat serverda (Edge Functions) ishlatiladi.
- Kalit oshkor bo'lsa: BotFather `/revoke`, Supabase API keys, AI kaliti — hammasini almashtiring.
