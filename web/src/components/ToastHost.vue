<script setup>
import { toasts } from "../ui.js";
import Icon from "./Icon.vue";
</script>

<template>
  <div class="toast-root" aria-live="polite">
    <div v-for="item in toasts" :key="item.id" class="toast" :class="{ error: item.kind === 'error' }">
      <Icon :name="item.kind === 'error' ? 'alert' : 'check'" />
      <div>{{ item.message }}</div>
    </div>
  </div>
</template>
