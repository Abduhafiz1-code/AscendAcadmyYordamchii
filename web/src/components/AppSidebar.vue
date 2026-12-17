<script setup>
import { computed } from "vue";
import { useRoute, useRouter } from "vue-router";
import Icon from "./Icon.vue";
import { state, ROLE_LABEL, logout } from "../store.js";
import { initials } from "../ui.js";

const route = useRoute();
const router = useRouter();

const NAV = [
  { group: "Asosiy", items: [
    { route: "dashboard", label: "Boshqaruv", icon: "grid" },
    { route: "rating", label: "Reyting", icon: "trophy" },
    { route: "groups", label: "Guruhlar", icon: "layers" },
  ] },
  { group: "Bot", items: [
    { route: "messages", label: "Xabarlar", icon: "chat" },
    { route: "tasks", label: "Vazifalar", icon: "clipboard" },
    { route: "ai", label: "AI nazorat", icon: "cpu" },
  ] },
  { group: "Odamlar", items: [
    { route: "students", label: "O'quvchilar", icon: "users" },
    { route: "teachers", label: "Ustozlar", icon: "user", roles: ["admin"] },
  ] },
  { group: "Tizim", items: [
    { route: "issues", label: "Muammolar", icon: "shield", roles: ["admin"] },
    { route: "settings", label: "Sozlamalar", icon: "settings" },
  ] },
];

const role = computed(() => (state.user ? state.user.role : "teacher"));
const sections = computed(() =>
  NAV.map((section) => ({
    ...section,
    items: section.items.filter((item) => !item.roles || item.roles.includes(role.value)),
  })).filter((section) => section.items.length > 0)
);

function signOut() {
  logout();
  router.push({ name: "login" });
}
</script>

<template>
  <aside class="sidebar" :class="{ open: state.menuOpen }">
    <div class="brand">
      <div class="brand-mark"><Icon name="trophy" /></div>
      <div>
        <div class="brand-name">Ascend Academy</div>
        <div class="brand-sub">Control room</div>
      </div>
    </div>

    <nav class="nav">
      <div v-for="section in sections" :key="section.group">
        <div class="nav-group-title">{{ section.group }}</div>
        <router-link
          v-for="item in section.items"
          :key="item.route"
          class="nav-link"
          :class="{ active: route.name === item.route }"
          :to="{ name: item.route }"
        >
          <Icon :name="item.icon" />
          <span>{{ item.label }}</span>
        </router-link>
      </div>
    </nav>

    <div class="side-foot">
      <div class="user-chip">
        <div class="avatar">{{ initials(state.user?.name) }}</div>
        <div style="min-width:0">
          <div class="user-chip-name">{{ state.user?.name }}</div>
          <div class="user-chip-role">{{ ROLE_LABEL[state.user?.role] || "" }}</div>
        </div>
        <button class="icon-btn" title="Chiqish" style="margin-left:auto" @click="signOut">
          <Icon name="logout" :size="15" />
        </button>
      </div>
    </div>
  </aside>
</template>
