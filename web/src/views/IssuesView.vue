<script setup>
import { computed, onMounted, ref } from "vue";
import Icon from "../components/Icon.vue";
import KpiCard from "../components/KpiCard.vue";
import LoadingBlock from "../components/LoadingBlock.vue";
import api from "../api.js";
import { toast, when } from "../ui.js";

const issues = ref([]);
const loading = ref(true);

async function load() {
  loading.value = true;
  try {
    issues.value = await api.issues();
  } catch (error) {
    toast(error.message, "error");
  } finally {
    loading.value = false;
  }
}

onMounted(load);

const counts = computed(() => ({
  error: issues.value.filter((item) => item.severity === "error").length,
  warn: issues.value.filter((item) => item.severity === "warn").length,
  info: issues.value.filter((item) => item.severity === "info").length,
}));

function tone(severity) {
  return severity === "error" ? "" : severity === "warn" ? "warn" : "info";
}
function issueIcon(severity) {
  return severity === "error" ? "alert" : severity === "warn" ? "clock" : "check";
}
</script>

<template>
  <LoadingBlock v-if="loading" />
  <div v-else>
    <div class="grid grid-3">
      <KpiCard label="Xato" :value="counts.error" foot="darhol tuzatish kerak" icon="alert" />
      <KpiCard label="Ogohlantirish" :value="counts.warn" foot="kuzatuvda" icon="clock" />
      <KpiCard label="Ma'lumot" :value="counts.info" foot="zaxira AI ishladi" icon="check" />
    </div>

    <div class="card mt-24">
      <div class="card-head">
        <div>
          <div class="card-title">Tizim voqealari</div>
          <div class="card-sub">Faqat admin ko'radi — ustoz bu bo'limni ko'rmaydi</div>
        </div>
        <div class="right">
          <button class="btn btn-sm" @click="load"><Icon name="refresh" :size="13" /> Yangilash</button>
        </div>
      </div>
      <div>
        <div v-for="(item, index) in issues" :key="index" class="issue">
          <div class="issue-icon" :class="tone(item.severity)"><Icon :name="issueIcon(item.severity)" /></div>
          <div style="flex:1">
            <div class="issue-title">{{ item.title }}</div>
            <div class="issue-detail">{{ item.detail }}</div>
            <div class="issue-meta">
              <span class="badge">{{ item.source }}</span>
              <span style="font-size:11px;color:var(--dim)">{{ when(item.time) }}</span>
            </div>
          </div>
          <button class="btn btn-sm btn-ghost">Ko'rildi</button>
        </div>
        <div v-if="issues.length === 0" class="card-body empty"><b>Muammo yo'q</b>Tizim barqaror ishlayapti.</div>
      </div>
    </div>

    <div class="note mt-16">
      <Icon name="shield" />
      <div>
        Bu bo'lim faqat dasturchi (admin) uchun: AI xatolari, webhook va baza muammolari. Ustoz faqat
        o'z guruhi va o'quvchilari muammosini ko'radi.
      </div>
    </div>
  </div>
</template>
