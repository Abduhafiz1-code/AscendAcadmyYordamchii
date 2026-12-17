import { reactive } from "vue";
import api from "./api.js";

export const state = reactive({
  user: api.currentUser(),
  groups: null,
  menuOpen: false,
});

export const ROLE_LABEL = { admin: "Admin", teacher: "Ustoz", student: "O'quvchi" };

export function setUser(user) {
  state.user = user || api.currentUser();
}

export function logout() {
  api.clearSession();
  state.user = null;
  state.groups = null;
}

export async function groupList() {
  if (state.groups) return state.groups;
  try {
    state.groups = await api.groups();
  } catch {
    state.groups = [];
  }
  return state.groups;
}

export function isAdmin() {
  return Boolean(state.user && state.user.role === "admin");
}
