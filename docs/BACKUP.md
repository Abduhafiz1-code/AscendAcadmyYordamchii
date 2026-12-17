# Baza zaxira nusxasi (backup)

Migratsiyadan oldin albatta zaxira nusxa oling. Migratsiyalar faqat qo'shuvchi (additive), lekin zaxira nusxa baribir shart.

## 1-usul: Supabase Dashboard (eng oson)

1. Supabase Dashboard → loyihangiz → **Database** → **Backups**.
2. **Create backup** yoki mavjud kunlik nusxani tekshiring.
3. Nusxa tayyor bo'lganini kuting va sanasini yozib qo'ying.

Pro reja bo'lsa **Point in Time Recovery (PITR)** ni yoqing — istalgan daqiqaga qaytish mumkin.

## 2-usul: `pg_dump` (to'liq fayl)

Kerak: `DATABASE_URL` (Supabase Dashboard → Project Settings → Database → Connection string → URI, parol bilan).

```bash
mkdir -p backups
pg_dump "$DATABASE_URL" --format=custom --no-owner --no-privileges \
  -f "backups/ascend_$(date +%Y%m%d_%H%M%S).dump"
```

Faqat sxema va ma'lumotni alohida olish:

```bash
npx supabase db dump --db-url "$DATABASE_URL" -f backups/schema.sql
npx supabase db dump --db-url "$DATABASE_URL" --data-only -f backups/data.sql
```

## 3-usul: faqat kerakli jadvallar (tez)

```bash
pg_dump "$DATABASE_URL" --format=custom --no-owner --no-privileges \
  -t public.users -t public.submissions -t public.tasks -t public.point_events \
  -t public.message_templates -t public.rating_posts \
  -f "backups/ascend_core_$(date +%Y%m%d_%H%M%S).dump"
```

## Tiklash

```bash
pg_restore --clean --if-exists --no-owner --no-privileges \
  --dbname "$DATABASE_URL" backups/ascend_YYYYMMDD_HHMMSS.dump
```

`pg_restore` dan oldin ilova yozishini to'xtating (bot webhook va cron).

## Migratsiyadan keyin

1. `scripts/migration_verify.sql` ni SQL Editor'da ishga tushiring (faqat o'qish).
2. `scripts/migration_check.sh` bilan oldin/keyin yozuvlar sonini solishtiring (`docs/DECISIONS.md`, D9).

## Maxfiylik

Zaxira faylida shaxsiy ma'lumot bor. `backups/` papkasini gitga qo'shmang (`.gitignore` da bor). Faylni ishonchli joyda saqlang.
