import { assertEquals } from "jsr:@std/assert@1";
import type { AppContext } from "../functions/_shared/context.ts";
import { leaveStaffRole } from "../functions/_shared/handlers/roles.ts";
import { panelKeyboard } from "../functions/_shared/ui.ts";
import type { Db } from "../functions/_shared/db.ts";
import type { UserRow } from "../functions/_shared/types.ts";

function contextForRole(role: "admin" | "teacher", hasOtherAdmin = true) {
  const user = { id: 1, role, status: "active" } as UserRow;
  const db = {
    hasOtherAdmin: () => Promise.resolve(hasOtherAdmin),
    updateUser: (_id: number, patch: Partial<UserRow>) => {
      Object.assign(user, patch);
      return Promise.resolve(user);
    },
  } as unknown as Db;

  return {
    user,
    ctx: {
      isGroup: false,
      isAdmin: role === "admin",
      isTeacher: true,
      user,
      db,
    } as unknown as AppContext,
  };
}

Deno.test("ustozlikdan chiqish akkauntni o'quvchiga o'tkazadi", async () => {
  const { ctx, user } = contextForRole("teacher");

  const result = await leaveStaffRole(ctx, "teacher");

  assertEquals(result.ok, true);
  assertEquals(user.role, "student");
  assertEquals(ctx.isTeacher, false);
  assertEquals(ctx.isAdmin, false);
});

Deno.test("adminlikdan chiqish o'quvchiga o'tkazadi va oxirgi adminni saqlaydi", async () => {
  const { ctx, user } = contextForRole("admin", false);

  const result = await leaveStaffRole(ctx, "admin");

  assertEquals(result.ok, false);
  assertEquals(user.role, "admin");
  assertEquals(ctx.isAdmin, true);
});

Deno.test("boshqa admin borida admin o'quvchiga o'tadi va opt-out belgilanadi", async () => {
  const { ctx, user } = contextForRole("admin");

  const result = await leaveStaffRole(ctx, "admin");

  assertEquals(result.ok, true);
  assertEquals(user.role, "student");
  assertEquals(user.admin_opt_out, true);
  assertEquals(ctx.isTeacher, false);
  assertEquals(ctx.isAdmin, false);
});

Deno.test("panelda mos rol uchun chiqish tugmasi ko'rsatiladi", () => {
  const adminButtons = panelKeyboard(true).inline_keyboard?.flat() ?? [];
  const teacherButtons = panelKeyboard(false).inline_keyboard?.flat() ?? [];

  assertEquals(adminButtons.some((button) => button.callback_data === "aa:out"), true);
  assertEquals(teacherButtons.some((button) => button.callback_data === "to:out"), true);
});
