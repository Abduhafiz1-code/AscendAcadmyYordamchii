#!/usr/bin/env bash
# To'liq joylash (deploy): baza → funksiyalar → webhook → sxema → smoke test.
# Ishlatish:  bash scripts/deploy.sh
# Kerak: .env (SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, TELEGRAM_BOT_TOKEN,
#         TELEGRAM_WEBHOOK_SECRET). Smoke test uchun ixtiyoriy: SMOKE_CHAT_ID.
set -euo pipefail
cd "$(dirname "$0")/.."

if [[ -f .env ]]; then set -a; source .env; set +a; fi

: "${SUPABASE_URL:?SUPABASE_URL kerak (.env)}"
: "${TELEGRAM_BOT_TOKEN:?TELEGRAM_BOT_TOKEN kerak (.env)}"
: "${TELEGRAM_WEBHOOK_SECRET:?TELEGRAM_WEBHOOK_SECRET kerak (.env)}"

echo "1/5 → baza (migrationlar)"
npx supabase db push --remote

echo "2/5 → Edge Functions"
npx supabase functions deploy telegram --no-verify-jwt
npx supabase functions deploy worker --no-verify-jwt
npx supabase functions deploy web --no-verify-jwt

echo "3/5 → webhook va buyruqlar menyusi"
bash scripts/setup_bot.sh

echo "4/5 → sxema tekshiruvi (kod ↔ baza)"
npm run --silent check
npx deno run --allow-env --allow-net scripts/schema_check.ts

echo "5/5 → smoke test"
if [[ -n "${SMOKE_CHAT_ID:-}" ]]; then
  update_id=$(( RANDOM + 900000000 ))
  payload=$(printf '{"update_id":%s,"message":{"message_id":1,"date":%s,"chat":{"id":%s,"type":"private"},"from":{"id":%s,"is_bot":false,"first_name":"Smoke"},"text":"/id"}}' "${update_id}" "$(date +%s)" "${SMOKE_CHAT_ID}" "${SMOKE_CHAT_ID}")
  code=$(curl -sS -o /dev/null -w '%{http_code}' -X POST "${SUPABASE_URL}/functions/v1/telegram" -H 'content-type: application/json' -H "x-telegram-bot-api-secret-token: ${TELEGRAM_WEBHOOK_SECRET}" --data-binary "${payload}")
  if [[ "${code}" != "200" ]]; then
    echo "❌ Smoke test: webhook HTTP ${code} qaytardi."
    exit 1
  fi
  echo "✅ Smoke test: webhook 200 qaytardi."
else
  echo "ℹ️ SMOKE_CHAT_ID yo'q — smoke test o'tkazib yuborildi."
fi

echo "✅ Deploy tugadi. Botda /health ni ishga tushiring."
