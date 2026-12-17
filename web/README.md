# Web panel (`web/`)

Vue 3 + Vue Router (hash rejim) + Vite. Admin va ustoz paneli hamda ochiq reyting sahifasi.

`web/` mustaqil: bot kodini import qilmaydi. Aloqa faqat Supabase bazasi va `functions/web` API si orqali.

## O'rnatish

```bash
cd web
npm install
cp .env.example .env
```

`.env` dagi o'zgaruvchilar:

| Nomi | Ma'nosi |
|---|---|
| `VITE_ASCEND_API_BASE` | Panel API manzili: `https://<project-ref>.supabase.co/functions/v1/web` |
| `VITE_SUPABASE_URL` | Supabase loyihasi URL i (Auth uchun) |
| `VITE_SUPABASE_ANON_KEY` | Supabase anon kaliti (ochiq kalit; `service_role` frontendda ishlatilmaydi) |
| `VITE_ASCEND_PUBLIC_URL` | Panelning ommaviy manzili (reyting havolasi shundan yasaladi) |

Demo rejim yo'q. Panel faqat API va Supabase Auth sozlangan bo'lsa ishlaydi.

## Ishga tushirish

```bash
npm run dev      # http://127.0.0.1:8123/
```

## Build va deploy

```bash
npm run build    # natija: web/dist/
```

`web/dist/` ni istalgan statik hostingga qo'ying (Supabase Storage, Netlify, nginx). Build nisbiy yo'llar bilan (`base: "./"`) yasaladi, shuning uchun sahifa katalogda ham ishlaydi.

Deploydan keyin:
- `WEB_PUBLIC_URL` panel manziliga teng bo'lsin.
- `npx supabase functions deploy web --no-verify-jwt` bilan API yangilansin.
- Supabase Dashboard → Authentication → Providers → Email → **Allow new users to sign up** o'chirilgan bo'lsin. Foydalanuvchini faqat `functions/web` yaratadi (qo'lda sozlash).

## Sahifalar

- `#/login` — kirish (Telegram ID → bot yuborgan 6 xonali kod)
- `#/dashboard` — boshqaruv
- `#/rating` — reyting va e'lon qilish
- `#/groups` — guruhlar
- `#/messages` — bot xabar matnlari
- `#/tasks` — vazifalar
- `#/ai` — AI holati
- `#/students` — o'quvchilar
- `#/teachers` — ustozlar (faqat admin)
- `#/issues` — muammolar (faqat admin)
- `#/settings` — sozlamalar
- `#/r/<slug>` — ochiq reyting sahifasi (login kerak emas)
