import type { AppContext } from "../context.ts";
import { T } from "../texts.ts";

type LeaveRoleResult = { ok: true; message: string } | { ok: false; message: string };

export async function leaveStaffRole(
  ctx: AppContext,
  role: "admin" | "teacher",
): Promise<LeaveRoleResult> {
  if (ctx.isGroup) return { ok: false, message: T.onlyPrivate };

  if (role === "admin") {
    if (!ctx.isAdmin || ctx.user?.role !== "admin") {
      return { ok: false, message: T.onlyAdmin };
    }
    if (!(await ctx.db.hasOtherAdmin(ctx.user.id))) {
      return { ok: false, message: T.lastAdminWarn };
    }
  } else if (
    !ctx.isTeacher || ctx.isAdmin || ctx.user?.role !== "teacher"
  ) {
    return { ok: false, message: T.onlyStaff };
  }

  ctx.user = await ctx.db.updateUser(ctx.user.id, {
    role: "student",
    status: "active",
    ...(role === "admin" ? { admin_opt_out: true } : {}),
  });
  ctx.isTeacher = false;
  ctx.isAdmin = false;

  return {
    ok: true,
    message: role === "admin" ? T.adminLeft : T.teacherLeft,
  };
}
