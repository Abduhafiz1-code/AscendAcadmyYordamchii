/**
 * camelRun integratsiyasini bir marta jonli tekshirish: bulutli muhit + agent +
 * sessiya yaratadi, birinchi xabar yuboradi va SHU sessiyada davom xabar yuboradi.
 * Har javobda `agent.message` bo'lishi va sessiya xatosiz `end_turn` bilan
 * to'xtashi shart — aks holda skript 1 bilan tugaydi.
 *
 *   $env:CAMELRUN_API_KEY="cr_live_..."; npm run camelrun
 *   (yoki: npx deno run --allow-env --allow-net scripts/camelrun_check.ts)
 */
import {
  ask,
  camelrunClient,
  camelrunConfig,
  startSession,
} from "../supabase/functions/_shared/camelrun.ts";

const config = camelrunConfig();
if (!config) {
  console.error("❌ CAMELRUN_API_KEY yo'q — camelRun tenant kalitini (cr_live_...) qo'shing.");
  Deno.exit(1);
}

const client = camelrunClient(config);
const session = await startSession(client);
console.log(
  `sessiya: ${session.sessionId} · agent: ${session.agentId} · muhit: ${session.environmentId} · model: ${session.model}`,
);

const first = await ask(
  client,
  session.sessionId,
  "Salom! O'zingni bir gapda tanishtir va birdan uchgacha sanab ber.",
);
console.log(`\n1-javob (${first.reason}, ${first.events} event):\n${first.text}`);

const followUp = await ask(
  client,
  session.sessionId,
  "Oldingi javobda oxirgi sanagan son nechchi edi? Faqat shu sonni yoz.",
);
console.log(`\n2-javob — davom (${followUp.reason}, ${followUp.events} event):\n${followUp.text}`);

const ok = first.ok && followUp.ok;
console.log(
  ok
    ? "\n✅ camelRun ishladi: javob va shu sessiyadagi davom keldi."
    : "\n❌ camelRun javob bermadi — yuqoridagi sababni ko'ring.",
);
Deno.exit(ok ? 0 : 1);
