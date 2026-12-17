<script setup>
import { computed, onMounted, ref } from "vue";
import Icon from "../components/Icon.vue";
import KpiCard from "../components/KpiCard.vue";
import LoadingBlock from "../components/LoadingBlock.vue";
import api from "../api.js";
import { groupList } from "../store.js";
import { fmtDate, num, toast } from "../ui.js";

const tasks = ref([]);
const groups = ref([]);
const loading = ref(true);
const filter = ref("all");
const query = ref("");

const FILTERS = [
  ["all", "Hammasi"],
  ["class", "Dars"],
  ["self_study", "Self study"],
  ["personal", "Shaxsiy"],
  ["optional", "Ixtiyoriy"],
];

onMounted(async () => {
  try {
    const [taskRows, groupRows] = await Promise.all([api.tasks(), groupList()]);
    tasks.value = taskRows;
    groups.value = groupRows;
  } catch (error) {
    toast(error.message, "error");
  } finally {
    loading.value = false;
  }
});

const rows = computed(() =>
  tasks.value.filter((task) => {
    if (filter.value !== "all" && task.kind !== filter.value) return false;
    if (query.value && !(task.title + " " + (task.group || "")).toLowerCase().includes(query.value.toLowerCase())) return false;
    return true;
  })
);

const activeCount = computed(() => tasks.value.filter((task) => task.status === "active").length);
const dueCount = computed(() => tasks.value.filter((task) => task.due_at).length);
const overdueCount = computed(() =>
  tasks.value.filter((task) => task.due_at && new Date(task.due_at) < new Date()).length
);
const submissionCount = computed(() => tasks.value.reduce((sum, task) => sum + Number(task.submissions || 0), 0));

function percent(task) {
  return task.total ? Math.round((task.submissions / task.total) * 100) : 0;
}
</script>

<template>
  <LoadingBlock v-if="loading" />
  <div v-else>
    <div class="grid grid-4">
      <KpiCard label="Faol vazifa" :value="activeCount" :foot="tasks.length + ' jami'" icon="clipboard" />
      <KpiCard label="Muddatli" :value="dueCount" :foot="'muddatsiz: ' + (tasks.length - dueCount)" icon="clock" />
      <KpiCard label="Javoblar" :value="num(submissionCount)" foot="barcha vazifalar" icon="chat" />
      <KpiCard label="Muddati o'tgan" :value="overdueCount" foot="qo'lda tekshirish" icon="alert" />
    </div>

    <div class="card mt-24">
      <div class="card-head">
        <div class="chip-row">
          <button
            v-for="[key, label] in FILTERS"
            :key="key"
            class="chip"
            :class="{ active: filter === key }"
            @click="filter = key"
          >{{ label }}</button>
        </div>
        <div class="right" style="display:flex;gap:8px;align-items:center">
          <label style="position:relative;display:flex;align-items:center">
            <span style="position:absolute;left:10px;color:var(--dim);display:grid"><Icon name="search" :size="14" /></span>
            <input v-model="query" class="input" placeholder="Qidirish" style="padding-left:32px;width:190px" />
          </label>
          <button class="btn btn-sm btn-primary"><Icon name="plus" /> Vazifa</button>
        </div>
      </div>

      <div class="table-wrap mt-16">
        <table class="data">
          <thead>
            <tr><th>Vazifa</th><th>Turi</th><th>Muddat</th><th>Holat</th><th class="num">Topshirgan</th><th>Ulash</th></tr>
          </thead>
          <tbody>
            <tr v-for="task in rows" :key="task.id">
              <td>
                <div style="font-weight:600;max-width:340px">{{ task.title }}</div>
                <div style="font-size:11px;color:var(--dim)">{{ task.group }} · {{ task.created_by || "—" }}</div>
              </td>
              <td><span class="badge" :class="task.kind === 'self_study' ? 'purple' : 'blue'">{{ task.kind }}</span></td>
              <td>
                <span v-if="task.due_at" class="badge" :class="new Date(task.due_at) < new Date() ? 'red' : 'blue'">
                  {{ fmtDate(task.due_at) }}
                </span>
                <span v-else class="badge purple">muddatsiz</span>
              </td>
              <td>
                <span v-if="task.status === 'active'" class="badge green">faol</span>
                <span v-else class="badge">yopilgan</span>
              </td>
              <td class="num"><b>{{ num(task.submissions) }}</b><span style="color:var(--dim)"> / {{ num(task.total) }}</span></td>
              <td style="min-width:110px"><div class="progress"><i :style="{ width: percent(task) + '%' }"></i></div></td>
            </tr>
            <tr v-if="rows.length === 0">
              <td colspan="6" class="empty"><b>Vazifa topilmadi</b>Filtrni o'zgartiring</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  </div>
</template>
