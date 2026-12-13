# 🎓 Ascend Academy — yordamchi ustoz boti (v3)

Telegram guruhidagi kunlik vazifalarni qabul qiladi, AI bilan tekshiradi, **guruhga yozmasdan faqat reaksiya qo'yadi**,
ball va to'g'ri javobni **shaxsiy chatga** yuboradi, har hafta **rasmli reyting** e'lon qiladi.

**Texnologiya:** Supabase (Postgres + Edge Functions, TypeScript/Deno) · Telegram webhook · Gemini AI · pg_cron.
Server kerak emas.

## Qanday ishlaydi

1. **Ustoz** yo'nalish bo'limiga (Writing, Speaking, ...) oddiy xabar tashlaydi: matn, rasm, ovoz yoki fayl.
   Bot uni kunlik vazifa deb qabul qiladi va 👌 reaksiya qo'yadi. Ustoz javob yozmaydi.
   Matnda `Javob: ...` qatori bo'lsa, u to'g'ri javob (kalit) bo'lib saqlanadi.
2. **O'quvchi** javobini (ovozli xabar, matn, rasm, video, fayl) shu bo'limga tashlaydi.
   Ro'yxatdan o'tish shart emas: Telegram ID, nik va ism avtomatik saqlanadi.
3. Bot guruhda **faqat reaksiya** qo'yadi: 👀 qabul qilindi → 👍 / 🔥 (8–9) / 💯 (10) natija. Ustoz tekshirsa 👀 qoladi.
4. **Ball, izoh va to'g'ri javob shaxsiy chatga** keladi, tagida «🎯 Qo'shimcha vazifa olish» tugmasi.
   O'quvchi botni hali ishga tushirmagan bo'lsa, guruhda 3 kunda bir marta «Botni ishga tushiring» tugmasi chiqadi.
5. **Savollar** bo'limiga o'quvchi yozadi, ustoz javob beradi. Bot jim turadi (faqat `/savol ...` yoki `@bot` deyilsa AI javob beradi).
6. Har yakshanba 20:00 (Toshkent) **haftalik reyting rasmi** reyting bo'limiga (yoki General ga) yuboriladi.
   Kun oxirida bugun topshirganlarga qo'shimcha vazifa taklif qilinadi.

## 👥 Birgalikda o'qish (skrinshot bilan isbot)

O'quvchilar Telegram, Zoom, Google Meet yoki boshqa saytda **birgalikda onlayn dars** qilishadi. Buni isbotlash uchun o'quvchi skrinshot yuboradi — bot rasmda dars davomiyligini o'qiydi va tekshiradi.

