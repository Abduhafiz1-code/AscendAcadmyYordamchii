/**
 * Jonli bazada sxema tekshiruvi: kod ishlatadigan jadval/ustunlar bormi.
 * `scripts/deploy.sh` ichida ishga tushadi; xato bo'lsa kod 1 bilan tugaydi.
 *
 *   npx deno run --allow-env --allow-net scripts/schema_check.ts
 */
import { Db, hasDbConfig } from "../supabase/functions/_shared/db.ts";
import { checkSchema, schemaMessage } from "../supabase/functions/_shared/schemaCheck.ts";

if (!hasDbConfig()) {
  console.error("❌ SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY yo'q — sxema tekshirilmadi.");
  Deno.exit(1);
}

const missing = await checkSchema(new Db().client, { force: true });
const message = schemaMessage(missing);
if (message) {
  console.error(`❌ ${message}`);
  Deno.exit(1);
}
console.log("✅ Baza sxemasi kod bilan mos.");
