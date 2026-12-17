<script setup>
import { computed } from "vue";
import { ICONS } from "../ui.js";

const props = defineProps({
  name: { type: String, required: true },
  size: { type: [Number, String], default: null },
});

const inner = computed(() => ICONS[props.name] || "");
</script>

<template>
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="1.7"
    stroke-linecap="round"
    stroke-linejoin="round"
    :width="size || undefined"
    :height="size || undefined"
    v-html="inner"
  />
</template>
