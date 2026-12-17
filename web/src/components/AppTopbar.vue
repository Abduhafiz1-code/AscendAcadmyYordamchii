<script setup>
import { computed } from "vue";
import { useRoute } from "vue-router";
import Icon from "./Icon.vue";
import { state, ROLE_LABEL } from "../store.js";

const route = useRoute();

const PAGE_META = {
  dashboard: { kicker: "Umumiy ko'rinish", title: "Boshqaruv paneli" },
  rating: { kicker: "Natijalar", title: "Reyting va e'lon" },
  groups: { kicker: "Telegram", title: "Guruh nazorati" },
  messages: { kicker: "Bot matnlari", title: "Xabarlar va ohang" },
  tasks: { kicker: "Topshiriqlar", title: "Vazifalar" },
  ai: { kicker: "Nazorat", title: "AI ish holati" },
  students: { kicker: "O'quvchilar", title: "Ro'yxat va natijalar" },
  teachers: { kicker: "Jamoa", title: "Ustozlar" },
  issues: { kicker: "Faqat admin", title: "Tizim muammolari" },
  settings: { kicker: "Sozlash", title: "Bot sozlamalari" },
};

const meta = computed(() => PAGE_META[route.name] || { kicker: "Panel", title: "Boshqaruv" });
</script>

<template>
  <header class="topbar">
    <button class="icon-btn menu-btn" aria-label="Menyu" @click="state.menuOpen = !state.menuOpen">
      <Icon name="menu" :size="17" />
    </button>
    <div class="page-id">
      <div class="page-kicker">{{ meta.kicker }}</div>
      <div class="page-title">{{ meta.title }}</div>
    </div>
    <div class="topbar-right">
      <span class="pill green"><span class="dot-live"></span> Bot faol</span>
      <span class="pill purple">{{ ROLE_LABEL[state.user?.role] }}</span>
      <router-link class="btn btn-sm" :to="{ name: 'rating' }">
        <Icon name="trophy" /> Reyting e'lon qilish
      </router-link>
    </div>
  </header>
</template>
