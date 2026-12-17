<script setup>
import { computed, onMounted, ref } from "vue";
import Icon from "../components/Icon.vue";
import KpiCard from "../components/KpiCard.vue";
import LoadingBlock from "../components/LoadingBlock.vue";
import api from "../api.js";
import { initials, num, one, toast } from "../ui.js";

const students = ref([]);
const loading = ref(true);
const query = ref("");
const group = ref("");

onMounted(async () => {
  try {
    students.value = await api.students();
  } catch (error) {
    toast(error.message, "error");
  } finally {
    loading.value = false;
  }
});

const groups = computed(() => [...new Set(students.value.map((s) => s.group).filter(Boolean))]);

const rows = computed(() =>
  students.value.filter((s) =>
    (!group.value || s.group === group.value) &&
    (!query.value || (s.name + " " + s.username).toLowerCase().includes(query.value.toLowerCase()))
  )
);

const avgPoints = computed(() =>
  students.value.reduce((sum, s) => sum + s.points, 0) / (students.value.length || 1)
);
const penaltyCount = computed(() => students.value.filter((s) => s.penalty > 0).length);
const pendingCount = computed(() => students.value.filter((s) => s.status === "pending").length);
</script>

<template>
  <LoadingBlock v-if="loading" />
  <div v-else>
    <div class="grid grid-4">
      <KpiCard label="O'quvchi" :value="num(students.length)" foot="ro'yxatda" icon="users" />
      <KpiCard label="O'rtacha ball" :value="one(avgPoints)" foot="umumiy reyting" icon="trend" />
      <KpiCard label="Jarima olgan" :value="penaltyCount" foot="kunlik vazifani qoldirgan" icon="alert" />
      <KpiCard label="Kutayotgan" :value="pendingCount" foot="tasdiq kerak" icon="clock" />
    </div>

    <div class="card mt-24">
      <div class="card-head">
        <div class="card-title">O'quvchilar</div>
        <div class="right" style="display:flex;gap:8px">
          <select v-model="group" class="select" style="width:190px">
            <option value="">Hamma guruh</option>
            <option v-for="name in groups" :key="name" :value="name">{{ name }}</option>
          </select>
          <label style="position:relative;display:flex;align-items:center">
            <span style="position:absolute;left:10px;color:var(--dim);display:grid"><Icon name="search" :size="14" /></span>
            <input v-model="query" class="input" placeholder="Ism yoki @nik" style="padding-left:32px;width:200px" />
          </label>
          <button class="btn btn-sm"><Icon name="plus" /> Qo'shish</button>
        </div>
      </div>
      <div class="table-wrap mt-16">
        <table class="data">
          <thead>
            <tr>
              <th>O'quvchi</th><th>Guruh</th><th class="num">Ball</th><th class="num">Vazifa</th>
              <th class="num">Jarima</th><th>Holat</th><th>Oxirgi faollik</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="student in rows" :key="student.id">
              <td>
                <div class="cell-person">
                  <div class="avatar">{{ initials(student.name) }}</div>
                  <div>
                    <div class="name">{{ student.name }}</div>
                    <div class="sub">@{{ student.username }}</div>
                  </div>
                </div>
              </td>
              <td>{{ student.group }}</td>
              <td class="num"><b>{{ one(student.points) }}</b></td>
              <td class="num">{{ student.tasks }}</td>
              <td class="num" :style="{ color: student.penalty ? 'var(--red)' : 'var(--dim)' }">
                {{ student.penalty ? "−" + student.penalty : "—" }}
              </td>
              <td><span class="badge" :class="student.status === 'active' ? 'green' : 'amber'">{{ student.status }}</span></td>
              <td style="color:var(--dim);white-space:nowrap">{{ student.last }}</td>
            </tr>
            <tr v-if="rows.length === 0">
              <td colspan="7" class="empty"><b>Topilmadi</b>Boshqa ism yoki guruhni sinab ko'ring</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  </div>
</template>
