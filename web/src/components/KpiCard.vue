<script setup>
import Icon from "./Icon.vue";

defineProps({
  label: { type: String, required: true },
  value: { type: [String, Number], required: true },
  suffix: { type: String, default: "" },
  foot: { type: String, default: "" },
  icon: { type: String, default: "trend" },
  trend: { type: Boolean, default: false },
});
</script>

<template>
  <div class="kpi">
    <div class="kpi-top">
      <span class="kpi-icon"><Icon :name="icon" /></span>{{ label }}
    </div>
    <div class="kpi-value">{{ value }}<small v-if="suffix">{{ suffix }}</small></div>
    <div class="kpi-foot">
      <span v-if="trend" class="trend-up">▲</span>{{ foot }}
    </div>
  </div>
</template>
