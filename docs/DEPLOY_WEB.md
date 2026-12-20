# Web panelni internetga joylashtirish (Vercel yoki Cloudflare Pages, PowerShell)

Bu qo'llanma `web/` panelini **statik xizmat** sifatida joylashtirish uchun.
Panel serverda kod ishlamaydi: faqat `web/dist/` papkasidagi statik fayllar
nusxalanadi. API esa Supabase'dagi `functions/web` Edge Function bo'lib qoladi.

Manba: `web/package.json`, `web/vite.config.js`, `web/src/api.js`,
`web/src/router.js`, `supabase/functions/web/handler.ts`.

> Qiymatlar joyiga `<...>` yozilgan — o'zingizning qiymatlaringizni qo'ying.
> `service_role` kalitini hech qachon bu panelga qo'ymang.

## 1. Build va natija papkasi

Lokal build (ixtiyoriy, avval tekshirish uchun). PowerShell:

```powershell
cd web
npm install
npm run build
```

Natija: `web/dist/` papkasi (`index.html`, `assets/...`).
`vite.config.js` da `base: "./"` — barcha havolalar nisbiy, shuning uchun
sayt domenda ham, ichki katalogda (`https://<domen>/panel/`) ham ishlaydi.

Hosting sozlamalari (ikkala xizmatda ham bir xil mantiq):

| Sozlama | Qiymat |
|---|---|
| Root Directory (Repository root) | `web` |
| Framework preset | Vite (yoki "None") |
| Build command | `npm run build` |
| Output directory | `dist` |
| Node.js | 18 yoki yuqori (Vite 6 talabi) |

Lokal `web/.env` fayli `.gitignore` da, shuning uchun u hostingga ketmaydi.
Build vaqtida o'zgaruvchilar hosting panelidan beriladi (2-bo'lim).

## 2. Kerakli `VITE_` o'zgaruvchilari

O'zgaruvchilar **build vaqtida** kodga yoziladi (`import.meta.env`).
Shuning uchun ularni hosting panelida build'dan **oldin** qo'ying; keyin
o'zgartirsangiz, saytni qayta build qilish (redeploy) kerak.

Faqat nomlar (Vercel: Project Settings → Environment Variables;
Cloudflare Pages: Settings → Variables and Secrets — Production va Preview uchun):

- `VITE_ASCEND_API_BASE`
- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_ANON_KEY`
- `VITE_ASCEND_PUBLIC_URL`

Ma'nosi: `web/README.md` dagi jadvalga qarang.

`VITE_SUPABASE_ANON_KEY` — ochiq (anon) kalit, u brauzerga baribir ko'rinadi.
`SUPABASE_SERVICE_ROLE_KEY` ni bu yerga **qo'ymang**: u faqat serverda
(Edge Function sirlarida) ishlatiladi. Nomida `VITE_` bo'lgan har qanday
o'zgaruvchi build'da brauzer kodiga tushadi.

## 3. Hash yo'nalishi va statik sozlama

Router `createWebHashHistory()` ishlatadi (`web/src/router.js`): barcha
yo'nalishlar `#` dan keyin turadi (`/#/login`, `/#/teachers`, `/#/r/<slug>`).
Brauzer serverga faqat `index.html` ni so'raydi, `#` dan keyingi qismi
serverga umuman ketmaydi.

Shuning uchun **qo'shimcha sozlama kerak emas**:
- URL qayta yozish (rewrite / `_redirects` / `vercel.json`) shart emas;
- 404 bo'lib qaytish muammosi yo'q (mavjud bo'lmagan yo'l yo'q);
- SPA fallback ham kerak emas.

Faqat bitta shart: `index.html` va `assets/` birga, bir xil joyda turishi kerak.
Buni standart hosting build'i o'zi ta'minlaydi.

## 4. Joylashtirgandan keyin `WEB_PUBLIC_URL` va CORS ni yangilash

Kod: `supabase/functions/web/handler.ts` → `allowedOrigins()`.
CORS ro'yxati shunday yasaladi:
1. `WEB_PUBLIC_URL` dan olingan origin (sxema + domen + port, yo'lsiz);
2. `WEB_ALLOWED_ORIGINS` dagi ro'yxat (vergul yoki bo'sh joy bilan ajratilgan);
3. doimiy dev manzillar: `http://127.0.0.1:8123`, `http://localhost:8123`.

Panel manzili tayyor bo'lgach (masalan `https://<panel>.vercel.app` yoki
`https://<panel>.pages.dev`):

1. Supabase sirlarini yangilang (PowerShell, qiymatlarni o'zingiz yozasiz):

```powershell
npx supabase secrets set WEB_PUBLIC_URL="https://<panel-domen>"
npx supabase secrets set WEB_ALLOWED_ORIGINS="https://<panel-domen>,https://<extra-domen>"
```

`WEB_PUBLIC_URL` ga `#...` va oxirgi `/` qo'shmang (kod baribir olib tashlaydi,
lekin toza origin yozing). `WEB_ALLOWED_ORIGINS` bo'sh bo'lsa ham asosiy domen
`WEB_PUBLIC_URL` dan olinadi; uni preview domenlari yoki qo'shimcha domenlar
uchun ishlating. `https://` va domen aynan mos kelishi kerak (`www.` bilan
boshqasi — alohida origin).

2. `WEB_PUBLIC_URL` yana reyting havolasi (`/#/r/<slug>`) uchun ham ishlatiladi.

3. Sir o'zgargach `web` funksiyasini qayta deploy qiling:

```powershell
npx supabase functions deploy web --no-verify-jwt
```

4. Panel hostidagi `VITE_ASCEND_PUBLIC_URL` ham shu manzilga teng bo'lsin
(aks holda reyting havolasi noto'g'ri chiqadi). O'zgartirsangiz, saytni
qayta build qiling.

## 5. Tekshiruv ro'yxati

- [ ] Hosting build logida `npm run build` muvaffaqiyatli, `dist/index.html` bor.
- [ ] Sayt ochiladi: `https://<panel-domen>/` → kirish sahifasi (`#/login`) chiqadi.
- [ ] Sahifani yangilaganda 404 chiqmaydi (hash yo'nalish ishlaydi).
- [ ] Brauzer konsolida xato yo'q; tarmoq so'rovlarida `OPTIONS` javobida
      `access-control-allow-origin: https://<panel-domen>` bor.
- [ ] Botga `/start` bosilgan admin Telegram ID bilan kirish ishlaydi.
- [ ] `#/teachers` → "Havola yaratish" bosilganda havola ko'rinadi
      (`https://t.me/<bot>?start=t_<kod>`).
- [ ] `#/r/<slug>` ochiq (login talab qilmaydi) va to'g'ri ko'rinadi.
- [ ] Supabase Dashboard → Authentication → Providers → Email →
      **Allow new users to sign up** o'chirilgan.
- [ ] `web` funksiyasi sir o'zgarganidan keyin qayta deploy qilingan.
- [ ] Sayt kodida `service_role` kaliti yo'q (faqat `VITE_` ochiq qiymatlar).
