#!/usr/bin/env bash
# Migratsiyadan oldin/keyin yozuvlar sonini solishtirish.
# Faqat o'qish. Hech narsa o'zgartirmaydi.
#
# Ishlatish:
#   export DATABASE_URL="postgresql://postgres:<parol>@db.<ref>.supabase.co:5432/postgres"
#   bash scripts/migration_check.sh save     # migratsiyadan OLDIN
#   ... migratsiyalarni qo'llang ...
#   bash scripts/migration_check.sh compare  # migratsiyadan KEYIN
set -euo pipefail
cd "$(dirname "$0")/.."

: "${DATABASE_URL:?DATABASE_URL kerak (Supabase → Project Settings → Database → Connection string)}"
mode="${1:-compare}"
baseline=".migration_baseline.txt"

counts_sql() {
  cat <<'SQL'
select 'users:' || count(*) from public.users
union all select 'tasks:' || count(*) from public.tasks
union all select 'submissions:' || count(*) from public.submissions
union all select 'point_events:' || count(*) from public.point_events
union all select 'bot_chats:' || count(*) from public.bot_chats
union all select 'chat_members:' || count(*) from public.chat_members
union all select 'topics:' || count(*) from public.topics
union all select 'invites:' || count(*) from public.invites
union all select 'feedback:' || count(*) from public.feedback
union all select 'joint_study_sessions:' || count(*) from public.joint_study_sessions
union all select 'message_templates:' || count(*) from public.message_templates
union all select 'rating_posts:' || count(*) from public.rating_posts
order by 1;
SQL
}

if [[ "$mode" == "save" ]]; then
  psql "$DATABASE_URL" -At -v ON_ERROR_STOP=1 -c "$(counts_sql)" > "$baseline"
  echo "✅ Saqlandi: $baseline"
  cat "$baseline"
  exit 0
fi

if [[ ! -f "$baseline" ]]; then
  echo "❌ $baseline yo'q. Avval: bash scripts/migration_check.sh save"
  exit 1
fi

current="$(mktemp)"
trap 'rm -f "$current"' EXIT
psql "$DATABASE_URL" -At -v ON_ERROR_STOP=1 -c "$(counts_sql)" > "$current"

echo "→ Eski jadvallar solishtirilishi (oldin → keyin):"
fail=0
while IFS=: read -r table before; do
  after="$(grep "^${table}:" "$current" | cut -d: -f2 || true)"
  if [[ "$before" == "$after" ]]; then
    echo "  ✅ $table: $before"
  else
    echo "  ❌ $table: $before → ${after:-yo'q}"
    fail=1
  fi
done < "$baseline"

echo "→ Yangi holatlar va bo'sh state:"
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f scripts/migration_verify.sql

if [[ "$fail" != "0" ]]; then
  echo "❌ Yozuvlar soni mos kelmadi. Migratsiyani tekshiring."
  exit 1
fi
echo "✅ Eski jadvallar yozuvlari mos keldi."
