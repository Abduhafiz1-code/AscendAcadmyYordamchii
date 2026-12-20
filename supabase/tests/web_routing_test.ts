// Web panel router testlari: yo'l ko'rinishlari, OPTIONS va CORS sarlavhalari.
import { assertEquals, assertNotEquals } from "jsr:@std/assert@1";
import { handler, parseWebPath } from "../functions/web/handler.ts";

const ORIGIN = "http://127.0.0.1:8123";
const PATH_VARIANTS = [
  "/login",
  "/web/login",
  "/functions/v1/web/login",
  "/web/login/",
  "/WEB/Login",
];

async function withTestEnv(fn: () => Promise<void>): Promise<void> {
  const keys = ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_ANON_KEY"];
  const saved = keys.map((key) => Deno.env.get(key));
  Deno.env.set("SUPABASE_URL", "https://test.invalid");
  Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", "test-service-key");
  Deno.env.set("SUPABASE_ANON_KEY", "test-anon-key");
  try {
    await fn();
  } finally {
    keys.forEach((key, index) => {
      const value = saved[index];
      if (value === undefined) Deno.env.delete(key);
      else Deno.env.set(key, value);
    });
  }
}

function makeRequest(pathname: string, method: string, body?: unknown): Request {
  const headers: Record<string, string> = { origin: ORIGIN };
  if (body !== undefined) headers["content-type"] = "application/json";
  return new Request(`https://test.invalid${pathname}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

Deno.test("parseWebPath: uchala prefiks bir xil route beradi", () => {
  for (const path of ["/login", "/web/login", "/functions/v1/web/login"]) {
    const parsed = parseWebPath(path);
    assertEquals(parsed.route, "login");
    assertEquals(parsed.segments, ["login"]);
  }
});

Deno.test("parseWebPath: oxirgi /, katta harf va ichki yo'l", () => {
  assertEquals(parseWebPath("/web/login/"), { route: "login", segments: ["login"] });
  assertEquals(parseWebPath("/LOGIN"), { route: "login", segments: ["LOGIN"] });
  assertEquals(parseWebPath("/Functions/V1/Web/Verify/"), {
    route: "verify",
    segments: ["Verify"],
  });
  assertEquals(parseWebPath("/web/ratings/abc123/token"), {
    route: "ratings",
    segments: ["ratings", "abc123", "token"],
  });
  assertEquals(parseWebPath("/"), { route: "", segments: [] });
  assertEquals(parseWebPath("/web"), { route: "", segments: [] });
});

Deno.test("OPTIONS: uchala yo'lda bir xil CORS javob", async () => {
  for (const pathname of PATH_VARIANTS) {
    const response = await handler(makeRequest(pathname, "OPTIONS"));
    assertEquals(response.status, 204);
    assertEquals(response.headers.get("access-control-allow-origin"), ORIGIN);
    const allowed = (response.headers.get("access-control-allow-headers") ?? "")
      .split(",").map((item) => item.trim().toLowerCase());
    for (const header of ["content-type", "authorization", "apikey", "x-client-info"]) {
      assertEquals(allowed.includes(header), true, `${pathname}: ${header} yo'q`);
    }
  }
});

Deno.test("POST /login: uchala yo'lda ommaviy marshrut (401 emas, 400)", async () => {
  await withTestEnv(async () => {
    for (const pathname of PATH_VARIANTS) {
      const response = await handler(makeRequest(pathname, "POST", {}));
      const body = await response.json();
      assertEquals(response.status, 400, pathname);
      assertEquals(body.error, "Telegram ID noto'g'ri");
      assertNotEquals(body.error, "Avval tizimga kiring");
    }
  });
});

Deno.test("POST /verify: uchala yo'lda ommaviy marshrut (401 emas, 400)", async () => {
  await withTestEnv(async () => {
    for (const pathname of PATH_VARIANTS) {
      const response = await handler(makeRequest(pathname, "POST", {}));
      const body = await response.json();
      assertEquals(response.status, 400, pathname);
      assertEquals(body.error, "Telegram ID noto'g'ri");
    }
  });
});

Deno.test("health: uchala yo'lda 200 qaytaradi", async () => {
  for (const pathname of ["/health", "/web/health", "/functions/v1/web/health"]) {
    const response = await handler(makeRequest(pathname, "GET"));
    const body = await response.json();
    assertEquals(response.status, 200, pathname);
    assertEquals(body.service, "ascend-academy-web");
  }
});

Deno.test("himoyalangan yo'l: tokensiz 401 Avval tizimga kiring", async () => {
  for (const pathname of ["/overview", "/web/overview", "/functions/v1/web/overview"]) {
    const response = await handler(makeRequest(pathname, "GET"));
    const body = await response.json();
    assertEquals(response.status, 401, pathname);
    assertEquals(body.error, "Avval tizimga kiring");
  }
});

Deno.test("POST /teachers/invite: tokensiz 401 (404 emas)", async () => {
  for (const pathname of ["/teachers/invite", "/web/teachers/invite", "/functions/v1/web/teachers/invite"]) {
    const response = await handler(makeRequest(pathname, "POST"));
    const body = await response.json();
    assertEquals(response.status, 401, pathname);
    assertEquals(body.error, "Avval tizimga kiring");
  }
});
