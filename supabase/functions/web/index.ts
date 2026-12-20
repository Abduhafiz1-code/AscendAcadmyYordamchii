// Web boshqaruv paneli API: Supabase Edge Function kirish nuqtasi.
// Barcha mantiq handler.ts da; u testlarda to'g'ridan-to'g'ri chaqiriladi.
import { handler } from "./handler.ts";

Deno.serve(handler);
