<script setup>
import { computed, watch } from "vue";
import { useRoute } from "vue-router";
import AppSidebar from "./components/AppSidebar.vue";
import AppTopbar from "./components/AppTopbar.vue";
import ToastHost from "./components/ToastHost.vue";
import { state } from "./store.js";

const route = useRoute();
const bare = computed(() => !state.user || route.meta.public);

watch(
  () => route.fullPath,
  () => {
    state.menuOpen = false;
  }
);
</script>

<template>
  <div class="app-shell">
    <div v-if="bare">
      <router-view />
    </div>
    <div v-else class="shell-grid">
      <AppSidebar />
      <div class="main">
        <AppTopbar />
        <main class="content">
          <router-view />
        </main>
      </div>
    </div>
    <ToastHost />
  </div>
</template>