1. O'quvchi shaxsiy chatda **«👥 Birgalikda o'qish»** tugmasini yoki `/birgalikda` buyrug'ini bosadi.
2. Skrinshotni yuboradi. Izohga hamkorning `@username` ini yozsa, hamkor ham ball oladi.
3. AI skrinshotdan **davomiylik, ishtirokchilar, platforma** va ishonchsizlik belgilarini o'qiydi.
4. Talablar: **kamida 60 daqiqa** (1 soat) va skrinshotda **kamida 2 ishtirokchi**. Davomiylik ko'rinmasa yoki kam bo'lsa — rad etiladi va qayta yuborish so'raladi.
5. Tasdiqlansa ikkala ishtirokchiga `joint_study_points` (standart **+3**) ball yoziladi, natija va tarix shaxsiy chatga keladi.
6. AI aniq o'qiy olmasa yoki shubhali belgi bo'lsa — skrinshot ustozlarga **✅ Tasdiqlash / ❌ Rad etish** tugmalari bilan ketadi (panel → «👥 Birgalikda o'qish»).

Qo'shimcha himoya: bitta skrinshot faqat bir marta ishlatiladi (`file_unique_id` unikal), kunlik urinish limiti bor (standart 3 ta), davomiylik 24 soatdan katta bo'lsa shubhali hisoblanadi. Tarix: `/birgalikda_tarix`.

Sozlamalar panelda: ball, minimal davomiylik (60 dan past qilib bo'lmaydi), kunlik urinish, ishonch chegarasi va funksiyani yoqish/o'chirish.

## Bo'limlar o'zgarsa ham moslashadi

Kodda hech qanday bo'lim ID si yoki nomi qotirilmagan. Bot bo'limni birinchi xabaridan taniydi va nomidan turini taxmin qiladi:

| Nom | Tur |
|---|---|
| Writing, Speaking, Listening, Reading, Grammar, Vocabulary, Vazifa, Homework, Self study | 📝 vazifa (yo'nalish nomi bilan) |
| Savollar | ❓ savollar |
| Reyting, E'lonlar | 🏆 reyting (haftalik e'lon shu yerga) |
| Offline darslar, Ustozlar, Chat | 🚫 e'tiborsiz |
| O'quvchi ismi ("Muhayyo") yoki noma'lum nom | 🚫 e'tiborsiz; o'quvchi fayl tashlasa ustozdan **bir marta** turi so'raladi |

Taxmin noto'g'ri bo'lsa: kerakli bo'limda `/bolim` yuboring va tugmani bosing, yoki qisqa yo'l: `/settopic homework` · `/settopic chat` · `/settopic announcement` · `/settopic questions`. `/yonalish speaking` bo'limga yo'nalish beradi.
Shaxsiy chatda `/bolimlar` hamma bo'limlarni ko'rsatadi. Bo'limsiz oddiy guruhda ham ishlaydi.

## O'rnatish (10 daqiqa)

```bash
# 0) Kutubxonalar (faqat lokal tekshiruv uchun)
npm install

# 1) Supabase loyihasiga ulanish va bazani yangilash
npx supabase login
npx supabase link --project-ref <project-ref>
npx supabase db push                      # migrations/ ichidagi hammasini qo'llaydi

# 2) Maxfiy kalitlar
cp .env.example .env                      # to'ldiring
npx supabase secrets set --env-file .env

# 3) Funksiyalarni joylash (JWT tekshiruvi o'chiq: config.toml da ham yozilgan)
npx supabase functions deploy telegram --no-verify-jwt
npx supabase functions deploy worker   --no-verify-jwt

# 4) Webhook, buyruqlar menyusi va tavsifni sozlash
bash scripts/setup_bot.sh

# 5) Cron (tick, kunlik, haftalik): supabase/cron.sql dagi izohlarga qarang (Vault + pg_cron)
```

Yoki hammasini bitta buyruq bilan (baza → funksiyalar → webhook → sxema → smoke test):

```bash
bash scripts/deploy.sh
# ixtiyoriy smoke test (webhook 200 qaytishini tekshiradi): SMOKE_CHAT_ID=<telegram_id> bash scripts/deploy.sh
```

Deploy tugagach botda **`/health`** ni yuboring: baza sxemasi, secret'lar, webhook, AI provayderlar va guruhlarda bot adminligi bitta xabarda ko'rinadi.

Keyin:
1. Botni guruhga **admin** qiling. BotFather → `/mybots` → Bot Settings → **Group Privacy → Turn off**, botni guruhdan chiqarib qayta qo'shing.
2. Guruhda `/ulash` yuboring (faqat admin/ustoz). Bo'limlar yaratilmaydi, mavjudlari taniladi.
3. Ustoz qo'shish: botga `/ustoz_taklif` → havolani ustozga yuboring (2 kun, bir martalik).
4. Vazifa bo'limlariga ustoz xabar tashlasin. Tamom.

## Buyruqlar

**O'quvchi:** `/start` `/natijam` `/vazifalarim` `/reyting` `/hafta` `/vazifa` `/birgalikda` `/birgalikda_tarix` `/fikr` `/qoidalar` `/savol` `/yordam`
**Ustoz (guruhda):** `/vazifalar` `/navbat` `/stat` `/bolimlar` `/profil [ism]` `/bolim` `/settopic` `/yonalish` `/vazifa matn` `/oquvchilar` `/bahola 8` `/muddat 3` `/hisobot` `/yopish` `/ochirish` `/reyting`
**Admin (guruhda):** `/ball @nik 5` — o'quvchi ballini qo'shadi yoki ayiradi (`-5`)
**Ustoz (shaxsiy):** `/panel` `/bolimlar` `/ustoz_taklif` `/elon matn`
**Admin (shaxsiy):** `/admin_qosh <telegram_id yoki @username>` `/adminlikdan_chiqish` `/health`

`/yordam` rolga qarab buyruqlarni ko'rsatadi. `/navbat` — tekshirish kutayotgan javoblar (fayl nomi va sababi bilan), `/stat` — guruh statistikasi, `/bolimlar` — bo'limlar sog'lig'i (nomi, turi, yo'nalishi, oxirgi vazifasi), `/vazifalarim` — o'quvchining faol vazifalari.

Ustoz vazifa tashlaganda bot **shaxsiy chatga qisqa tasdiq** yuboradi: vazifa raqami, matni va aniqlangan muddat (yoki standart muddat). Muddatni to'g'rilash: vazifa xabariga reply qilib `/muddat 3 kun`.

### Muddat: eslatma va hisobot

- Muddat tugashiga **1 soat** qolganda (sozlama: `reminder_hours_before`) vazifa bo'limiga eslatma chiqadi. Unda **faqat hali topshirmagan** o'quvchilar mention qilinadi va vazifa nomi yoziladi.
- Muddat tugagach topshirmaganlar ro'yxati **faqat shu vazifani bergan ustozga** shaxsiy xabar bilan ketadi: vazifa nomi, guruh nomi, topshirganlar soni va topshirmaganlar ismi. Ustoz bilan chat boshlanmagan bo'lsa, ro'yxat o'sha guruhning «Ustozlar» bo'limiga tushadi.
- Har bir vazifa uchun hisobot **bir marta** yuboriladi (`tasks.reported_at`), bot qayta ishga tushsa ham takrorlanmaydi.
- Guruhda darhol ko'rish uchun: vazifa xabariga reply qilib `/hisobot` yoki `/hisobot <vazifa raqami>`.
- **Kech javob yo'qolmaydi:** muddat o'tgandan keyin yoki yopilgan vazifaga yuborilgan javob saqlanadi va ustozga qo'lda tekshirishga ketadi (ball avtomatik qo'shilmaydi). O'quvchi buni shaxsiy chatda ko'radi.
- Yopilgan vazifa bo'limdagi yangi ishga to'sqincha bo'lmaydi: vazifa bo'limida faol vazifa bo'lmasa, o'quvchi yuborgan ish ixtiyoriy vazifa sifatida baholanadi.
- **Vazifaga aloqasiz javob** (boshqa rasm yoki matn) baholanmaydi va ball berilmaydi: o'quvchi topshiriq bo'yicha qayta yuborishga chaqiriladi (log: `off_topic:`).

### Ixtiyoriy vazifa

Bo'limda ustoz vazifasi bo'lmasa, o'quvchi o'zi yuborgan mashq ham baholanadi: matn, ovozli xabar yoki rasm **ixtiyoriy vazifa** sifatida qabul qilinadi va AI baholaydi. Bajarilsa qat'iy bonus ball beriladi (`optional_task_points`, standart **+1**). Kuniga ko'pi bilan `optional_tasks_per_day` (standart **2**) ta ixtiyoriy vazifa ball oladi; limit tugasa bot sababini yozadi. Ball `bonus` turida yoziladi, kunlik jarimaga ta'sir qilmaydi. Sukut, salomlashuv va "rahmat" kabi xabarlar ixtiyoriy vazifa hisoblanmaydi.

## Baholash va ball

| Holat | Natija |
|---|---|
| Oddiy vazifa, AI ishonchi yuqori | 0.5–10 ball (0.5 qadam) |
| AI ishonchi past, fayl o'qilmadi, «topshira olmadim» | 👀 va ustozga yuboriladi (tugmalar bilan baholaydi) |
| Self study / bot vazifasi | bajarilsa qat'iy ball (sozlamalarda) |
| Qayta topshirish | **eng yaxshi** ball saqlanadi (pasaymaydi) |
| Muddat o'tgandan keyingi javob | ustozga qo'lda tekshirishga ketadi (ball avtomatik qo'shilmaydi) |
| Javob topshiriqqa aloqasiz | baholanmaydi, ball berilmaydi |
| Kuniga hech narsa topshirilmasa | jarima (panelda 0 qilib o'chirish mumkin) |

### AI modellari

Gemini sozlamasida odatiy AI ishlari `gemini-4-neon` modelidan foydalanadi. Ovozli xabarlar (vazifa javoblari va «Savollar» bo'limidagi ovozli savollar) avval `gemini-3.5-transcribe` bilan matnga ko'chiriladi, so'ng asosiy model baholaydi yoki javob beradi. Transkripsiya Interactions API (`/v1beta/interactions`) orqali inline audio bilan yuboriladi. Modellarni Supabase secrets orqali almashtirish mumkin:

```bash
npx supabase secrets set AI_MODEL=gemini-4-neon AI_AUDIO_MODEL=gemini-3.5-transcribe
```

Transkripsiya modeli xato bersa, bot ovozni asl audio sifatida asosiy modelga yuborib matnga ko'chiradi; vazifa baholashda esa audio bevosita baholanadi.

### Zaxira AI (Groq)

Gemini 429/5xx/qayta urinish/taym-aut/bo'sh yoki buzuq JSON qaytarsa, bot avtomatik **Groq**'ga o'tadi (kalit/so'rov xatosida — 400/401/403 — o'tilmaydi). Har bir so'rov 25 soniya bilan cheklangan, ketma-ket 3 xatodan keyin provayder 5 daqiqa o'tkazib yuboriladi. Javob bergan provayder `submissions.ai_provider` ga yoziladi. Ovozli javob (audio) zaxira AI'ga yuborilmaydi — Groq audio formatini qabul qilmaydi, shuning uchun u transkript matni bo'yicha baholaydi (Gemini esa ovozni eshitib talaffuzni baholaydi).

```bash
npx supabase secrets set GROQ_API_KEY=gsk_... GROQ_MODEL=openai/gpt-oss-120b \
  GROQ_VISION_MODEL=qwen/qwen3.8-27b GROQ_AUDIO_MODEL=whisper-large-v3-turbo
```

Zaxira rejimida **qo'lyozma rasmi baholanmaydi** (vizion modellar qo'lyozmada zaif) — javob ustozga ketadi, ovoz esa transkript bo'yicha baholanadi va **talaffuz haqida izoh berilmaydi**. Ikkala provayder ham ishlamasa javob `pending_ai` bo'lib worker orqali 2/5/10 daqiqadan keyin qayta baholanadi (ko'pi bilan 3 marta), so'ng ustozga yuboriladi. Panelda «🛡 Zaxira AI» tugmasi bilan o'chirish mumkin.

## Fikr-mulohaza

O'quvchi `/fikr` yoki «💬 Fikr bildirish» bilan yozadi → `feedback` jadvaliga tushadi, ustozlarga xabar boradi, panelda «💬 Fikrlar» da ko'rinadi.

## Testlar

```bash
npm test      # 90 ta test: bo'lim tanish, General, oddiy guruh, reaksiya oqimi, avto-ro'yxat, DM, onboarding, AI transkripsiya, muddat tahlili, MIME/.docx, reyting rasmi, guruh buyruqlari, birgalikda o'qish qoidalari
npm run check # tip tekshiruvi
```

`supabase/tests/joint_test.ts` birgalikda o'qish qoidalarini tekshiradi: `01:23:45` / «1 soat 20 daqiqa» kabi davomiyliklar, davomiylik ko'rinmasa 0, 2 dan kam ishtirokchi, xira rasm, shubhali/past ishonchli skrinshot ustozga ketishi, `@username` hamkorni ajratish va ball chegaralari.

`supabase/tests/reliability_test.ts` alohida tekshiradi: uzun xabarni bo'laklash va HTML zaxirasi, `REQUIRED_SCHEMA` ning migrationlarda to'liq e'lon qilinganligi, muddat formatlari («soat 20:00 gacha», «juma kuni soat 18:00», «kechgacha», «5-dekabrgacha», «kuniga 5 ta gap» — muddat emas), AI zaxirasi va circuit breaker, qo'lyozma/ovoz ishonch chegaralari, update urinishlari (3 marta → `failed`) va guruh chat_id migratsiyasi.

## Muammolarni topish

1. **Loglar:** Supabase Dashboard → Edge Functions → `telegram` (yoki `worker`) → Logs. Har bir update o'z `update_id` si bilan yoziladi. O'tkazib yuborilgan xabar sababi `skipped: reason=...` qatorida, qabul qilingan topshiriq esa `accepted: ...` qatorida ko'rinadi. Muhim xatolar (baza, AI, fayl) adminlarga Telegramda ham boradi — bir xil xato 10 daqiqada bir martadan ko'p yuborilmaydi.
2. **Migratsiyalar:** `npx supabase db push`. Kerakli ustunlar: `processed_updates.status/claimed_at/attempts/failed_at/last_error`, `submissions.transcript/ai_provider/attempts/ai_retry_at`, `app_settings.min_legibility/min_audio_confidence/max_resubmit_attempts/fallback_ai_enabled/joint_study_*` (`20261205000000_*`, `20261205000100_*`, `20261205000200_*`) va `joint_study_sessions` jadvali. Eng oson yo'l — `/health` yoki `npx deno run --allow-env --allow-net scripts/schema_check.ts`.
3. **Secretlar:** `npx supabase secrets list`. Kerak: `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, `AI_API_KEY`, `GROQ_API_KEY`, `ADMIN_TELEGRAM_IDS`, `WORKER_SECRET`.
4. **Webhook:** `bash scripts/setup_bot.sh` yoki `curl "https://api.telegram.org/bot<TOKEN>/getWebhookInfo"` — `last_error_message` ni ko'ring.
5. **Bot guruhda:** bot admin bo'lsin; BotFather → Bot Settings → **Group Privacy → Turn off**; botni guruhdan chiqarib qayta qo'shing.
6. **Vazifa qabul qilinmayapti:** guruhda `/bolimlar`. «⚠️ turi noma'lum» bo'lsa, ustoz vazifa tashlaganda bot bo'limni avtomatik **vazifa** deb belgilaydi va shaxsiy chatga tasdiq yuboradi. Xohlasa `/bolim` bilan tasdiqlaydi.
7. **Javob baholanmayapti:** `/navbat` da javob bormi? `AI_API_KEY` va model to'g'rimi? 14 MB dan katta fayl qabul qilinmaydi. `.docx` matni ajratiladi, `.m4a/.opus/.amr` kengaytmadan aniqlanadi, HEIC rasmda o'quvchidan JPG/PNG so'raladi va javob ustozga qo'lda ketadi.
8. **Sozlama saqlanmayapti:** panel «⚠️ Saqlanmadi: ...» bilan sababni ko'rsatadi — odatda migration qo'llanmagan yoki `app_settings` qatori yo'q.
9. **Javob yo'qolmayapti:** update ikki bosqichda belgilanadi (`processing` → `done`). Funksiya yiqilsa belgi o'chiriladi; Telegram qayta yuborganda update qayta ishlanadi (3 daqiqadan oshgan `processing` eskirgan hisoblanadi), ko'pi bilan 3 marta — keyin `failed` bo'lib adminga xabar boradi.
10. **`/health` (admin):** baza sxemasi (`REQUIRED_SCHEMA` jonli bazada `select ... limit 0` bilan), secret'lar (faqat bor/yo'q), webhook URL va `last_error_message`, Gemini/Groq kaliti va model nomi (javob vaqti bilan), oxirgi 24 soatdagi update'lar va har bir guruhda bot adminligi. «Bazada yetishmayapti: ...» chiqsa — `supabase db push`.
11. **Birgalikda o'qish ishlamayapti:** `/health` yoki `scripts/schema_check.ts` `joint_study_sessions` va `app_settings.joint_study_*` ustunlarini ko'rsatsin — aks holda `supabase db push`. Skrinshotda davomiylik ko'rinmasa AI uni tasdiqlamaydi; ustoz panelda qo'lda tasdiqlashi mumkin. `point_events` dagi `joint_study` turi ham yangi migration bilan qo'shiladi.
12. **Kod ↔ baza nomuvofiqligi:** `npm test` dagi sxema testi va `scripts/schema_check.ts` migrationlar bilan kodni solishtiradi; deploy skripti shu tekshiruvdan o'tmasa to'xtaydi.

## Muhim eslatmalar

- **Maxfiylik:** `.env` ni gitga qo'shmang. Agar kalitlar boshqalarga ko'rinib qolgan bo'lsa, almashtiring (BotFather `/revoke`, Supabase API keys, AI kaliti).
- **Admin huquqi:** `ADMIN_TELEGRAM_IDS` faqat birinchi adminni belgilaydi — u botga birinchi marta yozganda bazaga `admin` roli saqlanadi. Keyin adminlar faqat baza orqali boshqariladi (`/admin_qosh`, `/adminlikdan_chiqish`), shuning uchun secret o'zgarsa ham huquq chalkashmaydi.
- **Reaksiyalar:** Telegram botlarga faqat ruxsat etilgan emojilarni beradi (👍 🔥 💯 👀 🤔 👌 🤷 ...). «✅» ruxsat etilmagan.
- **Reyting rasmi** shrift va wasm ni birinchi chaqiruvda internetdan yuklaydi (keshlanadi). Yuklanmasa matnli reyting yuboriladi.
- Rasmli qoidalarni o'zgartirish: `scripts/gen_onboarding.py` ni tahrirlab `npm run slides`.
- `legacy/python-bot` — eski Python versiya (faqat tarix uchun).
